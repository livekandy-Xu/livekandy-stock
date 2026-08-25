"""
db_mysql.py — StockInsight MySQL 连接池 + CRUD 接口
替代 db_market.py / db_user.py / archive_db.py（SQLite）

用法：
  from db_mysql import get_conn, query, execute, execute_many
  rows = query('market', 'SELECT * FROM stocks WHERE symbol=%s', ('002594.SZ',))
  execute('market', 'INSERT INTO quote_snapshot (...) VALUES (...)', params)
  execute_many('market', 'INSERT INTO daily_prices (...) VALUES (...)', batch)

配置文件：mysql_config.json（用户填写远程 MySQL 凭据）
"""

import json
import os
import threading
import pymysql
from pymysql.cursors import DictCursor

_ROOT = os.path.dirname(os.path.abspath(__file__))
_CONFIG_PATH = os.path.join(_ROOT, 'mysql_config.json')
_CONFIG = None
_CONFIG_LOCK = threading.Lock()


def _load_config():
    """加载 mysql_config.json（线程安全、缓存）"""
    global _CONFIG
    if _CONFIG:
        return _CONFIG
    with _CONFIG_LOCK:
        if _CONFIG:
            return _CONFIG
        if not os.path.exists(_CONFIG_PATH):
            raise FileNotFoundError(
                'mysql_config.json 不存在。请从 mysql_config.template.json 复制并填写远程 MySQL 凭据。'
            )
        with open(_CONFIG_PATH, 'r', encoding='utf-8') as f:
            _CONFIG = json.load(f)
        # trim host 前后空格（用户填写时常见前导空格）
        _CONFIG['host'] = _CONFIG.get('host', '').strip()
        return _CONFIG


def get_conn(db_name='market'):
    """获取指定 database 的 MySQL 连接。

    db_name: 'market' | 'archive' | 'user'
    返回 pymysql.Connection（DictCursor），调用方负责 close() 或用 with 语法。
    """
    cfg = _load_config()
    db = cfg['databases'][db_name]
    ssl_cfg = cfg.get('ssl', {})
    ssl = ssl_cfg if ssl_cfg.get('enabled') else None
    conn = pymysql.connect(
        host=cfg['host'],
        port=cfg.get('port', 3306),
        user=cfg['user'],
        password=cfg['password'],
        database=db,
        charset=cfg.get('charset', 'utf8mb4'),
        connect_timeout=cfg.get('connect_timeout', 10),
        cursorclass=DictCursor,
        ssl=ssl,
    )
    return conn


# ---- SQLite 兼容包装 ----
# 模仿 sqlite3.Connection API（execute/commit/close/executescript），
# 自动转 ?→%s + DictCursor 返回 dict，使 db_user.py / archive_db.py / data_server.py 零改动切 MySQL。

class SQLiteCompatConn:
    """SQLite 连接兼容包装：用 MySQL (pymysql) 后端，API 兼容 sqlite3.Connection。"""

    def __init__(self, db_name='market'):
        self._conn = get_conn(db_name)
        self._db_name = db_name

    def execute(self, sql, params=()):
        # SQLite → MySQL SQL 方言转换
        sql_mysql = sql
        if '?' in sql_mysql:
            sql_mysql = sql_mysql.replace('?', '%s')
        # ON CONFLICT(cols) DO UPDATE SET col=excluded.col → ON DUPLICATE KEY UPDATE col=VALUES(col)
        # 支持多行 SQL（re.DOTALL），结束锚匹配到语句尾的 `)`（re.MULTILINE 下 $ 匹配行尾）
        if 'ON CONFLICT' in sql_mysql:
            import re as _re
            # 匹配到 SQL 字符串末尾（归档库 ON CONFLICT 多不以 ')' 收尾，故用贪婪到 $）
            sql_mysql = _re.sub(
                r'ON CONFLICT\s*\([^)]+\)\s*DO UPDATE SET\s+(.+)',
                lambda m: 'ON DUPLICATE KEY UPDATE '
                          + _re.sub(r'excluded\.(\w+)', r'VALUES(\1)', m.group(1)),
                sql_mysql, flags=_re.IGNORECASE | _re.DOTALL)
        # INSERT OR REPLACE INTO → REPLACE INTO
        sql_mysql = sql_mysql.replace('INSERT OR REPLACE INTO', 'REPLACE INTO')
        cur = self._conn.cursor()
        cur.execute(sql_mysql, params)
        return cur

    def executescript(self, sql):
        cur = self._conn.cursor()
        for stmt in sql.split(';'):
            stmt = stmt.strip()
            if stmt and not stmt.startswith('--') and not stmt.startswith('/*'):
                try:
                    cur.execute(stmt)
                except Exception:
                    pass  # 幂等：忽略已存在的表/索引
        self._conn.commit()

    def commit(self):
        self._conn.commit()

    def rollback(self):
        self._conn.rollback()

    def close(self):
        try:
            self._conn.close()
        except Exception:
            pass

    @property
    def row_factory(self):
        return None

    @row_factory.setter
    def row_factory(self, val):
        pass  # MySQL DictCursor 已返回 dict，无需设置


def get_compat_conn(db_name='market'):
    """返回 SQLiteCompatConn（兼容 sqlite3.Connection API）。"""
    return SQLiteCompatConn(db_name)


# ---- 便捷查询接口 ----

def query(db_name, sql, params=None):
    """查询并返回 dict 列表。自动开关连接。"""
    conn = get_conn(db_name)
    try:
        with conn.cursor() as cur:
            cur.execute(sql, params or ())
            return cur.fetchall()
    finally:
        conn.close()


def query_one(db_name, sql, params=None):
    """查询单行，返回 dict 或 None。"""
    conn = get_conn(db_name)
    try:
        with conn.cursor() as cur:
            cur.execute(sql, params or ())
            return cur.fetchone()
    finally:
        conn.close()


def execute(db_name, sql, params=None):
    """执行单条 SQL（INSERT/UPDATE/DELETE），返回 affected_rows。自动 commit。"""
    conn = get_conn(db_name)
    try:
        with conn.cursor() as cur:
            rows = cur.execute(sql, params or ())
            conn.commit()
            return rows
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def execute_many(db_name, sql, batch):
    """批量执行（INSERT），返回 affected_rows。自动 commit。
    batch: list of tuples/lists"""
    if not batch:
        return 0
    conn = get_conn(db_name)
    try:
        with conn.cursor() as cur:
            rows = cur.executemany(sql, batch)
            conn.commit()
            return rows
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def upsert(db_name, table, data, key_cols):
    """INSERT ... ON DUPLICATE KEY UPDATE 便捷接口。
    data: dict（单行）
    key_cols: list[str] 主键列名（不参与 UPDATE）"""
    cols = list(data.keys())
    placeholders = ', '.join(['%s'] * len(cols))
    col_names = ', '.join('`{}`'.format(c) for c in cols)
    update_cols = [c for c in cols if c not in key_cols]
    update_clause = ', '.join('`{}`=VALUES(`{}`)'.format(c, c) for c in update_cols) if update_cols else 'id=id'
    sql = 'INSERT INTO `{}` ({}) VALUES ({}) ON DUPLICATE KEY UPDATE {}'.format(
        table, col_names, placeholders, update_clause)
    return execute(db_name, sql, tuple(data.values()))


def upsert_many(db_name, table, rows, key_cols):
    """批量 UPSERT。rows: list[dict]"""
    if not rows:
        return 0
    cols = list(rows[0].keys())
    placeholders = ', '.join(['%s'] * len(cols))
    col_names = ', '.join('`{}`'.format(c) for c in cols)
    update_cols = [c for c in cols if c not in key_cols]
    update_clause = ', '.join('`{}`=VALUES(`{}`)'.format(c, c) for c in update_cols) if update_cols else 'id=id'
    sql = 'INSERT INTO `{}` ({}) VALUES ({}) ON DUPLICATE KEY UPDATE {}'.format(
        table, col_names, placeholders, update_clause)
    batch = [tuple(r[c] for c in cols) for r in rows]
    return execute_many(db_name, sql, batch)


def test_connection():
    """测试三个 database 的连通性，返回 dict。"""
    results = {}
    for db_name in ('market', 'archive', 'user'):
        try:
            rows = query(db_name, 'SELECT 1 AS ok')
            results[db_name] = 'OK' if rows and rows[0]['ok'] == 1 else 'FAIL'
        except Exception as e:
            results[db_name] = 'ERROR: ' + str(e)[:200]
    return results


def init_schema():
    """在配置的 database 中建表（幂等）。适配单库模式（三库同名时建在同一库）。
    跳过 CREATE DATABASE / USE 语句（用户可能无建库权限），直接建表。"""
    schema_path = os.path.join(_ROOT, 'scripts', 'mysql_schema.sql')
    if not os.path.exists(schema_path):
        raise FileNotFoundError('scripts/mysql_schema.sql 不存在')
    with open(schema_path, 'r', encoding='utf-8') as f:
        sql = f.read()
    # 分割为独立语句，跳过 CREATE DATABASE / USE / 注释
    statements = []
    for stmt in sql.split(';'):
        stmt = stmt.strip()
        if not stmt or stmt.startswith('--'):
            continue
        upper = stmt.upper()
        if upper.startswith('CREATE DATABASE') or upper.startswith('USE '):
            continue  # 跳过建库/切库（用配置的 database 名）
        statements.append(stmt)
    cfg = _load_config()
    # 连到第一个 database（单库模式下三个同名，直接用）
    db = cfg['databases']['market']
    conn = pymysql.connect(
        host=cfg['host'], port=cfg.get('port', 3306),
        user=cfg['user'], password=cfg['password'],
        database=db, charset='utf8mb4', connect_timeout=cfg.get('connect_timeout', 10),
        cursorclass=DictCursor,
    )
    try:
        with conn.cursor() as cur:
            for i, stmt in enumerate(statements):
                try:
                    cur.execute(stmt)
                except Exception as e:
                    print('  [stmt {}/{}] 出错: {} | SQL: {}...'.format(
                        i + 1, len(statements), str(e)[:100], stmt[:80]))
        conn.commit()
        return {'ok': True, 'statements': len(statements)}
    except Exception as e:
        conn.rollback()
        return {'ok': False, 'error': str(e)}
    finally:
        conn.close()


if __name__ == '__main__':
    import sys
    if len(sys.argv) > 1 and sys.argv[1] == 'init':
        print('正在执行建表 DDL...')
        r = init_schema()
        print(r)
    elif len(sys.argv) > 1 and sys.argv[1] == 'test':
        print('正在测试连接...')
        r = test_connection()
        for db, status in r.items():
            print('  {}: {}'.format(db, status))
    else:
        print('用法: python db_mysql.py [init|test]')
        print('  init — 执行建表 DDL（scripts/mysql_schema.sql）')
        print('  test — 测试三个 database 连通性')
