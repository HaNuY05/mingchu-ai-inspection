# -*- coding: utf-8 -*-
"""巡检引擎：读视频流 → 抽帧 → 帧差过滤 → 人体分析 → 规则判断 → 告警。"""
import os
import threading
import time
from datetime import datetime

import cv2
import numpy as np

from . import baidu, store
from .settings import get_settings
from .tts import speaker

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SNAP_DIR = os.path.join(BASE_DIR, "data", "snapshots")
os.makedirs(SNAP_DIR, exist_ok=True)

# 百度返回的实际属性值：face_mask 无口罩/戴口罩/不确定；smoke 吸烟/未吸烟/不确定；
# cellphone 看手机/打电话/未使用手机/不确定（旧版文档写“使用手机”）；headwear 无帽/普通帽/安全帽/不确定
VIOLATION = {
    "mask": ("无口罩",),
    "smoke": ("吸烟",),
    "phone": ("看手机", "打电话", "使用手机"),
    "headwear": ("无帽", "未戴帽"),
}

VOICE_TEXT = {
    "mask": "请佩戴好口罩",
    "smoke": "后厨禁止吸烟",
    "phone": "请勿在工作时间使用手机",
    "headwear": "请佩戴工作帽",
    "absence": "后厨无人值守，请及时回岗",
}


def parse_persons(d):
    """把百度人体分析返回结果转成前端/规则用的结构。"""
    out = []
    for i, p in enumerate(d.get("person_info") or [], 1):
        a = p.get("attributes") or {}

        def nm(k):
            return (a.get(k) or {}).get("name", "不确定")

        def sc(k):
            try:
                return float((a.get(k) or {}).get("score", 0))
            except Exception:
                return 0.0

        out.append(
            {
                "no": i,
                "mask": nm("face_mask"),
                "smoke": nm("smoke"),
                "phone": nm("cellphone"),
                "headwear": nm("headwear"),
                "scores": {
                    "mask": sc("face_mask"),
                    "smoke": sc("smoke"),
                    "phone": sc("cellphone"),
                    "headwear": sc("headwear"),
                },
                "location": p.get("location") or {},
            }
        )
    return out


def save_snapshot(frame, path, ts, camera, label, loc=None):
    """给告警帧画框并写时间水印，保存为 jpg。"""
    try:
        from PIL import Image, ImageDraw, ImageFont
    except Exception:
        cv2.imwrite(path, frame)
        return
    pil = Image.fromarray(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
    draw = ImageDraw.Draw(pil)
    if loc:
        try:
            x = int(loc.get("left", 0))
            y = int(loc.get("top", 0))
            w = int(loc.get("width", 0))
            h = int(loc.get("height", 0))
            if w > 0 and h > 0:
                draw.rectangle([x, y, x + w, y + h], outline=(211, 32, 41), width=4)
        except Exception:
            pass
    try:
        font = ImageFont.truetype("C:/Windows/Fonts/msyh.ttc", max(18, pil.width // 40))
    except Exception:
        font = ImageFont.load_default()
    text = "%s  %s  %s" % (ts, camera, label)
    draw.text(
        (14, 12), text, font=font, fill=(255, 255, 255),
        stroke_width=2, stroke_fill=(0, 0, 0),
    )
    pil.save(path, quality=88)


class Engine:
    def __init__(self):
        self.running = False
        self.thread = None
        self.latest_jpeg = None
        self.persons = []
        self.camera_ready = False
        self.error = ""
        self.camera_name = "后厨 1 号"

        self._last_result = None
        self._last_gray = None
        self._last_check = 0.0
        self._last_alert = {}
        self._absent_since = None
        self._absent_alerted = False
        self._mock_step = 0
        self._gen = 0

    # ------------------------------------------------------------ 控制
    def start(self):
        if self.running:
            return True, ""
        if self.thread and self.thread.is_alive():
            self.thread.join(timeout=1.0)
        s = get_settings()
        self.camera_name = (s.get("camera_name") or "后厨 1 号").strip()
        self.error = ""
        self.persons = []
        self._last_result = None
        self._last_gray = None
        self._last_check = 0.0
        self._absent_since = None
        self._absent_alerted = False
        self._gen += 1
        self.running = True
        self.thread = threading.Thread(target=self._loop, args=(s, self._gen), daemon=True)
        self.thread.start()
        return True, ""

    def stop(self):
        self.running = False
        self.camera_ready = False
        if self.thread and self.thread.is_alive():
            self.thread.join(timeout=1.5)

    def get_frame(self):
        return self.latest_jpeg

    # ------------------------------------------------------------ 主循环
    def _loop(self, s, gen):
        src = str(s.get("source") or "0").strip()
        cap = cv2.VideoCapture(int(src)) if src.isdigit() else cv2.VideoCapture(src)
        if not cap.isOpened():
            cap.release()
            if gen == self._gen:
                self.error = "无法打开视频源：%s" % src
                self.camera_ready = False
                self.running = False
            return

        if gen != self._gen:
            cap.release()
            return
        self.camera_ready = True
        is_file = not src.isdigit()
        try:
            while self.running and gen == self._gen:
                ok, frame = cap.read()
                if not ok:
                    if is_file:                      # 视频文件播完，回到开头循环
                        cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                        time.sleep(0.1)
                    else:
                        time.sleep(0.05)
                    continue

                ok2, jpg = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 80])
                if ok2 and gen == self._gen:
                    self.latest_jpeg = jpg.tobytes()

                now = time.time()
                if now - self._last_check >= s["interval"]:
                    self._last_check = now
                    self._check(frame, s, gen)

                time.sleep(0.03)
        finally:
            cap.release()
            if gen == self._gen:
                self.camera_ready = False

    # ------------------------------------------------------------ 单次巡检
    def _check(self, frame, s, gen):
        small = cv2.cvtColor(cv2.resize(frame, (160, 120)), cv2.COLOR_BGR2GRAY)
        diff = 255.0 if self._last_gray is None else float(
            np.mean(cv2.absdiff(small, self._last_gray))
        )
        changed = self._last_gray is None or diff >= 2.5

        if changed or self._last_result is None:
            if s.get("mock"):
                persons = self._mock_persons()
            else:
                if not (s["api_key"] and s["secret_key"]):
                    self.error = "未配置 API Key"
                    return
                ok, jpg = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
                try:
                    d = baidu.body_attr(s["api_key"], s["secret_key"], jpg.tobytes())
                    persons = parse_persons(d)
                    self.error = ""
                except Exception as e:
                    self.error = str(e)
                    return
            if not self.running or gen != self._gen:
                return
            self._last_result = persons
            self._last_gray = small
            store.inc_checks(datetime.now().strftime("%Y-%m-%d"))
        else:
            persons = self._last_result
            if not self.running or gen != self._gen:
                return

        self.persons = persons
        self._rules(persons, frame, s)

    # ------------------------------------------------------------ 规则
    def _rules(self, persons, frame, s):
        now = time.time()
        ts = datetime.now()

        for p in persons:
            hits = []
            if s["check_mask"] and p["mask"] in VIOLATION["mask"]:
                hits.append("mask")
            if s["check_smoke"] and p["smoke"] in VIOLATION["smoke"]:
                hits.append("smoke")
            if s["check_phone"] and p["phone"] in VIOLATION["phone"]:
                hits.append("phone")
            if s["check_headwear"] and p["headwear"] in VIOLATION["headwear"]:
                hits.append("headwear")

            for typ in hits:
                score = p["scores"].get(typ, 0.0)
                if score < s["threshold"]:
                    continue
                key = (self.camera_name, typ)
                if now - self._last_alert.get(key, 0) < s["cooldown"]:
                    continue
                self._last_alert[key] = now
                self._emit(typ, score, p["no"], p.get("location"), frame, s, ts)

        # 离岗：连续没人超过设定分钟数，只提醒一次
        if not persons:
            if self._absent_since is None:
                self._absent_since = now
            elif (not self._absent_alerted
                  and now - self._absent_since >= s["absence_minutes"] * 60):
                self._absent_alerted = True
                self._emit("absence", None, None, None, frame, s, ts)
        else:
            self._absent_since = None
            self._absent_alerted = False

    def _emit(self, typ, score, person_no, loc, frame, s, ts):
        ts_str = ts.strftime("%Y-%m-%d %H:%M:%S")
        label = store.LABELS.get(typ, typ)
        fname = ts.strftime("%Y%m%d_%H%M%S") + "_" + typ + ".jpg"
        try:
            save_snapshot(frame, os.path.join(SNAP_DIR, fname), ts_str,
                          self.camera_name, label, loc)
        except Exception as e:
            print("[snapshot]", e)
            fname = ""
        store.add_alert(ts_str, self.camera_name, typ, score, person_no, fname)
        if s.get("voice"):
            speaker.say(VOICE_TEXT.get(typ, ""))

    # ------------------------------------------------------------ 演示模式
    def _mock_persons(self):
        self._mock_step += 1
        step = self._mock_step % 4
        ok_scores = {"mask": 0.97, "smoke": 0.96, "phone": 0.95, "headwear": 0.93}

        def person(no, mask="戴口罩", smoke="未吸烟", phone="未使用手机", headwear="戴帽"):
            return {"no": no, "mask": mask, "smoke": smoke, "phone": phone,
                    "headwear": headwear, "scores": dict(ok_scores), "location": {}}

        if step == 0:
            return [person(1, mask="无口罩")]
        if step == 1:
            return [person(1, smoke="吸烟"), person(2)]
        if step == 2:
            return [person(1, phone="使用手机")]
        return [person(1), person(2, headwear="未戴帽")]


engine = Engine()
