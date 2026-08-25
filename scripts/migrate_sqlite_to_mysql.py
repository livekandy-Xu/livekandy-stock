"""
migrate_sqlite_to_mysql.py — SQLite 3 库 → MySQL 迁移脚本

用法：
  python scripts/migrate_sqlite_to_mysql.py              # 迁移全部 3 库
  python scripts/migrate_sqlite_to_mysql.py market        # 仅迁移 market.db
  python scripts/migrate_sqlite_to_mysql.py archive      # 仅迁移 archive.db
  python scripts/migrate_sqlite_to_mysql.py user         # 仅迁移 user.db

前置条件：
  1. mysql_config.json 已填写远程 MySQL 凭据
  2. python db_mysql.py init  已执行建表 DDL
"""

import sqlite3
import os
import sys
import time

# 项目根目录
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

import db_mysql

SQLITE_PATHS = {
    'market': os.path.join(ROOT, 'data', 'market.db'),
    'archive': os.path.join(ROOT, 'data', 'archive.db'),
    'user': os.path.join(ROOT, 'data', 'user.db'),
}


def _sqlite_conn(db_name):
    path = SQLITE_PATHS[db_name]
    if not os.path.exists(path):
        print('  [SKIP] {} 不存在'.format(path))
        return None
    return sqlite3.connect(path)


def _batch_insert(db_name, table, columns, rows, batch_size=500):
    """批量 INSERT ... ON DUPLICATE KEY UPDATE"""
    if not rows:
        print('  [{}] 0 行，跳过'.format(table))
        return 0
    col_names = ', '.join('`{}`'.format(c) for c in columns)
    placeholders = ', '.join(['%s'] * len(columns))
    # ON DUPLICATE KEY UPDATE：所有非主键列 = VALUES(col)
    update_clause = ', '.join('`{}`=VALUES(`{}`)'.format(c, c) for c in columns)
    sql = 'INSERT INTO `{}` ({}) VALUES ({}) ON DUPLICATE KEY UPDATE {}'.format(
        table, col_names, placeholders, update_clause)
    total = 0
    for i in range(0, len(rows), batch_size):
        batch = rows[i:i + batch_size]
        try:
            n = db_mysql.execute_many(db_name, sql, batch)
            total += n
        except Exception as e:
            print('  [{}] 批次 {}/{} 出错: {}'.format(table, i // batch_size + 1,
                                                       (len(rows) + batch_size - 1) // batch_size, str(e)[:200]))
            # 尝试逐行插入（跳过错误行）
            for row in batch:
                try:
                    db_mysql.execute(db_name, sql, row)
                    total += 1
                except Exception:
                    pass
    print('  [{}] {} 行已迁移'.format(table, total))
    return total


def migrate_market():
    """market.db → stockinsight_market"""
    print('\n=== 迁移 market.db → stockinsight_market ===')
    conn = _sqlite_conn('market')
    if not conn:
        return
    conn.row_factory = sqlite3.Row
    c = conn.cursor()

    # 表映射：SQLite 表 → (MySQL 表名, [列名列表])
    migrations = [
        ('stocks', 'stocks', ['symbol', 'name', 'market', 'code', 'currency', 'industry', 'listing_date', 'is_custom']),
        ('quote_snapshot', 'quote_snapshot', ['symbol', 'current_price', 'prev_close', 'pe_ttm', 'pb', 'eps_ttm', 'total_market_cap_yi', 'total_shares_yi']),
        ('daily_prices', 'daily_prices', ['symbol', 'trade_date', 'open', 'high', 'low', 'close', 'volume', 'turnover']),
        ('dividends', 'dividends', ['symbol', 'year', 'ex_dividend_date', 'dividend_per_share', 'dividend_yield', 'dividend_type']),
        ('quarterly_financials', 'quarterly_financials', ['symbol', 'period', 'revenue', 'net_profit', 'ops_cashflow', 'fcf', 'gross_margin', 'source']),
        ('business_segments', 'business_segments', ['symbol', 'period', 'segment_kind', 'segment_name', 'revenue', 'ratio', 'source']),
        ('live_financials', 'live_financials', ['symbol', 'report_date', 'annual_revenue', 'annual_net_profit', 'roe', 'debt_ratio', 'fcf_yield', 'source']),
        ('policy_cards', 'policy_cards', ['id', 'region', 'category', 'title', 'summary', 'pub_date', 'source', 'manual_override']),
        ('macro_indicators', 'macro_indicators', ['indicator_key', 'period', 'value', 'source', 'is_manual']),
    ]

    for sqlite_table, mysql_table, cols in migrations:
        try:
            rows = c.execute('SELECT {} FROM "{}"'.format(', '.join(cols), sqlite_table)).fetchall()
            data = [tuple(row[c] for c in cols) for row in rows]
            _batch_insert('market', mysql_table, cols, data)
        except Exception as e:
            print('  [{}] 表读取/迁移失败: {}'.format(sqlite_table, str(e)[:200]))

    conn.close()


def migrate_archive():
    """archive.db → stockinsight_archive"""
    print('\n=== 迁移 archive.db → stockinsight_archive ===')
    conn = _sqlite_conn('archive')
    if not conn:
        return
    conn.row_factory = sqlite3.Row
    c = conn.cursor()

    migrations = [
        ('documents', 'documents',
         ['doc_id', 'doc_kind', 'symbol', 'title', 'publish_date', 'source', 'source_url', 'pdf_path', 'text_status']),
        ('research_reports', 'research_reports',
         ['doc_id', 'symbol', 'publish_date', 'org_name', 'org_short', 'author', 'rating_raw', 'rating_norm']),
        ('filings', 'filings',
         ['doc_id', 'symbol', 'ann_date', 'title', 'filing_type', 'period', 'announcement_id', 'org_id']),
        ('fetch_watermark', 'fetch_watermark',
         ['scope', 'data_type', 'last_date', 'last_id', 'total_fetched', 'last_status', 'last_error']),
        ('fetch_runs', 'fetch_runs',
         ['id', 'data_type', 'scope', 'started_at', 'finished_at', 'new_docs', 'new_pdfs', 'new_texts']),
    ]

    for sqlite_table, mysql_table, cols in migrations:
        try:
            rows = c.execute('SELECT {} FROM "{}"'.format(', '.join('"' + col + '"' for col in cols), sqlite_table)).fetchall()
            data = [tuple(row[c] for c in cols) for row in rows]
            _batch_insert('archive', mysql_table, cols, data, batch_size=200)
        except Exception as e:
            print('  [{}] 表读取/迁移失败: {}'.format(sqlite_table, str(e)[:200]))

    conn.close()


def migrate_user():
    """user.db → stockinsight_user"""
    print('\n=== 迁移 user.db → stockinsight_user ===')
    conn = _sqlite_conn('user')
    if not conn:
        return
    conn.row_factory = sqlite3.Row
    c = conn.cursor()

    migrations = [
        ('users', 'users', ['id', 'username', 'email', 'password_hash', 'role', 'status', 'created_at', 'last_login_at']),
        ('sessions', 'sessions', ['token', 'user_id', 'created_at', 'expires_at', 'user_agent', 'ip']),
        ('user_state', 'user_state', ['user_id', 'key', 'value', 'updated_at']),
    ]

    for sqlite_table, mysql_table, cols in migrations:
        try:
            rows = c.execute('SELECT {} FROM "{}"'.format(', '.join('"' + col + '"' for col in cols), sqlite_table)).fetchall()
            data = [tuple(row[c] for c in cols) for row in rows]
            _batch_insert('user', mysql_table, cols, data)
        except Exception as e:
            print('  [{}] 表读取/迁移失败: {}'.format(sqlite_table, str(e)[:200]))

    conn.close()


def verify():
    """迁移后行数核对"""
    print('\n=== 行数核对 ===')
    for db_name in ('market', 'archive', 'user'):
        sqlite_path = SQLITE_PATHS[db_name]
        if not os.path.exists(sqlite_path):
            continue
        sconn = sqlite3.connect(sqlite_path)
        sc = sconn.cursor()
        tables = sc.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").fetchall()
        for (t,) in tables:
            try:
                s_count = sc.execute('SELECT COUNT(*) FROM "{}"'.format(t)).fetchone()[0]
            except Exception:
                s_count = '?'
            try:
                m_rows = db_mysql.query(db_name, 'SELECT COUNT(*) AS c FROM `{}`'.format(t))
                m_count = m_rows[0]['c'] if m_rows else '?'
            except Exception as e:
                m_count = 'ERR:{}'.format(str(e)[:50])
            status = '✓' if str(s_count) == str(m_count) else '✗'
            print('  {} {} SQLite={} MySQL={}'.format(status, t, s_count, m_count))
        sconn.close()


if __name__ == '__main__':
    target = sys.argv[1] if len(sys.argv) > 1 else 'all'
    t0 = time.time()

    if target in ('all', 'market'):
        migrate_market()
    if target in ('all', 'archive'):
        migrate_archive()
    if target in ('all', 'user'):
        migrate_user()

    if target == 'all':
        verify()

    print('\n迁移完成，耗时 {:.1f}s'.format(time.time() - t0))
