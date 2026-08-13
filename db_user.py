"""user.db — 私有数据按用户隔离（StockInsight 持久化地基 T01）。

复用多用户基础 PRD 已拍板 schema：users / sessions / user_state(user_id, key, value)。
原生 sqlite3，WAL 模式，零第三方依赖。私有数据（自选股/买卖价/笔记/SOTP 手工输入等）
按 user_id 行级隔离，与共享市场数据彻底分离。

DB 文件落 data/user.db（被 .gitignore 忽略，由迁移脚本生成与维护）。
"""
import os
import sqlite3
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
USER_DB_PATH = os.path.join(HERE, "data", "user.db")
DEFAULT_USER = "kandy"  # 单默认用户，预留多用户

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, username TEXT UNIQUE, email TEXT,
  password_hash TEXT, role TEXT, status TEXT,
  created_at TEXT, last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, user_id INTEGER, created_at TEXT,
  expires_at TEXT, user_agent TEXT, ip TEXT
);
CREATE TABLE IF NOT EXISTS user_state (
  user_id INTEGER NOT NULL, key TEXT NOT NULL, value TEXT, updated_at TEXT,
  PRIMARY KEY (user_id, key)
);
"""


def get_user_conn():
    os.makedirs(os.path.dirname(USER_DB_PATH), exist_ok=True)
    conn = sqlite3.connect(USER_DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA busy_timeout = 5000")
    return conn


def init_user_db():
    conn = get_user_conn()
    try:
        conn.executescript(SCHEMA)
        conn.commit()
    finally:
        conn.close()


def ensure_default_user(conn=None):
    own = conn is None
    if own:
        conn = get_user_conn()
    try:
        row = conn.execute("SELECT id FROM users WHERE username=?", (DEFAULT_USER,)).fetchone()
        if row:
            return row["id"]
        cur = conn.execute(
            "INSERT INTO users (username, role, status, created_at) VALUES (?,?,?,?)",
            (DEFAULT_USER, "owner", "active", datetime.now().isoformat()))
        conn.commit()
        return cur.lastrowid
    finally:
        if own:
            conn.close()


def upsert_user_state(conn, user_id, key, value):
    conn.execute(
        "INSERT INTO user_state (user_id, key, value, updated_at) VALUES (?,?,?,?) "
        "ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
        (user_id, key, value, datetime.now().isoformat()))
    conn.commit()


def count_user_state(conn, user_id):
    return conn.execute(
        "SELECT COUNT(*) AS n FROM user_state WHERE user_id=?", (user_id,)).fetchone()["n"]


if __name__ == "__main__":
    init_user_db()
    print("user.db initialized at", USER_DB_PATH)
