# -*- coding: utf-8 -*-
"""
抓取全量宇宙的「逐年一致预期 EPS」并落盘为 js/consensus_forecast.js。
- A 股：akshare stock_profit_forecast_ths(symbol)  → 逐年 EPS（元/RMB），含机构数/最小/最大/均值
- 港股：akshare stock_hk_profit_forecast_et(symbol) → 按券商×财政年度，聚合每股盈利（经济通，单位港仙 → ÷100 得港元）
数据诚信：仅抓取真实免费源；失败/缺年份的个股或年份如实留空（GAP），绝不编造。
净利不直接抓取，由前端 EPS × 总股本 推算（与「实际列」同口径、单位安全）；营收逐年无免费源，前端保留「待接入」。
"""
import os, sys, json, time, datetime

# 代理坑：本机 HTTP(S)_PROXY=127.0.0.1:7897 会让出站请求失败 → 剥离直连
os.environ.pop('HTTP_PROXY', None)
os.environ.pop('HTTPS_PROXY', None)

import akshare as ak
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from universe import load_full_universe

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(ROOT, 'js', 'consensus_forecast.js')
AS_OF = datetime.date.today().isoformat()


def fetch_a(code):
    """A 股：同花顺逐年 EPS 一致预期。返回 {年份(str): {eps, eps_min, eps_max, inst}}。"""
    df = ak.stock_profit_forecast_ths(symbol=code)
    out = {}
    for _, r in df.iterrows():
        try:
            yr = int(r['年度'])
            out[str(yr)] = {
                'eps': round(float(r['均值']), 4),
                'eps_min': round(float(r['最小值']), 4),
                'eps_max': round(float(r['最大值']), 4),
                'inst': int(r['预测机构数']),
            }
        except Exception:
            continue
    return out


def fetch_hk(code):
    """港股：经济通逐年每股盈利（港仙）→ 按财政年度取均值 ÷100 得港元 EPS。返回 {年份(str): {eps, inst}}。"""
    df = ak.stock_hk_profit_forecast_et(symbol=code)
    df = df.dropna(subset=['每股盈利', '财政年度'])
    if df.empty:
        return {}
    df['_yr'] = df['财政年度'].astype(int)
    df['_eps'] = df['每股盈利'].astype(float) / 100.0  # 港仙 → 港元
    g = df.groupby('_yr')['_eps'].mean()
    inst = df.groupby('_yr')['证券商'].nunique()
    out = {}
    for yr, eps in g.items():
        out[str(int(yr))] = {
            'eps': round(float(eps), 4),
            'inst': int(inst.get(yr, 0)),
        }
    return out


def main():
    stocks = load_full_universe()
    data = {}
    ok = 0
    gap = 0
    for s in stocks:
        sym = s['symbol']
        market = (s.get('market') or '').lower()
        code = sym.split('.')[0]
        try:
            if market == 'a':
                yrs = fetch_a(code)
            elif market == 'hk':
                yrs = fetch_hk(code)
            else:
                yrs = {}
            if yrs:
                data[sym] = yrs
                ok += 1
                print('  OK  %s (%s) years=%s' % (sym, market, sorted(yrs.keys())))
            else:
                gap += 1
                print('  GAP %s (%s) 无逐年数据' % (sym, market))
        except Exception as e:
            gap += 1
            print('  ERR %s (%s): %s' % (sym, market, repr(e)[:120]))
        time.sleep(0.4)  # 礼貌限速

    lines = []
    lines.append('// Auto-generated year-by-year consensus EPS forecasts')
    lines.append('//   A 股: akshare stock_profit_forecast_ths (同花顺) — EPS 单位 元(RMB)')
    lines.append('//   港股: akshare stock_hk_profit_forecast_et (经济通) — 每股盈利港仙 ÷100 → 港元(HKD)')
    lines.append('// 抓取日 %s。净利未直接抓取，由前端 EPS × 总股本 推算（与「实际列」同口径）；营收逐年无免费源→前端保留「待接入」。' % AS_OF)
    lines.append('// 数据诚信：失败/缺年份如实留空(GAP)，绝不编造。')
    lines.append('const CONSENSUS_FORECAST_ASOF = %s;' % json.dumps(AS_OF))
    lines.append('const CONSENSUS_FORECAST = {')
    items = ['  %s: %s' % (json.dumps(sym), json.dumps(data[sym], ensure_ascii=False)) for sym in sorted(data.keys())]
    lines.append(',\n'.join(items))
    lines.append('};')
    with open(OUT, 'w', encoding='utf-8') as f:
        f.write('\n'.join(lines) + '\n')
    print('\n写入 %s：%d 只命中 / %d 只 GAP，共 %d 只。' % (OUT, ok, gap, len(stocks)))


if __name__ == '__main__':
    main()
