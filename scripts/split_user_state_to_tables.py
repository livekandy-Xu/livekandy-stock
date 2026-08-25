"""拆分 user_state JSON blob 到专用结构化表。

将 user_state 表中的 JSON blob（watchlist/notes/settings/sotp/exec_remarks 等）
拆分到专用结构化表，支持索引和高效查询。

Usage: python scripts/split_user_state_to_tables.py
"""
import os
import sys
import json
import urllib.parse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

import db_mysql

UID = 1  # default user kandy


def parse(v):
    """user_state value 是 JSON 字符串，但可能被双重编码"""
    if v is None:
        return None
    try:
        obj = json.loads(v)
        if isinstance(obj, str):
            try:
                obj = json.loads(obj)
            except Exception:
                pass
        return obj
    except Exception:
        return v


def alter_add(table, col, typ):
    """幂等加列"""
    try:
        db_mysql.execute('market', f'ALTER TABLE `{table}` ADD COLUMN `{col}` {typ}')
        print(f'  +{table}.{col} {typ}')
    except Exception:
        pass  # 列已存在


def main():
    # ========== 0. ALTER 补缺失列 ==========
    print('=== 0. ALTER 补缺失列 ===')
    alter_add('user_watchlist', 'name', 'VARCHAR(20)')
    alter_add('user_watchlist', 'market', 'VARCHAR(10)')
    alter_add('user_watchlist', 'code', 'VARCHAR(10)')
    alter_add('user_watchlist', 'currency', 'VARCHAR(5) DEFAULT \"¥\"')
    alter_add('user_watchlist', 'is_custom', 'TINYINT(1) DEFAULT 0')

    alter_add('user_notes', 'note_id', 'VARCHAR(50)')
    alter_add('user_notes', 'note_type', 'VARCHAR(20)')
    alter_add('user_notes', 'stock_name', 'VARCHAR(20)')
    alter_add('user_notes', 'title', 'VARCHAR(200)')
    alter_add('user_notes', 'tag', 'VARCHAR(50)')

    alter_add('user_settings', 'tags', 'VARCHAR(500)')

    alter_add('exec_remarks', 'remark_text', 'TEXT')
    alter_add('exec_remarks', 'ttl_until', 'VARCHAR(30)')
    # remark_date DATE → VARCHAR(20)（缓存数据日期格式不标准）
    try:
        db_mysql.execute('market', 'ALTER TABLE exec_remarks MODIFY COLUMN remark_date VARCHAR(20)')
    except Exception:
        pass

    alter_add('key_persons', 'source', 'VARCHAR(50)')
    alter_add('key_persons', 'updated_at', 'VARCHAR(30)')

    # ========== 1. 读取 user_state ==========
    print('\n=== 1. 读取 user_state ===')
    r = db_mysql.query('user', 'SELECT `key`, `value` FROM user_state WHERE user_id=%s', (UID,))
    state = {row['key']: row['value'] for row in r}
    print(f'  user_state: {len(state)} keys')

    # ========== 2. user_watchlist ==========
    print('\n=== 2. user_watchlist ===')
    wl = parse(state.get('stockinsight_watchlist'))
    if isinstance(wl, list):
        for i, item in enumerate(wl):
            db_mysql.execute('market',
                'INSERT INTO user_watchlist (user_id, symbol, name, market, code, currency, is_custom, sort_order) '
                'VALUES (%s,%s,%s,%s,%s,%s,%s,%s) '
                'ON DUPLICATE KEY UPDATE name=VALUES(name), is_custom=VALUES(is_custom)',
                (UID, item.get('symbol', ''), item.get('name', ''), item.get('market', ''),
                 item.get('code', ''), item.get('currency', '¥'),
                 1 if item.get('is_custom') else 0, i))
        print(f'  user_watchlist: {len(wl)} rows')

    # ========== 3. user_notes ==========
    print('\n=== 3. user_notes ===')
    notes = parse(state.get('stockinsight_notes'))
    if isinstance(notes, list):
        for n in notes:
            db_mysql.execute('market',
                'INSERT INTO user_notes (user_id, note_id, note_type, symbol, stock_name, tag, title, content, category) '
                'VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) '
                'ON DUPLICATE KEY UPDATE title=VALUES(title), content=VALUES(content)',
                (UID, n.get('id', ''), n.get('type', ''), n.get('symbol', ''),
                 n.get('stockName', ''), n.get('tag', ''), n.get('title', ''),
                 n.get('content', ''), n.get('type', '')))
        print(f'  user_notes: {len(notes)} rows')

    # reportnotes 也存到 user_notes
    rn = parse(state.get('stockinsight_reportnotes'))
    if isinstance(rn, dict):
        rn_count = 0
        for sym, arr in rn.items():
            if isinstance(arr, list):
                for item in arr:
                    db_mysql.execute('market',
                        'INSERT INTO user_notes (user_id, note_id, note_type, symbol, title, content, category) '
                        'VALUES (%s,%s,%s,%s,%s,%s,%s) '
                        'ON DUPLICATE KEY UPDATE content=VALUES(content)',
                        (UID, item.get('id', ''), 'reportlink', sym,
                         item.get('link', '')[:200], item.get('note', ''), 'reportlink'))
                    rn_count += 1
        print(f'  user_notes (reportlinks): {rn_count} rows')

    # ========== 4. user_settings ==========
    print('\n=== 4. user_settings ===')
    settings = parse(state.get('stockinsight_settings'))
    tags = parse(state.get('stockinsight_stock_tags'))
    if isinstance(settings, dict):
        for sym, cfg in settings.items():
            if not isinstance(cfg, dict):
                continue
            tag_list = tags.get(sym, []) if isinstance(tags, dict) else []
            tag_str = ','.join(tag_list) if isinstance(tag_list, list) else ''
            db_mysql.execute('market',
                'INSERT INTO user_settings (user_id, symbol, buy_price, buy_method, sell_price, sell_method, buy_source, sell_source, tags) '
                'VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) '
                'ON DUPLICATE KEY UPDATE buy_price=VALUES(buy_price), sell_price=VALUES(sell_price), tags=VALUES(tags)',
                (UID, sym, cfg.get('buy_price'), cfg.get('buy_method', ''),
                 cfg.get('sell_price'), cfg.get('sell_method', ''),
                 cfg.get('buy_source', ''), cfg.get('sell_source', ''), tag_str))
        print(f'  user_settings: {len(settings)} rows')

    # ========== 5. user_sotp_custom ==========
    print('\n=== 5. user_sotp_custom ===')
    sotp_count = 0
    for k, v in state.items():
        if k.startswith('stockinsight_sotp_pe_'):
            rest = k[len('stockinsight_sotp_pe_'):]
            parts = rest.split('_', 1)
            if len(parts) == 2:
                sym = parts[0]
                seg_name = urllib.parse.unquote(parts[1])
                pe_val = parse(v)
                try:
                    pe_float = float(pe_val)
                except Exception:
                    pe_float = None
                db_mysql.execute('market',
                    'INSERT INTO user_sotp_custom (user_id, symbol, segment_name, pe) '
                    'VALUES (%s,%s,%s,%s) ON DUPLICATE KEY UPDATE pe=VALUES(pe)',
                    (UID, sym, seg_name, pe_float))
                sotp_count += 1
    print(f'  user_sotp_custom: {sotp_count} rows')

    # ========== 6. exec_remarks ==========
    print('\n=== 6. exec_remarks ===')
    er = parse(state.get('stockinsight_execremarks'))
    er_count = 0
    kp_set = set()
    if isinstance(er, dict):
        for sym, entry in er.items():
            if not isinstance(entry, dict):
                continue
            remarks = entry.get('remarks', {})
            if isinstance(remarks, dict):
                for person, remark_list in remarks.items():
                    kp_set.add((sym, person, entry.get('updatedAt', '')))
                    if isinstance(remark_list, list):
                        for rmk in remark_list:
                            if isinstance(rmk, dict):
                                try:
                                    db_mysql.execute('market',
                                        'INSERT INTO exec_remarks (symbol, person_name, remark_date, remark, remark_text, source, ttl_until) '
                                        'VALUES (%s,%s,%s,%s,%s,%s,%s) '
                                        'ON DUPLICATE KEY UPDATE remark_text=VALUES(remark_text)',
                                        (sym, person, rmk.get('date', '') or None,
                                         (rmk.get('text', '') or rmk.get('content', ''))[:500],
                                         (rmk.get('text', '') or rmk.get('content', '')),
                                         rmk.get('source', ''), entry.get('ttlUntil', '')))
                                    er_count += 1
                                except Exception:
                                    pass  # 跳过格式不匹配的记录
    print(f'  exec_remarks: {er_count} rows')

    # ========== 7. key_persons ==========
    print('\n=== 7. key_persons ===')
    for sym, person, updated_at in kp_set:
        db_mysql.execute('market',
            'INSERT INTO key_persons (symbol, person_name, source, updated_at) '
            'VALUES (%s,%s,%s,%s) ON DUPLICATE KEY UPDATE updated_at=VALUES(updated_at)',
            (sym, person, 'exec_remarks_cache', updated_at))
    print(f'  key_persons: {len(kp_set)} rows')

    # ========== 8. macro 手动覆盖 → macro_indicators ==========
    print('\n=== 8. macro_indicators (手动覆盖) ===')
    cpi_manual = parse(state.get('macro_cpi_manual'))
    if isinstance(cpi_manual, list):
        for item in cpi_manual:
            if isinstance(item, dict):
                db_mysql.execute('market',
                    'INSERT INTO macro_indicators (indicator_key, period, value, source, is_manual) '
                    'VALUES (%s,%s,%s,%s,1) ON DUPLICATE KEY UPDATE value=VALUES(value), is_manual=1',
                    ('cpi_manual', str(item.get('year', '')), item.get('value'), '用户手动覆盖'))
        print(f'  macro_indicators (cpi_manual): {len(cpi_manual)} rows')

    growth_manual = parse(state.get('macro_growth_manual'))
    if isinstance(growth_manual, dict):
        gm_count = 0
        for sym, arr in growth_manual.items():
            if isinstance(arr, list):
                for item in arr:
                    if isinstance(item, dict):
                        db_mysql.execute('market',
                            'INSERT INTO macro_indicators (indicator_key, period, value, source, is_manual) '
                            'VALUES (%s,%s,%s,%s,1) ON DUPLICATE KEY UPDATE value=VALUES(value), is_manual=1',
                            (f'growth_manual_{sym}', str(item.get('year', '')),
                             item.get('value'), '用户手动覆盖'))
                        gm_count += 1
        print(f'  macro_indicators (growth_manual): {gm_count} rows')

    # ========== 9. user_removed ==========
    print('\n=== 9. user_removed ===')
    removed = parse(state.get('stockinsight_removed'))
    if isinstance(removed, list):
        for sym in removed:
            db_mysql.execute('market',
                'INSERT INTO user_removed (user_id, symbol) VALUES (%s,%s) '
                'ON DUPLICATE KEY UPDATE symbol=VALUES(symbol)',
                (UID, sym))
        print(f'  user_removed: {len(removed)} rows')
    else:
        print('  user_removed: 无数据')

    # ========== 验证 ==========
    print('\n=== 拆分后 MySQL 专用表行数 ===')
    total = 0
    for t in ['user_watchlist', 'user_notes', 'user_settings', 'user_sotp_custom',
               'exec_remarks', 'key_persons', 'user_removed']:
        r = db_mysql.query('market', f'SELECT COUNT(*) AS c FROM `{t}`')
        c = r[0]['c']
        total += c
        print(f'  {t}: {c}')
    print(f'  合计: {total} 行结构化数据')

    # 剩余空表
    print('\n=== 剩余空表（运行时/实时类）===')
    for t in ['celebrity_remarks', 'sessions']:
        r = db_mysql.query('market', f'SELECT COUNT(*) AS c FROM `{t}`')
        print(f'  {t}: {r[0]["c"]} (运行时生成)')


if __name__ == '__main__':
    main()
