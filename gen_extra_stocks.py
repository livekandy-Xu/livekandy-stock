#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生成 extra_stocks.js：为 600585(海螺水泥) / 600036(招商银行) 补齐全量真实数据。
复用 data_server.py 的抓取函数 + akshare 财报摘要。运行：python gen_extra_stocks.py
"""
import sys, os, json, math, time, datetime
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'py-backend', '.venv', 'Lib', 'site-packages'))

import akshare as ak
import importlib.util

ROOT = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('ds', os.path.join(ROOT, 'data_server.py'))
ds = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ds)


def get_financials(symbol_ak):
    df = ak.stock_financial_abstract(symbol=symbol_ak)
    periods = [c for c in df.columns if c not in ('选项', '指标')]
    data = {}
    for _, row in df.iterrows():
        ind = row['指标']
        for p in periods:
            v = row[p]
            try:
                if v is not None and not (isinstance(v, float) and math.isnan(v)):
                    data.setdefault(p, {})[ind] = float(v)
            except Exception:
                pass
    annual = sorted([p for p in data if p.endswith('1231')])
    years = annual[-3:]
    af = {}
    for p in years:
        yr = p[:4]
        d = data[p]
        rev = d.get('营业总收入')
        prof = d.get('归母净利润')
        if rev and prof:
            af[yr] = {'revenue': round(rev / 1e8, 2), 'profit': round(prof / 1e8, 2)}
    lp = annual[-1]
    ld = data[lp]

    def g(name):
        v = ld.get(name)
        return round(v, 2) if isinstance(v, (int, float)) and not (isinstance(v, float) and math.isnan(v)) else None

    six = {
        'gross_margin': g('毛利率'),
        'net_margin': g('销售净利率'),
        'revenue_growth': g('营业总收入增长率'),
        'profit_growth': g('归属母公司净利润增长率'),
        'debt_ratio': g('资产负债率'),
        'roe': g('净资产收益率(ROE)'),
        'ocf_to_profit': g('经营活动净现金/归属母公司的净利润'),
        'fetched_period': lp,
    }
    return af, six


def calc_ttm(dividends):
    cutoff = datetime.datetime.now() - datetime.timedelta(days=365)
    ttm = 0.0
    for d in dividends:
        try:
            if datetime.datetime.strptime(d['date'], '%Y-%m-%d') > cutoff:
                ttm += d['dps']
        except Exception:
            pass
    return round(ttm, 4)


def build(market, code, name, is_financial):
    print(f'\n[BUILD] {market}{code} {name}')
    q = ds.fetch_quote(market, code)
    divs = ds.fetch_dividends_sina(code) if market != 'hk' else ds.fetch_dividends_hk(code)
    prices = ds.fetch_prices_chunked(market, code)
    af, six = get_financials(('sh' if market == 'sh' else 'sz') + code)

    ttm_dps = calc_ttm(divs)
    dy = round(ttm_dps / q['current_price'] * 100, 2) if q['current_price'] > 0 else 0
    recent = [d for d in divs if d['year'] >= 2021]
    annual_div = {}
    for d in divs:
        annual_div[d['year']] = round(annual_div.get(d['year'], 0) + d['dps'], 4)
    annual_div = {k: v for k, v in sorted(annual_div.items(), reverse=True)}

    cur = q['current_price']
    return {
        'id': 'extra_' + code,
        'symbol': f'{code}.{"SH" if market=="sh" else "SZ" if market=="sz" else "HK"}',
        'name': name,
        'market': market,
        'is_financial': is_financial,
        'currency': '¥',
        'current_price': round(cur, 2),
        'prev_close': round(q['prev_close'], 2),
        'pe_ttm': round(q['pe_ttm'], 2),
        'pb': round(q.get('pb', 0), 2),
        'eps_ttm': round(q['eps_ttm'], 4),
        'total_market_cap_yi': round(q['total_market_cap_yi'], 2),
        'total_shares_yi': round(q['total_shares_yi'], 4),
        'dps_ttm': ttm_dps,
        'dividend_yield': dy,
        'buy_price': round(cur * 0.85, 2),
        'buy_method': 'direct',
        'sell_price': round(cur * 1.3, 2),
        'sell_method': 'direct',
        'dividends': recent,
        'annual_dividends': annual_div,
        'price_history': {
            'dates': [p['date'] for p in prices],
            'closes': [p['close'] for p in prices],
            'highs': [p['high'] for p in prices],
            'lows': [p['low'] for p in prices],
        },
        'annual_financials': af,
        'sixgate': six,
        'has_full_data': True,
    }


stocks = [
    build('sh', '600585', '海螺水泥', False),
    build('sh', '600036', '招商银行', True),
]

out = '// 自动生成：600585/600036 全量真实数据（行情+分红+K线+财报六关）。\n' \
      '// 由 gen_extra_stocks.py 基于 data_server 抓取函数 + akshare 生成。\n' \
      '// 仅补充两只原样本缺失的股票；合并逻辑按 symbol 去重，完整数据优先。\n' \
      'window.EXTRA_STOCKS = ' + json.dumps(stocks, ensure_ascii=False, indent=2) + ';\n'

with open(os.path.join(ROOT, 'extra_stocks.js'), 'w', encoding='utf-8') as f:
    f.write(out)

print('\n[OK] extra_stocks.js 已生成，共', len(stocks), '只股票')
for s in stocks:
    print(f"  {s['symbol']} {s['name']}: 价格{s['current_price']} K线{len(s['price_history']['dates'])}根 "
          f"分红{len(s['dividends'])}条 财报年份{list(s['annual_financials'].keys())} "
          f"sixgate.roe={s['sixgate']['roe']} gm={s['sixgate']['gross_margin']}")
