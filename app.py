# -*- coding: utf-8 -*-
"""明厨亮灶 · 后厨食安 AI 巡检系统 —— Web 端"""
import io
import os
import re
import time
from datetime import datetime

from flask import (Flask, Response, jsonify, render_template, request,
                   send_file, send_from_directory)

from core import baidu, store
from core.engine import SNAP_DIR, engine
from core.settings import get_settings, is_mask, public_settings, save_settings
from core.tts import speaker

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "data")
os.makedirs(DATA_DIR, exist_ok=True)

store.init_db()

app = Flask(__name__)
app.config["JSON_AS_ASCII"] = False
app.config["TEMPLATES_AUTO_RELOAD"] = True
app.json.ensure_ascii = False


def _today():
    return datetime.now().strftime("%Y-%m-%d")


def _valid_date(v):
    if not v or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", v):
        return False
    try:
        datetime.strptime(v, "%Y-%m-%d")
        return True
    except ValueError:
        return False


# --------------------------------------------------------------------------
# 页面
# --------------------------------------------------------------------------
@app.route("/")
def page_live():
    return render_template("live.html", active="live", page_title="实时巡检",
                           page_sub="摄像头接入 · 人员规范识别 · 语音提醒")


@app.route("/staff")
def page_staff():
    return render_template("staff.html", active="staff", page_title="员工档案",
                           page_sub="身份证识别录入 · 健康证到期提醒")


@app.route("/report")
def page_report():
    return render_template("report.html", active="report", page_title="巡检日报",
                           page_sub="按天汇总告警与巡检情况")


@app.route("/settings")
def page_settings():
    return render_template("settings.html", active="settings", page_title="系统设置",
                           page_sub="接口密钥 · 识别阈值 · 检测开关")


# --------------------------------------------------------------------------
# 视频流与巡检控制
# --------------------------------------------------------------------------
@app.get("/video_feed")
def video_feed():
    def gen():
        while engine.running:
            jpg = engine.get_frame()
            if jpg:
                yield (b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: "
                       + str(len(jpg)).encode() + b"\r\n\r\n" + jpg + b"\r\n")
            time.sleep(0.05)

    return Response(gen(), mimetype="multipart/x-mixed-replace; boundary=frame")


@app.post("/api/engine/start")
def api_engine_start():
    if engine.running:
        return jsonify({"ok": True, "msg": ""})
    engine.start()
    time.sleep(0.6)
    if not engine.running:
        return jsonify({"ok": False, "msg": engine.error or "启动失败"}), 400
    return jsonify({"ok": True, "msg": ""})


@app.post("/api/engine/stop")
def api_engine_stop():
    engine.stop()
    return jsonify({"ok": True})


@app.get("/api/overview")
def api_overview():
    s = get_settings()
    total, pending = store.today_stats(_today())
    return jsonify({
        "running": engine.running,
        "camera_ready": engine.camera_ready,
        "error": engine.error,
        "mock": s["mock"],
        "camera_name": engine.camera_name,
        "interval": s["interval"],
        "threshold": s["threshold"],
        "cooldown": s["cooldown"],
        "check_mask": s["check_mask"],
        "check_smoke": s["check_smoke"],
        "check_phone": s["check_phone"],
        "check_headwear": s["check_headwear"],
        "today_alerts": total,
        "pending": pending,
        "on_duty": len(engine.persons) if engine.running else 0,
        "checks_today": store.get_checks(_today()),
        "api_ready": bool(s["api_key"] and s["secret_key"]),
        "voice": s["voice"],
        "voice_error": speaker.last_error,
    })


@app.get("/api/persons")
def api_persons():
    return jsonify({
        "persons": engine.persons if engine.running else [],
        "running": engine.running,
        "error": engine.error,
        "mock": get_settings()["mock"],
    })


# --------------------------------------------------------------------------
# 告警
# --------------------------------------------------------------------------
@app.get("/api/alerts")
def api_alerts():
    status = request.args.get("status")
    st = int(status) if status in ("0", "1") else None
    return jsonify({"alerts": store.list_alerts(st)})


@app.post("/api/alerts/<int:alert_id>/handle")
def api_alert_handle(alert_id):
    ok = store.handle_alert(alert_id)
    if not ok:
        return jsonify({"ok": False, "msg": "告警不存在"}), 404
    return jsonify({"ok": True})


@app.get("/snapshots/<path:name>")
def snapshot_file(name):
    return send_from_directory(SNAP_DIR, name)


# --------------------------------------------------------------------------
# 员工档案
# --------------------------------------------------------------------------
@app.get("/api/staff")
def api_staff():
    return jsonify({"staff": store.list_staff()})


@app.post("/api/staff")
def api_staff_add():
    d = request.get_json(silent=True) or {}
    name = str(d.get("name") or "").strip()
    gender = str(d.get("gender") or "").strip()
    id_number = str(d.get("id_number") or "").strip()
    health_expire = str(d.get("health_expire") or "").strip()

    if not name:
        return jsonify({"ok": False, "msg": "请填写姓名"}), 400
    if health_expire and not _valid_date(health_expire):
        return jsonify({"ok": False, "msg": "健康证有效期格式不正确"}), 400

    sid, err = store.add_staff(name, gender, id_number, health_expire)
    if not sid:
        return jsonify({"ok": False, "msg": err}), 400
    return jsonify({"ok": True, "id": sid})


@app.delete("/api/staff/<int:sid>")
def api_staff_delete(sid):
    if not store.delete_staff(sid):
        return jsonify({"ok": False, "msg": "员工不存在"}), 404
    return jsonify({"ok": True})


@app.post("/api/staff/ocr")
def api_staff_ocr():
    f = request.files.get("file")
    if not f:
        return jsonify({"ok": False, "msg": "请选择身份证照片"}), 400
    img = f.read()
    if not img:
        return jsonify({"ok": False, "msg": "图片为空"}), 400
    if len(img) > 4 * 1024 * 1024:
        return jsonify({"ok": False, "msg": "图片不能超过 4MB"}), 400

    s = get_settings()
    if not (s["api_key"] and s["secret_key"]):
        return jsonify({"ok": False, "msg": "请先在系统设置中配置 API Key"}), 400
    try:
        d = baidu.idcard(s["api_key"], s["secret_key"], img)
    except Exception as e:
        return jsonify({"ok": False, "msg": str(e)}), 400

    w = d.get("words_result") or {}
    if not w:
        return jsonify({"ok": False, "msg": "未能识别身份证信息，请换一张清晰的人像面照片"}), 400

    def g(k):
        v = w.get(k)
        return v.get("words", "") if isinstance(v, dict) else ""

    return jsonify({
        "ok": True,
        "name": g("姓名"),
        "gender": g("性别"),
        "id_number": g("公民身份号码"),
    })


# --------------------------------------------------------------------------
# 巡检日报
# --------------------------------------------------------------------------
@app.get("/api/report")
def api_report():
    date = request.args.get("date") or _today()
    if not _valid_date(date):
        date = _today()
    return jsonify(store.report(date))


@app.post("/api/report/speak")
def api_report_speak():
    d = request.get_json(silent=True) or {}
    date = d.get("date") or request.args.get("date") or _today()
    if not _valid_date(date):
        date = _today()
    r = store.report(date)
    try:
        speaker.speak_now(r["summary"])
    except Exception as e:
        return jsonify({"ok": False, "msg": str(e)}), 400
    return jsonify({"ok": True, "msg": "正在播报日报摘要"})


@app.post("/api/tts/test")
def api_tts_test():
    d = request.get_json(silent=True) or {}
    text = str(d.get("text") or "").strip() or "语音播报测试，后厨巡检系统运行正常。"
    try:
        speaker.speak_now(text)
    except Exception as e:
        return jsonify({"ok": False, "msg": str(e)}), 400
    return jsonify({"ok": True, "msg": "试听语音已发送到音箱"})


@app.get("/api/report/export")
def api_report_export():
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill

    date = request.args.get("date") or _today()
    if not _valid_date(date):
        date = _today()
    r = store.report(date)
    rows = store.alerts_by_date(date)

    wb = Workbook()
    ws = wb.active
    ws.title = "巡检日报"

    head_font = Font(bold=True, size=14)
    bold = Font(bold=True)
    fill = PatternFill("solid", fgColor="DCE9FF")
    center = Alignment(horizontal="center")

    ws["A1"] = "明厨亮灶 · 后厨食安巡检日报（%s）" % date
    ws["A1"].font = head_font
    ws.merge_cells("A1:G1")
    ws["A1"].alignment = Alignment(horizontal="left")

    ws.append([])
    ws.append(["巡检次数", "告警总数", "已处理", "未处理"])
    ws.append([r["checks"], r["total"], r["done"], r["pending"]])
    for c in list(ws[3]) + list(ws[4]):
        c.font = bold
        c.fill = fill
        c.alignment = center

    ws.append([])
    ws.append(["摘要", r["summary"]])
    ws["A6"].font = bold
    ws.merge_cells("B6:G6")
    ws["B6"].alignment = Alignment(wrap_text=True, vertical="top")
    ws.row_dimensions[6].height = 36

    ws.append([])
    ws.append(["问题类型", "数量", "占比"])
    for c in ws[8]:
        c.font = bold
        c.fill = fill
        c.alignment = center
    for t in r["by_type"]:
        pct = "%.0f%%" % (t["count"] * 100.0 / r["total"]) if r["total"] else "0%"
        ws.append([t["label"], t["count"], pct])

    ws.append([])
    ws.append(["时段", "告警数"])
    for c in ws[ws.max_row]:
        c.font = bold
        c.fill = fill
        c.alignment = center
    for h, n in enumerate(r["by_hour"]):
        if n:
            ws.append(["%02d:00—%02d:00" % (h, h + 1), n])

    ws.append([])
    ws.append(["序号", "时间", "问题类型", "置信度", "摄像头", "状态"])
    for c in ws[ws.max_row]:
        c.font = bold
        c.fill = fill
        c.alignment = center
    for i, a in enumerate(rows, 1):
        score = "" if a["score"] is None else round(float(a["score"]), 2)
        ws.append([i, a["date"] + " " + a["time"], a["label"], score,
                   a["camera"], "已处理" if a["status"] else "未处理"])

    widths = {"A": 14, "B": 22, "C": 14, "D": 10, "E": 14, "F": 10, "G": 8}
    for col, w in widths.items():
        ws.column_dimensions[col].width = w

    bio = io.BytesIO()
    wb.save(bio)
    bio.seek(0)
    return send_file(
        bio,
        as_attachment=True,
        download_name="巡检日报_%s.xlsx" % date,
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


# --------------------------------------------------------------------------
# 系统设置
# --------------------------------------------------------------------------
@app.get("/api/settings")
def api_settings():
    return jsonify(public_settings())


@app.post("/api/settings")
def api_settings_save():
    d = request.get_json(silent=True) or {}
    save_settings(d)
    return jsonify({"ok": True, "settings": public_settings()})


@app.post("/api/test_api")
def api_test_api():
    d = request.get_json(silent=True) or {}
    s = get_settings()

    def pick(key, saved):
        v = str(d.get(key) or "").strip()
        return saved if is_mask(v) else v

    ak = pick("api_key", s["api_key"])
    sk = pick("secret_key", s["secret_key"])
    tak = pick("tts_api_key", s["tts_api_key"])
    tsk = pick("tts_secret_key", s["tts_secret_key"])
    if not (ak and sk):
        return jsonify({"ok": False, "msg": "请先填写 API Key 和 Secret Key"}), 400
    try:
        baidu.get_token(ak, sk, force=True)
    except Exception as e:
        return jsonify({"ok": False, "msg": str(e)}), 400
    # 测试通过就顺手保存，避免只点测试没点保存导致刷新后丢失
    save = {"api_key": ak, "secret_key": sk}
    if tak:
        save["tts_api_key"] = tak
    if tsk:
        save["tts_secret_key"] = tsk
    save_settings(save)
    # 顺带确认语音合成是否可用：填了专用密钥就用专用密钥，否则沿用主密钥
    if tak and tsk:
        v_ak, v_sk = tak, tsk
    else:
        v_ak, v_sk = ak, sk
    try:
        baidu.tts(v_ak, v_sk, "连接测试", per=0, spd=5, vol=5, pit=5)
        tts_ok, note = True, "语音合成可用"
    except Exception as e:
        tts_ok, note = False, "语音合成不可用：%s" % e
    return jsonify({"ok": True, "tts_ok": tts_ok,
                    "msg": "连接成功，密钥已保存，%s" % note})


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=True, use_reloader=False)
