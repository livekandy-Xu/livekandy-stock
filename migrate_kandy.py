import json, os, sqlite3, sys

ROOT = os.path.dirname(os.path.abspath(__file__))
DB = os.path.join(ROOT, "stockinsight.db")
SRC = os.path.join(ROOT, "user_data.json")
datetime = __import__("datetime")
dt = datetime.datetime
tz = datetime.timezone


def main():
    if not os.path.exists(SRC):
        print("user_data.json 不存在，跳过")
        return
    d = json.load(open(SRC, encoding="utf-8"))
    state = d.get("state") or {}
    conn = sqlite3.connect(DB, timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    u = conn.execute("SELECT id FROM users WHERE username='Kandy'").fetchone()
    if not u:
        print("Kandy 账号不存在（历史 SQLite 迁移工具：请先启动 data_server.py 触发 MySQL 种子），中止")
        sys.exit(1)
    uid = u["id"]
    now = dt.now(tz.utc).isoformat()
    n = 0
    bytes_total = 0
    for k, v in state.items():
        if not (k.startswith("stockinsight_") or k.startswith("macro_")):
            continue
        val = v if isinstance(v, str) else json.dumps(v, ensure_ascii=False)
        conn.execute(
            "INSERT INTO user_state(user_id,key,value,updated_at) VALUES(?,?,?,?) "
            "ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
            (uid, k, val, now))
        n += 1
        bytes_total += len(val)
    conn.commit()
    conn.close()
    print("已迁移 %d 个键到 Kandy(user_id=%s)，约 %.2f MB" % (n, uid, bytes_total / 1024 / 1024))


if __name__ == "__main__":
    main()
