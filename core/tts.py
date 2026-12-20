# -*- coding: utf-8 -*-
"""语音播报：后台线程队列，百度短文本在线合成 wav，用 winsound 播放。"""
import os
import queue
import tempfile
import threading

from . import baidu
from .settings import get_settings


def _tts_keys(s):
    """语音合成专用密钥优先，未填则沿用人体分析的主密钥。"""
    if s.get("tts_api_key") and s.get("tts_secret_key"):
        return s["tts_api_key"], s["tts_secret_key"]
    return s["api_key"], s["secret_key"]


class Speaker:
    def __init__(self):
        self.q = queue.Queue()
        self.thread = None
        self._lock = threading.Lock()
        self.last_error = ""

    def say(self, text):
        """异步播报：巡检告警时调用，不阻塞采集线程。"""
        if not text:
            return
        self.q.put(("text", text))
        self._ensure_thread()

    def play_bytes(self, wav):
        self.q.put(("wav", wav))
        self._ensure_thread()

    def speak_now(self, text):
        """同步合成，失败直接抛异常给调用方；成功后加入播放队列。"""
        s = get_settings()
        ak, sk = _tts_keys(s)
        if not (ak and sk):
            raise baidu.BaiduError("请先在系统设置中配置 API Key 或语音合成专用密钥")
        wav = baidu.tts(ak, sk, text,
                        per=s["voice_per"], spd=s["voice_spd"],
                        vol=s["voice_vol"], pit=s["voice_pit"])
        self.last_error = ""
        self.play_bytes(wav)
        return wav

    def _ensure_thread(self):
        with self._lock:
            if self.thread is None or not self.thread.is_alive():
                self.thread = threading.Thread(target=self._loop, daemon=True)
                self.thread.start()

    @staticmethod
    def _play(wav):
        fd, path = tempfile.mkstemp(suffix=".wav")
        os.close(fd)
        try:
            with open(path, "wb") as f:
                f.write(wav)
            import winsound
            winsound.PlaySound(path, winsound.SND_FILENAME)
        finally:
            try:
                os.remove(path)
            except Exception:
                pass

    def _loop(self):
        while True:
            kind, data = self.q.get()
            try:
                if kind == "wav":
                    self._play(data)
                else:
                    s = get_settings()
                    ak, sk = _tts_keys(s)
                    if not (ak and sk):
                        self.last_error = "未配置 API Key"
                        continue
                    wav = baidu.tts(ak, sk, data,
                                    per=s["voice_per"], spd=s["voice_spd"],
                                    vol=s["voice_vol"], pit=s["voice_pit"])
                    self.last_error = ""
                    self._play(wav)
            except Exception as e:
                self.last_error = str(e)
                print("[tts]", e)
            finally:
                self.q.task_done()


speaker = Speaker()
