# -*- coding: utf-8 -*-
"""系统设置：默认值 + 读写。"""
from . import store

DEFAULTS = {
    "api_key": "",
    "secret_key": "",
    "tts_api_key": "",
    "tts_secret_key": "",
    "interval": "10",
    "threshold": "0.8",
    "cooldown": "120",
    "absence_minutes": "10",
    "check_mask": "1",
    "check_smoke": "1",
    "check_phone": "1",
    "check_headwear": "1",
    "voice": "1",
    "voice_per": "0",
    "voice_spd": "5",
    "voice_vol": "5",
    "voice_pit": "5",
    "mock": "0",
    "source": "0",
    "camera_name": "后厨 1 号",
}

BOOL_KEYS = ["check_mask", "check_smoke", "check_phone", "check_headwear", "voice", "mock"]
SECRET_KEYS = ("api_key", "secret_key", "tts_api_key", "tts_secret_key")
VOICE_PERS = (0, 1, 3, 4)      # 度小美 / 度小宇 / 度逍遥 / 度丫丫
MASK = "*" * 16


def is_mask(v):
    v = str(v or "").strip()
    return not v or set(v) == {"*"}


def _to_int(v, default):
    try:
        return int(float(v))
    except Exception:
        return default


def _to_float(v, default):
    try:
        return float(v)
    except Exception:
        return default


def get_settings():
    raw = dict(DEFAULTS)
    raw.update(store.all_settings())
    s = {k: raw[k] for k in ("api_key", "secret_key", "tts_api_key", "tts_secret_key", "source", "camera_name")}
    s["interval"] = max(1, _to_int(raw["interval"], 10))
    s["threshold"] = min(1.0, max(0.0, _to_float(raw["threshold"], 0.8)))
    s["cooldown"] = max(0, _to_int(raw["cooldown"], 120))
    s["absence_minutes"] = max(1, _to_int(raw["absence_minutes"], 10))
    per = _to_int(raw["voice_per"], 0)
    s["voice_per"] = per if per in VOICE_PERS else 0
    for k in ("voice_spd", "voice_vol", "voice_pit"):
        s[k] = min(15, max(0, _to_int(raw[k], 5)))
    for k in BOOL_KEYS:
        s[k] = str(raw[k]) in ("1", "true", "True", "on")
    return s


def save_settings(data):
    """把前端提交的 JSON 存成字符串；密钥为空或全是 * 时保留原值。"""
    values = {}
    for k in SECRET_KEYS:
        if k in data:
            v = str(data[k]).strip()
            if not is_mask(v):
                values[k] = v
    for k in ("source", "camera_name"):
        if k in data:
            values[k] = str(data[k]).strip()
    for k in ("interval", "cooldown", "absence_minutes"):
        if k in data:
            values[k] = str(max(1, _to_int(data[k], 10)))
    if "threshold" in data:
        values["threshold"] = str(min(1.0, max(0.0, _to_float(data["threshold"], 0.8))))
    if "voice_per" in data:
        per = _to_int(data["voice_per"], 0)
        values["voice_per"] = str(per if per in VOICE_PERS else 0)
    for k in ("voice_spd", "voice_vol", "voice_pit"):
        if k in data:
            values[k] = str(min(15, max(0, _to_int(data[k], 5))))
    for k in BOOL_KEYS:
        if k in data:
            values[k] = "1" if data[k] else "0"
    store.save_settings(values)
    return get_settings()


def public_settings():
    """给前端看的设置：密钥只返回一串 *。"""
    s = get_settings()
    out = dict(s)
    for k in SECRET_KEYS:
        out[k + "_set"] = bool(s[k])
        out[k] = MASK if s[k] else ""
    return out
