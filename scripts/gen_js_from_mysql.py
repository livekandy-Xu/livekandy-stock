"""
gen_js_from_mysql.py — 从 MySQL 生成 JS 数据文件（前端兼容层）

用法：
  python scripts/gen_js_from_mysql.py              # 生成全部
  python scripts/gen_js_from_mysql.py quarterly    # 仅生成 quarterly_financials.js

生成后前端 loader.js 加载的 JS 文件数据来自 MySQL（唯一数据源），不再依赖抓取脚本生成的文件。
"""

import os
import sys
import json
from decimal import Decimal
from datetime import date, datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

import db_mysql


class MySQLJSONEncoder(json.JSONEncoder):
    """处理 MySQL 返回的 Decimal/date/datetime 类型"""
    def default(self, obj):
        if isinstance(obj, Decimal):
            return float(obj) if obj % 1 else int(obj)
        if isinstance(obj, (date, datetime)):
            return obj.isoformat()
        return super().default(obj)


def _write_js(filepath, var_name, data, header_comment="", use_window=False):
    """写 JS 文件。use_window=True 时用 window.VAR = {...}（兼容原格式）。"""
    full_path = os.path.join(ROOT, filepath)
    content = header_comment + '\n' if header_comment else ''
    prefix = 'window.' if use_window else 'const '
    content += prefix + var_name + ' = ' + json.dumps(data, ensure_ascii=False, indent=1, cls=MySQLJSONEncoder) + ';\n'
    with open(full_path, 'w', encoding='utf-8') as f:
        f.write(content)
    size = len(content)
    print('  {} → {} ({}KB)'.format(filepath, var_name, size // 1024))


def gen_quarterly_financials():
    """quarterly_financials 表 → js/quarterly_financials.js"""
    rows = db_mysql.query('market', 'SELECT * FROM quarterly_financials ORDER BY symbol, period')
    if not rows:
        # 空保护：源无数据时不写空文件，避免把磁盘上带现金流的好数据清空（"FCF 老在掉"的诱因之一）
        print('  [warn] quarterly_financials 表无数据，跳过生成（保留磁盘现有文件）')
        return
    by_symbol = {}
    for r in rows:
        sym = r['symbol']
        if sym not in by_symbol:
            by_symbol[sym] = []
        by_symbol[sym].append({
            'period': r['period'], 'label': r.get('label', ''),
            'revenue_yi': r.get('revenue_yi'), 'net_profit_yi': r.get('net_profit_yi'),
            'yoy_revenue': r.get('yoy_revenue'), 'yoy_profit': r.get('yoy_profit'),
            'net_cash_flow_operate_yi': r.get('net_cash_flow_operate_yi'),
            'net_cash_flow_invest_yi': r.get('net_cash_flow_invest_yi'),
            'capex_yi': r.get('capex_yi'), 'free_cash_flow_yi': r.get('free_cash_flow_yi'),
            'asset_liab_ratio': r.get('asset_liab_ratio'),
            'report_date': str(r['report_date']) if r.get('report_date') else None,
            'source': r.get('source', ''),
        })
    obj = {'meta': {'generatedAt': _now(), 'source': 'MySQL'}, 'bySymbol': by_symbol}
    _write_js('js/quarterly_financials.js', 'QUARTERLY_FINANCIALS', obj,
              '// 由 gen_js_from_mysql.py 从 MySQL 生成（唯一数据源）')


def gen_roe_history():
    """roe_history 表 → js/roe_history.js"""
    rows = db_mysql.query('market', 'SELECT * FROM roe_history ORDER BY symbol, year')
    by_symbol = {}
    for r in rows:
        sym = r['symbol']
        if sym not in by_symbol:
            by_symbol[sym] = []
        by_symbol[sym].append({
            'year': r['year'], 'roe': r.get('roe'),
            'roeWeighted': r.get('roe_weighted'),
        })
    obj = {'bySymbol': by_symbol}
    _write_js('js/roe_history.js', 'ROE_HISTORY', obj)


def gen_region_split():
    """region_split 表 → js/region_split_real.js
    半年频：MySQL year 年报=int(年) 如 2024，中报=int(年)*10+1 如 20241。
    前端 key：年报="2024"，中报="2024H1"（保证时间轴顺序：…2024年报→2024H1(中报)→2025年报… 用自定义排序）。"""
    rows = db_mysql.query('market', 'SELECT * FROM region_split ORDER BY symbol, year')
    obj = {}
    for r in rows:
        sym = r['symbol']
        if sym not in obj:
            obj[sym] = {'years': {}, 'updated_at': None}
        yr = r['year']
        is_interim = (yr % 10 == 1) and (yr > 1000)  # 20241 类 → 中报
        base_year = yr // 10 if is_interim else yr
        js_key = ("%dH1" % base_year) if is_interim else str(base_year)
        # period_label 优先用库内字段，否则推断
        pl = r.get('period_label') or (("%d中报" % base_year) if is_interim else ("%d年报" % base_year))
        overseas_rev = r.get('overseas_rev')
        domestic_rev = r.get('domestic_rev')
        total_rev = r.get('total_rev')
        # 总营收为空但海内外拆分都有时，按真实披露值加总回填（不编造）
        if total_rev is None and overseas_rev is not None and domestic_rev is not None:
            total_rev = float(overseas_rev) + float(domestic_rev)
        # 记录该股最新更新时间（跨年份取最大 updated_at）
        _ua = r.get('updated_at')
        if _ua:
            _ua_str = str(_ua)
            if not obj[sym]['updated_at'] or _ua_str > obj[sym]['updated_at']:
                obj[sym]['updated_at'] = _ua_str
        obj[sym]['years'][js_key] = {
            'status': r.get('status', ''),
            'overseas_pct': r.get('overseas_pct'),
            'overseas_rev': overseas_rev,
            'domestic_rev': domestic_rev,
            'domestic_pct': r.get('domestic_pct'),
            'total_rev': total_rev,
            'ann_date': str(r['ann_date']) if r.get('ann_date') else None,
            'period_label': pl,
            'report_type': 'interim' if is_interim else 'annual',
            'source_url': r.get('source_url'),
            'page': r.get('page'),
            'method': r.get('method', ''),
        }
    _write_js('js/region_split_real.js', 'REGION_SPLIT_REAL', obj, use_window=True)


def gen_analyst_forecasts():
    """analyst_forecasts 表 → js/analyst_forecast.js"""
    rows = db_mysql.query('market', 'SELECT * FROM analyst_forecasts')
    by_symbol = {}
    for r in rows:
        by_symbol[r['symbol']] = {
            'consensus': r.get('consensus_rating', ''),
            'targetPrice': r.get('consensus_target_price'),
            'eps': {'thisYear': r.get('eps_this_year'), 'nextYear': r.get('eps_next_year'),
                    'nextTwoYear': r.get('eps_next_two_year')},
            'reportCount': r.get('report_count', 0),
        }
    obj = {'bySymbol': by_symbol}
    _write_js('js/analyst_forecast.js', 'ANALYST_FORECASTS', obj)


def gen_events():
    """stock_events 表 → js/events_data.js"""
    rows = db_mysql.query('market', 'SELECT * FROM stock_events ORDER BY symbol, event_date DESC')
    by_symbol = {}
    for r in rows:
        sym = r['symbol']
        if sym not in by_symbol:
            by_symbol[sym] = []
        by_symbol[sym].append({
            'date': str(r['event_date']) if r.get('event_date') else '',
            'type': r.get('event_type', ''), 'title': r.get('title', ''),
            'description': r.get('description', ''), 'source': r.get('source', ''),
        })
    obj = {'bySymbol': by_symbol}
    _write_js('js/events_data.js', 'EVENT_DATA', obj)


def gen_margin_data():
    """margin_data 表 → js/margin_data.js"""
    rows = db_mysql.query('market', 'SELECT * FROM margin_data ORDER BY symbol, date')
    by_symbol = {}
    for r in rows:
        sym = r['symbol']
        if sym not in by_symbol:
            by_symbol[sym] = {'latest': {}, 'series': []}
        entry = by_symbol[sym]
        p = {
            'date': str(r['date']) if r.get('date') else '',
            'rzye': r.get('rzye'), 'rzmre': r.get('rzmre'), 'rzche': r.get('rzche'),
            'rqyl': r.get('rqyl'), 'rqmcl': r.get('rqmcl'), 'rqchl': r.get('rqchl'),
            'rz_ratio': r.get('rz_ratio'),
        }
        entry['series'].append(p)
        entry['latest'] = p
    obj = {'bySymbol': by_symbol}
    _write_js('js/margin_data.js', 'MARGIN_DATA', obj)


def gen_guba_sentiment():
    """guba_sentiment 表 → js/guba_sentiment.js"""
    rows = db_mysql.query('market', 'SELECT * FROM guba_sentiment')
    obj = {}
    for r in rows:
        obj[r['symbol']] = {
            'posts': r.get('posts'), 'replies': r.get('replies'),
            'score': r.get('sentiment_score'), 'rank': r.get('heat_rank'),
        }
    _write_js('js/guba_sentiment.js', 'GUBA_SENTIMENT', obj)


def gen_northbound():
    """northbound_holding 表 → js/northbound_data.js"""
    rows = db_mysql.query('market', 'SELECT * FROM northbound_holding')
    obj = {}
    for r in rows:
        obj[r['symbol']] = {
            'hold_shares': r.get('hold_shares'), 'hold_ratio': r.get('hold_ratio'),
            'hold_market_cap': r.get('hold_market_cap'),
            'date': str(r['date']) if r.get('date') else '', 'source': r.get('source', ''),
        }
    _write_js('js/northbound_data.js', 'NORTHBOUND_DATA', obj)


def gen_business_segments():
    """business_segments 表 → business_segments.js"""
    rows = db_mysql.query('market', 'SELECT * FROM business_segments ORDER BY symbol, period')
    obj = {}
    for r in rows:
        sym = r['symbol']
        if sym not in obj:
            obj[sym] = {'report_date': str(r.get('period', '')), 'by_product': [], 'by_industry': []}
        kind = r.get('segment_kind', 'by_product')
        if kind not in obj[sym]:
            obj[sym][kind] = []
        obj[sym][kind].append({
            'name': r.get('segment_name', ''), 'income': r.get('revenue'),
            'ratio': r.get('ratio'), 'profit_margin': r.get('profit_margin'),
        })
    _write_js('business_segments.js', 'BUSINESS_SEGMENTS', obj)


def gen_research_reports():
    """research_reports 表 → js/research_reports.js

    输出「对象格式」（与 fetch_research_reports.py / 前端 renderResearchTrackCard 对齐）：
      bySymbol[sym] = {reports:[...], initialized:True, empty:bool, generatedAt, source}
    关键修正：此前误输出裸数组 bySymbol[sym]=[...]，导致前端 rtDataHTML 读 entry.reports
    为 undefined → 研报跟踪卡整卡空白（"数据又没了"）。改为对象格式后重生成即可修复。
    """
    rows = db_mysql.query('archive', 'SELECT * FROM research_reports ORDER BY symbol, publish_date DESC')
    by_symbol = {}
    for r in rows:
        sym = r['symbol']
        if sym not in by_symbol:
            by_symbol[sym] = {'reports': [], 'initialized': True, 'empty': False,
                              'generatedAt': _now(), 'source': 'MySQL'}
        report = {
            'id': r['doc_id'], 'publishDate': str(r['publish_date']) if r.get('publish_date') else '',
            'institution': r.get('org_name', ''), 'author': r.get('author', ''),
            'rating': r.get('rating_norm', ''), 'ratingRaw': r.get('rating_raw', ''),
            'textKind': r.get('text_kind', ''), 'confidence': r.get('confidence', 'high'),
        }
        if r.get('target_price'):
            report['targetPrice'] = {'value': r['target_price'], 'currency': 'CNY'}
        if r.get('risk_points'):
            report['riskPoints'] = r['risk_points'].split('；')
        if r.get('observation_points'):
            report['observationPoints'] = r['observation_points'].split('；')
        if r.get('eps_forecast'):
            try:
                report['eps'] = json.loads(r['eps_forecast'])
            except Exception:
                pass
        by_symbol[sym]['reports'].append(report)
    # 标记各股空态（无研报的标的也建对象位，前端按 empty 显示"已初始化·暂无研报"）
    for sym in by_symbol:
        by_symbol[sym]['empty'] = (len(by_symbol[sym]['reports']) == 0)
    obj = {'meta': {'generatedAt': _now(), 'source': 'MySQL'}, 'bySymbol': by_symbol}
    _write_js('js/research_reports.js', 'RESEARCH_REPORTS', obj)


def gen_research_reports_neodata():
    """research_reports_neodata 表 → js/research_reports_neodata.js"""
    rows = db_mysql.query('market', 'SELECT * FROM research_reports_neodata ORDER BY symbol, publish_date DESC')
    by_symbol = {}
    for r in rows:
        sym = r['symbol']
        if sym not in by_symbol:
            by_symbol[sym] = {'reports': []}
        tp = None
        if r.get('target_price') is not None:
            tp = {'value': float(r['target_price']), 'currency': r.get('target_currency') or 'CNY'}
        eps = None
        if r.get('eps'):
            try:
                eps = json.loads(r['eps'])
            except Exception:
                pass
        risk = None
        if r.get('risk_points'):
            try:
                risk = json.loads(r['risk_points'])
            except Exception:
                pass
        obs = None
        if r.get('observation_points'):
            try:
                obs = json.loads(r['observation_points'])
            except Exception:
                pass
        report = {
            'id': r['id'], 'symbol': sym,
            'title': r.get('title'), 'institution': r.get('institution'),
            'author': r.get('author'),
            'publishDate': r.get('publish_date'),
            'rating': r.get('rating'), 'ratingChange': r.get('rating_change'),
            'targetPrice': tp, 'eps': eps, 'coreView': r.get('core_view'),
            'riskPoints': risk, 'observationPoints': obs, 'pdfUrl': r.get('pdf_url'),
            'textKind': r.get('text_kind'), 'reportType': r.get('report_type'),
            'source': {
                'title': r.get('source_title'), 'url': r.get('source_url'),
                'docId': r.get('source_doc_id'), 'rawText': r.get('source_raw_text'),
                'provider': r.get('source_provider'),
            },
        }
        by_symbol[sym]['reports'].append(report)
    obj = {'bySymbol': by_symbol}
    _write_js('js/research_reports_neodata.js', 'RESEARCH_REPORTS_NEODATA', obj)


def _now():
    from datetime import datetime
    return datetime.now().strftime('%Y-%m-%dT%H:%M:%S')


GENERATORS = {
    'quarterly': gen_quarterly_financials,
    'roe': gen_roe_history,
    'region': gen_region_split,
    'analyst': gen_analyst_forecasts,
    'events': gen_events,
    'margin': gen_margin_data,
    'guba': gen_guba_sentiment,
    'northbound': gen_northbound,
    'segments': gen_business_segments,
    'research': gen_research_reports,
    'neodata': gen_research_reports_neodata,
}


if __name__ == '__main__':
    target = sys.argv[1] if len(sys.argv) > 1 else 'all'
    print('=== 从 MySQL 生成 JS 文件 ===')
    if target == 'all':
        for name, gen in GENERATORS.items():
            try:
                gen()
            except Exception as e:
                print('  [ERROR] {}: {}'.format(name, str(e)[:150]))
    else:
        gen = GENERATORS.get(target)
        if gen:
            gen()
        else:
            print('未知目标: {}，可选: {}'.format(target, ', '.join(GENERATORS.keys())))
    print('完成')
