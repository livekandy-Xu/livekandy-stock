#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生成 js/live_financials.js —— 全宇宙「六关指标 + 年度财务」实时快照。

覆盖范围：universe.load_full_universe()（默认持仓 + 自选股 + 自定义股）。
数据来源：
  · A 股 —— akshare `stock_financial_abstract`（东财财报摘要，口径与 gen_extra_stocks.py 一致）
  · 港股 —— akshare `stock_financial_hk_analysis_indicator_em`（东财港股年度财务指标）
铁律：只写真实抓到的字段，抓不到就整只跳过并在末尾汇总，绝不为凑数编造。

运行：py-backend/.venv/Scripts/python.exe gen_live_financials.py
"""
import sys
import os
import json
import math
import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, 'py-backend', '.venv', 'Lib', 'site-packages'))
sys.path.insert(0, HERE)

import akshare as ak  # noqa: E402
from universe import load_full_universe  # noqa: E402

# 保留最近多少个年报期进入 annual_financials
ANNUAL_YEARS = 5

# 历史条目：曾写入 live_financials.js 但当前已不在 universe 的股票，继续刷新以免净减少
EXTRA_SYMBOLS = ['601717.SH']

# A 股财报摘要指标名 -> sixgate 字段名
A_SIXGATE_MAP = {
    'gross_margin': '毛利率',
    'net_margin': '销售净利率',
    'revenue_growth': '营业总收入增长率',
    'profit_growth': '归属母公司净利润增长率',
    'debt_ratio': '资产负债率',
    'roe': '净资产收益率(ROE)',
    'ocf_to_profit': '经营活动净现金/归属母公司的净利润',
}


def _num(v, digits=2):
    """数值归一：None / NaN / 非数值一律返回 None（0 是合法值）。"""
    if v is None:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    if math.isnan(f) or math.isinf(f):
        return None
    return round(f, digits)


def _ak_symbol(sym):
    """'600585.SH' -> 'sh600585'；'002594.SZ' -> 'sz002594'。"""
    code, _, suffix = sym.partition('.')
    return ('sh' if suffix.upper() == 'SH' else 'sz') + code


def fetch_a_share(sym):
    """A 股：返回 (sixgate, annual_financials)；任一步失败抛异常由调用方兜住。"""
    df = ak.stock_financial_abstract(symbol=_ak_symbol(sym))
    periods = [c for c in df.columns if c not in ('选项', '指标')]
    table = {}
    for _, row in df.iterrows():
        ind = row['指标']
        for p in periods:
            v = _num(row[p], 6)
            if v is not None:
                table.setdefault(p, {})[ind] = v

    annual_periods = sorted(p for p in table if str(p).endswith('1231'))
    if not annual_periods:
        raise ValueError('无年报期')

    annual = {}
    for p in annual_periods[-ANNUAL_YEARS:]:
        d = table[p]
        rev, prof = d.get('营业总收入'), d.get('归母净利润')
        if rev is None or prof is None:
            continue
        annual[str(p)[:4]] = {
            'revenue': round(rev / 1e8, 2),
            'profit': round(prof / 1e8, 2),
            'eps': _num(d.get('基本每股收益'), 4),
        }

    latest = annual_periods[-1]
    ld = table[latest]
    sixgate = {k: _num(ld.get(name)) for k, name in A_SIXGATE_MAP.items()}
    sixgate['fetched_period'] = str(latest)
    if all(sixgate[k] is None for k in A_SIXGATE_MAP):
        raise ValueError('六关指标全为空')
    return sixgate, annual


def fetch_hk(sym):
    """港股：返回 (sixgate, annual_financials, currency)。"""
    code = sym.split('.')[0]
    df = ak.stock_financial_hk_analysis_indicator_em(symbol=code, indicator='年度')
    if df is None or df.empty:
        raise ValueError('港股年度指标为空')
    df = df.sort_values('REPORT_DATE')

    annual = {}
    for _, row in df.tail(ANNUAL_YEARS).iterrows():
        year = str(row['REPORT_DATE'])[:4]
        rev, prof = _num(row.get('OPERATE_INCOME'), 6), _num(row.get('HOLDER_PROFIT'), 6)
        if rev is None or prof is None:
            continue
        annual[year] = {
            'revenue': round(rev / 1e8, 2),
            'profit': round(prof / 1e8, 2),
            'eps': _num(row.get('BASIC_EPS'), 4),
        }

    last = df.iloc[-1]
    # 港股源不直接给「经营现金流/归母净利润」，用同源的每股口径相除派生（每股经营现金流 ÷ 基本每股收益）
    per_ocf, per_eps = _num(last.get('PER_NETCASH_OPERATE'), 6), _num(last.get('BASIC_EPS'), 6)
    ocf_to_profit = round(per_ocf / per_eps, 2) if (per_ocf is not None and per_eps not in (None, 0)) else None

    sixgate = {
        'gross_margin': _num(last.get('GROSS_PROFIT_RATIO')),
        'net_margin': _num(last.get('NET_PROFIT_RATIO')),
        'revenue_growth': _num(last.get('OPERATE_INCOME_YOY')),
        'profit_growth': _num(last.get('HOLDER_PROFIT_YOY')),
        'debt_ratio': _num(last.get('DEBT_ASSET_RATIO')),
        'roe': _num(last.get('ROE_AVG')),
        'ocf_to_profit': ocf_to_profit,
        'fetched_period': str(last.get('REPORT_DATE'))[:10].replace('-', ''),
    }
    currency = str(last.get('CURRENCY') or '').strip() or None
    return sixgate, annual, currency


def legacy_symbols(path):
    """读出既有 live_financials.js 中的 symbol（含已移出 universe 的历史条目），只增不减。"""
    out = []
    try:
        with open(path, 'r', encoding='utf-8') as f:
            text = f.read()
    except OSError:
        return out
    import re
    body = text[text.find('"bySymbol"'):] if '"bySymbol"' in text else text
    for m in re.finditer(r'"(\d{5,6}\.(?:SH|SZ|HK))"\s*:\s*\{', body):
        sym = m.group(1)
        if sym not in out:
            out.append(sym)
    return out


def main():
    universe = load_full_universe()
    known = {u['symbol'] for u in universe}
    out_path = os.path.join(HERE, 'js', 'live_financials.js')
    # 历史条目（已移出自选但文件里已有真实数据）一并刷新，避免本次生成造成净减少
    for sym in legacy_symbols(out_path) + EXTRA_SYMBOLS:
        if sym in known:
            continue
        known.add(sym)
        universe.append({'symbol': sym, 'name': sym,
                         'market': 'hk' if sym.endswith('.HK') else 'a',
                         'code': sym.split('.')[0]})
    print(f'[universe] 共 {len(universe)} 只（含历史条目）')

    by_symbol = {}
    skipped = []
    now = datetime.datetime.now().replace(microsecond=0).isoformat()

    for u in universe:
        sym, name, market = u['symbol'], u['name'], u['market']
        try:
            if market == 'hk':
                sixgate, annual, currency = fetch_hk(sym)
                source = '东财港股年度财务指标（akshare stock_financial_hk_analysis_indicator_em）'
            else:
                sixgate, annual = fetch_a_share(sym)
                currency = 'CNY'
                source = '东财财报摘要（akshare stock_financial_abstract）'
            if not annual:
                raise ValueError('年度财务全为空')
            by_symbol[sym] = {
                # 历史条目在 universe 里查不到名字时置 null，不用 symbol 冒充名称
                'name': name if name != sym else None,
                'currency': currency,
                'sixgate': sixgate,
                'annual_financials': annual,
                'source': source,
                'lastFetched': now,
            }
            print(f'  [OK] {sym} {name} 期={sixgate["fetched_period"]} '
                  f'roe={sixgate["roe"]} gm={sixgate["gross_margin"]} 年度={list(annual.keys())}')
        except Exception as exc:  # 单只失败不影响其余，如实记录
            skipped.append((sym, name, str(exc)[:120]))
            print(f'  [SKIP] {sym} {name} -> {exc}')

    payload = {'bySymbol': by_symbol}
    header = (
        f'// Auto-generated live financials (sixgate / annual_financials) - {now}\n'
        f'// 由 gen_live_financials.py 生成：A股取东财财报摘要、港股取东财年度财务指标（akshare）。\n'
        f'// 覆盖 {len(by_symbol)}/{len(universe)} 只（universe.load_full_universe）；抓不到的股票整只不写入，绝不编造。\n'
    )
    with open(out_path, 'w', encoding='utf-8') as f:
        f.write(header + 'const LIVE_FINANCIALS = ' + json.dumps(payload, ensure_ascii=False, indent=2) + ';\n')

    print(f'\n[OK] 已写入 {out_path}')
    print(f'覆盖 {len(by_symbol)}/{len(universe)} 只')
    if skipped:
        print('未覆盖：')
        for sym, name, err in skipped:
            print(f'  - {sym} {name}: {err}')


if __name__ == '__main__':
    main()
