"""
migrate_js_to_mysql.py — JS 数据文件 13 个 → MySQL 迁移脚本

用法：
  python scripts/migrate_js_to_mysql.py              # 迁移全部 JS 文件
  python scripts/migrate_js_to_mysql.py quarterly    # 仅迁移 quarterly_financials.js

前置条件：
  1. mysql_config.json 已填写
  2. python db_mysql.py init  已建表
"""

import os
import sys
import re
import json

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

import db_mysql

# JS 文件 → (MySQL 表, 全局变量名, bySymbol 或 None)
JS_FILES = [
    ('js/quarterly_financials.js', 'QUARTERLY_FINANCIALS', 'bySymbol', 'quarterly_financials'),
    ('js/research_reports.js', 'RESEARCH_REPORTS', 'bySymbol', 'research_reports'),
    ('js/events_data.js', 'EVENT_DATA', 'bySymbol', 'stock_events'),
    ('js/margin_data.js', 'MARGIN_DATA', 'bySymbol', 'margin_data'),
    ('js/turnover_5y.js', 'TURNOVER_5Y', None, 'turnover_daily'),
    ('js/guba_sentiment.js', 'GUBA_SENTIMENT', None, 'guba_sentiment'),
    ('js/northbound_data.js', 'NORTHBOUND_DATA', None, 'northbound_holding'),
    ('js/roe_history.js', 'ROE_HISTORY', 'bySymbol', 'roe_history'),
    ('js/analyst_forecast.js', 'ANALYST_FORECASTS', 'bySymbol', 'analyst_forecasts'),
    ('js/region_split_real.js', 'REGION_SPLIT_REAL', None, 'region_split'),
    ('js/market_margin_data.js', 'MARKET_MARGIN_DATA', None, 'market_margin'),
    ('business_segments.js', 'BUSINESS_SEGMENTS', None, 'business_segments'),
]


def _parse_js_object(filepath, var_name):
    """从 JS 文件中提取全局变量赋值（const VAR = {...}; 或 window.VAR = {...};）"""
    with open(filepath, 'r', encoding='utf-8') as f:
        txt = f.read()
    # 匹配 const/var/let VAR = { 或 window.VAR = {
    pattern = r'(?:const|var|let|window\.)\s*' + re.escape(var_name) + r'\s*=\s*(\{)'
    m = re.search(pattern, txt)
    if not m:
        return None
    # 平衡括号解析（不用贪婪正则，避免字符串内括号干扰）
    start = m.start(1)
    depth = 0
    in_string = False
    escape = False
    string_char = None
    for i in range(start, len(txt)):
        ch = txt[i]
        if escape:
            escape = False
            continue
        if ch == '\\':
            escape = True
            continue
        if in_string:
            if ch == string_char:
                in_string = False
            continue
        if ch in ('"', "'", '`'):
            in_string = True
            string_char = ch
            continue
        if ch == '{':
            depth += 1
        elif ch == '}':
            depth -= 1
            if depth == 0:
                try:
                    return json.loads(txt[start:i + 1])
                except json.JSONDecodeError:
                    return None
    return None


def migrate_quarterly_financials(obj):
    """quarterly_financials.js → quarterly_financials 表"""
    by_sym = obj.get('bySymbol', {})
    rows = []
    for sym, arr in by_sym.items():
        for q in arr:
            rows.append({
                'symbol': sym,
                'period': str(q.get('period', '')),
                'label': q.get('label', ''),
                'revenue_yi': q.get('revenue_yi'),
                'net_profit_yi': q.get('net_profit_yi'),
                'yoy_revenue': q.get('yoy_revenue'),
                'yoy_profit': q.get('yoy_profit'),
                'net_cash_flow_operate_yi': q.get('net_cash_flow_operate_yi'),
                'net_cash_flow_invest_yi': q.get('net_cash_flow_invest_yi'),
                'capex_yi': q.get('capex_yi'),
                'free_cash_flow_yi': q.get('free_cash_flow_yi'),
                'asset_liab_ratio': q.get('asset_liab_ratio'),
                'report_date': q.get('report_date'),
                'source': q.get('source', 'sina'),
            })
    db_mysql.upsert_many('market', 'quarterly_financials', rows, ['symbol', 'period'])
    print('  quarterly_financials: {} 行（{} 股）'.format(len(rows), len(by_sym)))


def migrate_rseearch_reports(obj):
    """research_reports.js → research_reports 表"""
    by_sym = obj.get('bySymbol', {})
    rows = []
    for sym, arr in by_sym.items():
        for r in arr:
            rows.append({
                'doc_id': r.get('id', sym + '_' + str(r.get('publishDate', ''))),
                'symbol': sym,
                'publish_date': r.get('publishDate'),
                'org_name': r.get('institution', ''),
                'org_short': r.get('institution', ''),
                'author': r.get('author', ''),
                'rating_raw': r.get('ratingRaw', r.get('rating', '')),
                'rating_norm': r.get('rating', ''),
                'target_price': r.get('targetPrice', {}).get('value') if isinstance(r.get('targetPrice'), dict) else r.get('targetPrice'),
                'eps_forecast': json.dumps(r.get('eps', {}), ensure_ascii=False) if r.get('eps') else None,
                'risk_points': '；'.join(r.get('riskPoints', [])) if r.get('riskPoints') else None,
                'observation_points': '；'.join(r.get('observationPoints', [])) if r.get('observationPoints') else None,
                'text_kind': r.get('textKind', ''),
                'confidence': r.get('confidence', 'high'),
            })
    db_mysql.upsert_many('archive', 'research_reports', rows, ['doc_id'])
    print('  research_reports: {} 行（{} 股）'.format(len(rows), len(by_sym)))


def migrate_events(obj):
    """events_data.js → stock_events 表"""
    by_sym = obj.get('bySymbol', {})
    rows = []
    for sym, arr in by_sym.items():
        for e in arr:
            rows.append({
                'symbol': sym,
                'event_date': e.get('date', e.get('eventDate', '')),
                'event_type': e.get('type', e.get('category', '')),
                'title': e.get('title', ''),
                'description': e.get('description', e.get('detail', '')),
                'source': e.get('source', 'eastmoney'),
            })
    db_mysql.upsert_many('market', 'stock_events', rows, ['symbol', 'event_date', 'title'])
    print('  stock_events: {} 行（{} 股）'.format(len(rows), len(by_sym)))


def migrate_margin(obj):
    """margin_data.js → margin_data 表"""
    by_sym = obj.get('bySymbol', {})
    rows = []
    for sym, entry in by_sym.items():
        series = entry.get('series', entry) if isinstance(entry, dict) else entry
        if isinstance(series, list):
            for p in series:
                rows.append({
                    'symbol': sym, 'date': p.get('date', ''),
                    'rzye': p.get('rzye'), 'rzmre': p.get('rzmre'), 'rzche': p.get('rzche'),
                    'rqyl': p.get('rqyl'), 'rqmcl': p.get('rqmcl'), 'rqchl': p.get('rqchl'),
                    'rz_ratio': p.get('rz_ratio'),
                })
    db_mysql.upsert_many('market', 'margin_data', rows, ['symbol', 'date'])
    print('  margin_data: {} 行（{} 股）'.format(len(rows), len(by_sym)))


def migrate_turnover(obj):
    """turnover_5y.js → turnover_daily 表"""
    rows = []
    for sym, entry in obj.items():
        if not re.match(r'^\d{5,6}\.(SZ|SH|HK|BJ)$', sym):
            continue
        daily = entry.get('daily', []) if isinstance(entry, dict) else entry
        if isinstance(daily, list):
            for d in daily:
                rows.append({
                    'symbol': sym, 'trade_date': d.get('d', ''),
                    'turnover_rate': d.get('t'), 'amount': d.get('a'),
                })
    db_mysql.upsert_many('market', 'turnover_daily', rows, ['symbol', 'trade_date'], )
    print('  turnover_daily: {} 行'.format(len(rows)))


def migrate_generic(obj, table, key_cols, transform=None):
    """通用迁移：obj（dict by symbol 或 list）→ MySQL 表"""
    rows = []
    if isinstance(obj, dict):
        for sym, data in obj.items():
            if not re.match(r'^\d{5,6}\.(SZ|SH|HK|BJ)$', str(sym)):
                continue
            if isinstance(data, dict):
                row = dict(data)
                row['symbol'] = sym
                rows.append(row)
            elif isinstance(data, list):
                for item in data:
                    if isinstance(item, dict):
                        row = dict(item)
                        row['symbol'] = sym
                        rows.append(row)
    if transform:
        rows = [transform(r) for r in rows]
    db_mysql.upsert_many('market', table, rows, key_cols)
    print('  {}: {} 行'.format(table, len(rows)))


MIGRATORS = {
    'quarterly_financials': migrate_quarterly_financials,
    'research_reports': migrate_rseearch_reports,
    'stock_events': migrate_events,
    'margin_data': migrate_margin,
    'turnover_daily': migrate_turnover,
}


if __name__ == '__main__':
    target = sys.argv[1] if len(sys.argv) > 1 else 'all'
    import time
    t0 = time.time()

    for filepath, var_name, by_sym_key, table_name in JS_FILES:
        full_path = os.path.join(ROOT, filepath)
        if not os.path.exists(full_path):
            print('[SKIP] {} 不存在'.format(filepath))
            continue
        if target != 'all' and target not in filepath:
            continue
        print('\n--- {} ---'.format(filepath))
        obj = _parse_js_object(full_path, var_name)
        if obj is None:
            print('  [FAIL] 解析失败（变量 {} 未找到或 JSON 无效）'.format(var_name))
            continue
        # 如果有 bySymbol 层，提取
        if by_sym_key and isinstance(obj, dict) and by_sym_key in obj:
            obj = obj[by_sym_key] if isinstance(obj[by_sym_key], dict) else obj
        # 选择迁移函数
        migrator = MIGRATORS.get(table_name)
        if migrator:
            try:
                migrator(obj)
            except Exception as e:
                print('  [ERROR] {}'.format(str(e)[:200]))
        else:
            print('  [SKIP] 表 {} 暂无专用迁移函数'.format(table_name))

    print('\nJS 数据文件迁移完成，耗时 {:.1f}s'.format(time.time() - t0))
