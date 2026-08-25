"""user 数据 — 私有数据按用户隔离（MySQL 后端）。

复用多用户基础 schema：users / sessions / user_state(user_id, key, value)。
后端改为 MySQL（db_mysql.py），API 保持兼容（get_user_conn / ensure_default_user / upsert_user_state）。
"""
import os
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_USER = "kandy"

# 兼容 data_server.py 的 os.path.exists(db_user.USER_DB_PATH) 检查：
# 已迁移到 MySQL，但旧 data/user.db 文件保留作哨兵（存在即表示用户数据可用）。
USER_DB_PATH = os.path.join(HERE, "data", "user.db")


def get_user_conn():
    """返回 MySQL 兼容连接（SQLiteCompatConn，API 兼容 sqlite3.Connection）。"""
    import db_mysql
    return db_mysql.get_compat_conn('user')


def init_user_db():
    """幂等建表（MySQL 已有表则跳过）。"""
    conn = get_user_conn()
    try:
        conn.executescript("""
        CREATE TABLE IF NOT EXISTS users (
          id INT AUTO_INCREMENT PRIMARY KEY, username VARCHAR(50) UNIQUE, email VARCHAR(100),
          password_hash VARCHAR(200), role VARCHAR(20), status VARCHAR(20),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, last_login_at TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS sessions (
          token VARCHAR(200) PRIMARY KEY, user_id INT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          expires_at TIMESTAMP, user_agent VARCHAR(500), ip VARCHAR(50)
        );
        CREATE TABLE IF NOT EXISTS user_state (
          user_id INT NOT NULL, `key` VARCHAR(200) NOT NULL, value LONGTEXT,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (user_id, `key`)
        );
        """)
    finally:
        conn.close()


def ensure_default_user(conn=None):
    own = conn is None
    if own:
        conn = get_user_conn()
    try:
        row = conn.execute("SELECT id FROM users WHERE username=%s", (DEFAULT_USER,)).fetchone()
        if row:
            return row["id"]
        cur = conn.execute(
            "INSERT INTO users (username, role, status, created_at) VALUES (%s,%s,%s,%s)",
            (DEFAULT_USER, "owner", "active", datetime.now().isoformat()))
        conn.commit()
        return cur.lastrowid
    finally:
        if own:
            conn.close()


def upsert_user_state(conn, user_id, key, value):
    """MySQL ON DUPLICATE KEY UPDATE（替代 SQLite ON CONFLICT）。"""
    conn.execute(
        "INSERT INTO user_state (user_id, `key`, value, updated_at) VALUES (%s,%s,%s,%s) "
        "ON DUPLICATE KEY UPDATE value=VALUES(value), updated_at=VALUES(updated_at)",
        (user_id, key, value, datetime.now().isoformat()))
    conn.commit()


def count_user_state(conn, user_id):
    return conn.execute(
        "SELECT COUNT(*) AS n FROM user_state WHERE user_id=%s", (user_id,)).fetchone()["n"]


if __name__ == "__main__":
    init_user_db()
    print("MySQL user tables initialized")
