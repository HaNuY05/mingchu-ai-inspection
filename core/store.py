# -*- coding: utf-8 -*-
"""SQLite 存储：告警、员工、设置、巡检次数。"""
import os
import sqlite3
from datetime import date as _date

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, "data")
DB_PATH = os.path.join(DATA_DIR, "app.db")

LABELS = {
    "mask": "未戴口罩",
    "smoke": "吸烟",
    "phone": "使用手机",
    "headwear": "未戴帽",
    "absence": "离岗",
}
TYPE_ORDER = ["mask", "smoke", "phone", "headwear", "absence"]


def _conn():
    os.makedirs(DATA_DIR, exist_ok=True)
    c = sqlite3.connect(DB_PATH, timeout=15)
    c.row_factory = sqlite3.Row
    return c


def init_db():
    c = _conn()
    c.executescript(
        """
        CREATE TABLE IF NOT EXISTS alerts(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            ts TEXT NOT NULL,
            date TEXT NOT NULL,
            camera TEXT,
            type TEXT NOT NULL,
            label TEXT,
            score REAL,
            person_no INTEGER,
            snapshot TEXT,
            status INTEGER NOT NULL DEFAULT 0,
            note TEXT DEFAULT ''
        );
        CREATE INDEX IF NOT EXISTS idx_alerts_date ON alerts(date);
        CREATE TABLE IF NOT EXISTS staff(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            gender TEXT,
            id_number TEXT,
            health_expire TEXT,
            created_at TEXT
        );
        CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
        CREATE TABLE IF NOT EXISTS checks(
            date TEXT PRIMARY KEY,
            count INTEGER NOT NULL DEFAULT 0
        );
        """
    )
    c.commit()
    c.close()


# ---------------------------------------------------------------- 告警
def add_alert(ts, camera, typ, score, person_no, snapshot):
    date = ts[:10]
    c = _conn()
    cur = c.execute(
        "INSERT INTO alerts(ts,date,camera,type,label,score,person_no,snapshot) "
        "VALUES(?,?,?,?,?,?,?,?)",
        (ts, date, camera, typ, LABELS.get(typ, typ), score, person_no, snapshot),
    )
    aid = cur.lastrowid
    c.commit()
    c.close()
    return aid


def _row_to_alert(r):
    return {
        "id": r["id"],
        "time": r["ts"][11:],
        "date": r["date"],
        "type": r["type"],
        "label": r["label"],
        "score": r["score"],
        "camera": r["camera"],
        "status": r["status"],
        "snapshot": r["snapshot"],
    }


def list_alerts(status=None, limit=200):
    q = "SELECT * FROM alerts"
    args = []
    if status in (0, 1):
        q += " WHERE status=?"
        args.append(status)
    q += " ORDER BY id DESC LIMIT ?"
    args.append(limit)
    c = _conn()
    rows = c.execute(q, args).fetchall()
    c.close()
    return [_row_to_alert(r) for r in rows]


def alerts_by_date(date):
    c = _conn()
    rows = c.execute(
        "SELECT * FROM alerts WHERE date=? ORDER BY id", (date,)
    ).fetchall()
    c.close()
    return [_row_to_alert(r) for r in rows]


def handle_alert(aid, note=""):
    c = _conn()
    cur = c.execute(
        "UPDATE alerts SET status=1, note=? WHERE id=?", (note, aid)
    )
    c.commit()
    changed = cur.rowcount
    c.close()
    return changed > 0


def today_stats(date):
    c = _conn()
    r = c.execute(
        "SELECT COUNT(*) AS t, SUM(CASE WHEN status=0 THEN 1 ELSE 0 END) AS p "
        "FROM alerts WHERE date=?",
        (date,),
    ).fetchone()
    c.close()
    return (r["t"] or 0), (r["p"] or 0)


# ---------------------------------------------------------------- 巡检次数
def inc_checks(date):
    c = _conn()
    c.execute(
        "INSERT INTO checks(date,count) VALUES(?,1) "
        "ON CONFLICT(date) DO UPDATE SET count=count+1",
        (date,),
    )
    c.commit()
    c.close()


def get_checks(date):
    c = _conn()
    r = c.execute("SELECT count FROM checks WHERE date=?", (date,)).fetchone()
    c.close()
    return r["count"] if r else 0


# ---------------------------------------------------------------- 日报
def report(date):
    rows = alerts_by_date(date)
    by_type = {t: 0 for t in TYPE_ORDER}
    by_hour = [0] * 24
    for r in rows:
        if r["type"] in by_type:
            by_type[r["type"]] += 1
        try:
            by_hour[int(r["time"][:2])] += 1
        except Exception:
            pass

    total = len(rows)
    done = sum(1 for r in rows if r["status"])
    pending = total - done
    checks = get_checks(date)

    types = [
        {"type": t, "label": LABELS[t], "count": by_type[t]}
        for t in TYPE_ORDER
        if by_type[t] > 0
    ]

    if total == 0:
        summary = (
            "当日共巡检 %d 次，未发现告警。" % checks
            if checks
            else "当日暂无巡检记录。"
        )
    else:
        parts = "、".join(
            "%s %d 条" % (LABELS[t], by_type[t]) for t in TYPE_ORDER if by_type[t]
        )
        summary = "当日共巡检 %d 次，发现 %d 条告警，其中%s。" % (checks, total, parts)
        peak = max(range(24), key=lambda h: by_hour[h])
        if by_hour[peak] > 0:
            summary += "告警最集中的时段是 %02d:00—%02d:00。" % (peak, peak + 1)

    return {
        "date": date,
        "total": total,
        "done": done,
        "pending": pending,
        "checks": checks,
        "by_type": types,
        "by_hour": by_hour,
        "summary": summary,
    }


# ---------------------------------------------------------------- 员工
def _staff_state(health_expire):
    if not health_expire:
        return "normal"
    try:
        d = _date.fromisoformat(health_expire)
    except Exception:
        return "normal"
    days = (d - _date.today()).days
    if days < 0:
        return "expired"
    if days <= 30:
        return "soon"
    return "normal"


def list_staff():
    c = _conn()
    rows = c.execute("SELECT * FROM staff ORDER BY id DESC").fetchall()
    c.close()
    out = []
    for r in rows:
        out.append(
            {
                "id": r["id"],
                "name": r["name"],
                "gender": r["gender"] or "",
                "id_number": r["id_number"] or "",
                "health_expire": r["health_expire"] or "",
                "state": _staff_state(r["health_expire"]),
            }
        )
    return out


def add_staff(name, gender, id_number, health_expire):
    c = _conn()
    if id_number:
        dup = c.execute(
            "SELECT id FROM staff WHERE id_number=?", (id_number,)
        ).fetchone()
        if dup:
            c.close()
            return None, "该身份证号已存在"
    cur = c.execute(
        "INSERT INTO staff(name,gender,id_number,health_expire,created_at) "
        "VALUES(?,?,?,?,datetime('now','localtime'))",
        (name, gender, id_number, health_expire),
    )
    sid = cur.lastrowid
    c.commit()
    c.close()
    return sid, ""


def delete_staff(sid):
    c = _conn()
    cur = c.execute("DELETE FROM staff WHERE id=?", (sid,))
    c.commit()
    ok = cur.rowcount > 0
    c.close()
    return ok


# ---------------------------------------------------------------- 设置
def all_settings():
    c = _conn()
    rows = c.execute("SELECT key, value FROM settings").fetchall()
    c.close()
    return {r["key"]: r["value"] for r in rows}


def save_settings(values):
    c = _conn()
    for k, v in values.items():
        c.execute(
            "INSERT INTO settings(key,value) VALUES(?,?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (k, str(v)),
        )
    c.commit()
    c.close()
