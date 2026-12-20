# -*- coding: utf-8 -*-
"""百度 AI 开放平台接口封装：access_token、人体分析、身份证识别、语音合成。"""
import base64
import threading
import time

import requests

TOKEN_URL = "https://aip.baidubce.com/oauth/2.0/token"
BODY_ATTR_URL = "https://aip.baidubce.com/rest/2.0/image-classify/v1/body_attr"
IDCARD_URL = "https://aip.baidubce.com/rest/2.0/ocr/v1/idcard"
TTS_URL = "https://tsn.baidu.com/text2audio"

_token_cache = {}
_lock = threading.Lock()


class BaiduError(Exception):
    pass


def get_token(api_key, secret_key, force=False):
    if not api_key or not secret_key:
        raise BaiduError("未配置 API Key / Secret Key")
    cache_key = api_key + "|" + secret_key
    if not force:
        with _lock:
            c = _token_cache.get(cache_key)
            if c and c["expire"] > time.time():
                return c["token"]

    r = requests.get(
        TOKEN_URL,
        params={
            "grant_type": "client_credentials",
            "client_id": api_key,
            "client_secret": secret_key,
        },
        timeout=10,
    )
    try:
        d = r.json()
    except Exception:
        raise BaiduError("获取 token 失败：返回不是 JSON")
    if "access_token" not in d:
        raise BaiduError(d.get("error_description") or d.get("error") or "获取 token 失败")
    token = d["access_token"]
    expire = time.time() + int(d.get("expires_in", 2592000)) - 3600
    with _lock:
        _token_cache[cache_key] = {"token": token, "expire": expire}
    return token


def body_attr(api_key, secret_key, img_bytes):
    """人体分析：返回 person_num / person_info。"""
    token = get_token(api_key, secret_key)
    data = {
        "image": base64.b64encode(img_bytes),
        "type": "face_mask,smoke,cellphone,headwear",
    }
    r = requests.post(BODY_ATTR_URL, params={"access_token": token}, data=data, timeout=15)
    try:
        d = r.json()
    except Exception:
        raise BaiduError("人体分析接口返回异常")
    if d.get("error_code"):
        raise BaiduError(d.get("error_msg") or ("人体分析错误 %s" % d["error_code"]))
    return d


def idcard(api_key, secret_key, img_bytes):
    """身份证识别（人像面）。"""
    token = get_token(api_key, secret_key)
    data = {
        "image": base64.b64encode(img_bytes),
        "id_card_side": "front",
    }
    r = requests.post(IDCARD_URL, params={"access_token": token}, data=data, timeout=15)
    try:
        d = r.json()
    except Exception:
        raise BaiduError("身份证识别接口返回异常")
    if d.get("error_code"):
        raise BaiduError(d.get("error_msg") or ("身份证识别错误 %s" % d["error_code"]))
    return d


def tts(api_key, secret_key, text, per=0, spd=5, vol=5, pit=5):
    """短文本在线合成，返回 wav 字节。per 音色，spd 语速，vol 音量，pit 音调。"""
    token = get_token(api_key, secret_key)
    data = {
        "tex": text,
        "tok": token,
        "cuid": "mingchu-inspect",
        "ctp": 1,
        "lan": "zh",
        "aue": 6,      # 6 = wav
        "per": per,
        "spd": spd,
        "vol": vol,
        "pit": pit,
    }
    r = requests.post(TTS_URL, data=data, timeout=15)
    ct = r.headers.get("Content-Type", "")
    if "audio" in ct or r.content[:4] == b"RIFF":
        return r.content
    try:
        d = r.json()
    except Exception:
        d = {}
    msg = d.get("err_msg") or d.get("message") or "语音合成失败"
    if d.get("err_no") is not None:
        msg = "%s（错误码 %s）" % (msg, d.get("err_no"))
    raise BaiduError(msg)
