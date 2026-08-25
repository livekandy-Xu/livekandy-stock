#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""补齐港股中报/季报到 js/quarterly_financials.js（akshare 东财港股报告期财报）。

背景：quarterly_financials.js 此前只有 A 股（新浪单季利润表），港股一只都没有——
原 fetch_hk_financials.py 依赖本机不存在的 westock-data 私有脚本，等于没有港股来源。
自选股里有 12 只港股，「财报跟踪 / FCF」卡对它们恒为空。

口径（与文件内 A 股条目完全一致，不做任何 A 股口径冒充）：
  · A 股条目存的是「年初至今累计值」（如茅台 25Q4 营收 1688 亿 = 全年），
    前端 js/panels_fund.js qtrackSingleOf() 自己按同年前一期做差分还原单季。
  · 本脚本同样只写「东财港股报告期报表的累计值原值」，不在离线层做任何差分/推算，
    交给前端同一套差分逻辑处理；港股半年报公司缺 0331/0930 期时，
    前端因「同年前一期缺失」自动显示「—」，属预期内的诚实降级。

数据来源（公开免费）：
  · 利润表   akshare stock_financial_hk_report_em(symbol='利润表',   indicator='报告期')
  · 现金流量 akshare stock_financial_hk_report_em(symbol='现金流量表', indicator='报告期')

关于报表币种：东财港股接口只给交易币种（stock_financial_hk_analysis_indicator_em 的 CURRENCY
对这 12 只全部返回 HKD），而报表金额实际多为人民币（如腾讯 2025 营业额 7436.89 亿即人民币口径）。
无法从公开源可靠取得「报表币种」，因此本脚本不做任何币种标注（meta 里如实写明源未提供），
绝不拿交易币种冒充报表币种。

铁律：任一期缺营收与净利 → 整期不写；整只抓不到 → 整只跳过（不写空壳）；
      A 股条目原样保留，union 合并，只增不减。

运行：
  py-backend/.venv/Scripts/python.exe fetch_hk_quarterly.py
  py-backend/.venv/Scripts/python.exe fetch_hk_quarterly.py --only 00700.HK,09988.HK
"""
import datetime
import json
import math
import os
import sys
import time

# 去代理：本机 HTTP_PROXY/HTTPS_PROXY=127.0.0.1:7897 会让出站请求全部失败
os.environ.pop("HTTP_PROXY", None)
os.environ.pop("HTTPS_PROXY", None)

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, 'py-backend', '.venv', 'Lib', 'site-packages'))
sys.path.insert(0, HERE)

import akshare as ak  # noqa: E402
from universe import load_full_universe  # noqa: E402

QF_PATH = os.path.join(HERE, 'js', 'quarterly_financials.js')

# 最多保留多少期（与 A 股条目量级一致）
MAX_PERIODS = 16
REQUEST_INTERVAL = 0.4
MAX_RETRY = 3
RETRY_BACKOFF = 2.0

# 利润表科目候选（东财港股 STD_ITEM_NAME，按优先级取第一个命中的）
REVENUE_ITEMS = ['营业额', '营运收入', '收入', '营业收入']
PROFIT_ITEMS = ['股东应占溢利', '本公司拥有人应占溢利', '股东应占利润', '母公司股东应占溢利']
# 现金流量表科目候选
OCF_ITEMS = ['经营业务现金净额', '经营活动现金流量净额', '经营业务所得现金净额']
ICF_ITEMS = ['投资业务现金净额', '投资活动现金流量净额']
FCF_ITEMS = ['融资业务现金净额', '融资活动现金流量净额']
CAPEX_ITEMS = ['购建固定资产', '购建无形资产及其他资产']  # 合计 ≈ A 股「购建长期资产支付的现金」


def _num(v):
    """数值归一：None / NaN / 非数值一律 None（0 是合法值）。"""
    if v is None:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    if math.isnan(f) or math.isinf(f):
        return None
    return f


def _yi(v):
    """原币元 -> 亿元，保留 2 位；None 透传。"""
    f = _num(v)
    return None if f is None else round(f / 1e8, 2)


def _with_retry(fn, *args, **kwargs):
    """节流 + 退避重试（东财高频连续请求会返回空响应）。"""
    last = None
    for attempt in range(MAX_RETRY):
        try:
            return fn(*args, **kwargs)
        except Exception as exc:
            last = exc
            if attempt < MAX_RETRY - 1:
                time.sleep(RETRY_BACKOFF * (attempt + 1))
    raise last


def _pick(table, names):
    """按候选科目名顺序取第一个命中的数值。"""
    for n in names:
        if n in table:
            v = _num(table[n])
            if v is not None:
                return v
    return None


class CaliberMismatch(Exception):
    """财年口径与文件内「自然年累计」不兼容（如财年 4/1 起算），必须整只跳过。"""


def _report_table(code, statement):
    """返回 ({ 'YYYYMMDD': { 科目名: 金额 } }, {期: 财年起始 MMDD})；接口无数据返回 ({}, {})。"""
    time.sleep(REQUEST_INTERVAL)
    df = _with_retry(ak.stock_financial_hk_report_em, stock=code, symbol=statement, indicator='报告期')
    if df is None or df.empty:
        return {}, {}
    out, starts = {}, {}
    for _, row in df.iterrows():
        period = str(row.get('REPORT_DATE'))[:10].replace('-', '')
        if len(period) != 8:
            continue
        name = str(row.get('STD_ITEM_NAME') or '').strip()
        if not name:
            continue
        out.setdefault(period, {})[name] = row.get('AMOUNT')
        sd = str(row.get('START_DATE') or '')[:10].replace('-', '')
        if len(sd) == 8:
            starts[period] = sd[4:]
    return out, starts


def _label(period):
    """'20250630' -> '25Q2'（按自然季末标注，与文件内 A 股条目同一约定）。"""
    yy, mm = period[2:4], period[4:6]
    q = {'03': 'Q1', '06': 'Q2', '09': 'Q3', '12': 'Q4'}.get(mm)
    return (yy + q) if q else (yy + '-' + mm)


def _yoy(cur, prev):
    """同比：基数缺失 / <=0 一律 None（亏损基数下的增长率会误导，按红线标缺失）。"""
    if cur is None or prev is None or prev <= 0:
        return None
    return round((cur - prev) / prev * 100, 2)


def build_rows(code):
    """构造某港股的报告期行列表（降序）；无有效数据返回 []。

    口径守门：文件内 A 股条目与前端 qtrackSingleOf 都假设「自然年累计（1/1 起算）」。
    财年非自然年的公司（如阿里巴巴财年 4/1—3/31，其 0331 期其实是全年累计）若照写，
    前端会把 12 个月的累计值当成单季展示 —— 属于用错口径冒充，按红线整只跳过。
    """
    income, starts = _report_table(code, '利润表')
    if not income:
        return []
    recent = sorted(income, reverse=True)[:MAX_PERIODS]
    bad = sorted({starts[p] for p in recent if p in starts and starts[p] != '0101'})
    if bad:
        raise CaliberMismatch(f'财年非自然年（累计起算 {"/".join(bad)}），与自然年累计口径不兼容')

    cash = {}
    try:
        cash, _ = _report_table(code, '现金流量表')
    except Exception as exc:
        print(f'    现金流量表不可用（{str(exc)[:60]}），该字段留空不编造')

    rows = []
    for period in recent:
        it = income[period]
        revenue = _yi(_pick(it, REVENUE_ITEMS))
        profit = _yi(_pick(it, PROFIT_ITEMS))
        if revenue is None and profit is None:
            continue  # 营收与净利都缺 → 该期无意义，整期不写
        prev_period = str(int(period[:4]) - 1) + period[4:]
        prev = income.get(prev_period, {})
        row = {
            'period': period,
            'label': _label(period),
            'revenue_yi': revenue,
            'net_profit_yi': profit,
            'yoy_revenue': _yoy(revenue, _yi(_pick(prev, REVENUE_ITEMS))),
            'yoy_profit': _yoy(profit, _yi(_pick(prev, PROFIT_ITEMS))),
        }
        cf = cash.get(period)
        if cf:
            ocf = _yi(_pick(cf, OCF_ITEMS))
            capex_parts = [_num(cf[n]) for n in CAPEX_ITEMS if n in cf and _num(cf[n]) is not None]
            capex = round(sum(capex_parts) / 1e8, 2) if capex_parts else None
            row['net_cash_flow_operate_yi'] = ocf
            row['net_cash_flow_invest_yi'] = _yi(_pick(cf, ICF_ITEMS))
            row['net_cash_flow_finance_yi'] = _yi(_pick(cf, FCF_ITEMS))
            row['capex_yi'] = capex
            row['free_cash_flow_yi'] = (round(ocf - capex, 2)
                                        if (ocf is not None and capex is not None) else None)
        rows.append(row)
    return rows


def load_quarterly(path):
    """解析 quarterly_financials.js，返回 (前缀文本, obj, 后缀文本)。"""
    txt = open(path, encoding='utf-8').read()
    marker = 'const QUARTERLY_FINANCIALS = '
    i = txt.index(marker) + len(marker)
    j = i
    while txt[j] in ' \t\r\n':
        j += 1
    assert txt[j] == '{', 'quarterly_financials.js 结构异常'
    depth = 0
    end = j
    for k in range(j, len(txt)):
        if txt[k] == '{':
            depth += 1
        elif txt[k] == '}':
            depth -= 1
            if depth == 0:
                end = k
                break
    return txt[:j], json.loads(txt[j:end + 1]), txt[end + 1:]


def main():
    only_arg = None
    argv = sys.argv[1:]
    if '--only' in argv:
        idx = argv.index('--only')
        only_arg = argv[idx + 1] if idx + 1 < len(argv) else None
    for a in argv:
        if a.startswith('--only='):
            only_arg = a.split('=', 1)[1]

    hk = [u for u in load_full_universe() if u['symbol'].endswith('.HK')]
    if only_arg:
        wanted = {s.strip().upper() for s in only_arg.split(',') if s.strip()}
        hk = [u for u in hk if u['symbol'].upper() in wanted]
    print(f'[universe] 港股 {len(hk)} 只：{[u["symbol"] for u in hk]}')

    prefix, obj, suffix = load_quarterly(QF_PATH)
    by = obj.setdefault('bySymbol', {})
    before_hk = sum(1 for s in by if s.endswith('.HK'))
    before_total = len(by)
    print(f'[baseline] 文件内共 {before_total} 只（其中港股 {before_hk} 只）；union 合并，只增不减')

    obj.setdefault('meta', {}).setdefault('hkQuarterly', {}).pop('currencyBySymbol', None)
    ok, skipped = [], []
    for u in hk:
        sym, name = u['symbol'], u['name']
        code = sym.split('.')[0]
        try:
            rows = build_rows(code)
            if not rows:
                skipped.append((sym, name, '接口无有效报告期数据'))
                print(f'  [SKIP] {sym} {name} -> 接口无有效报告期数据（整只不写，不编造）')
                continue
        except CaliberMismatch as exc:
            # 口径不兼容（非自然财年港股，如阿里财年 3 月截止）：
            # 本脚本(A股日历口径)不写该港股；但其正确口径单季由 fetch_westock.py
            # 以 preSingle 写入并拥有。此处必须「保留不删」，否则两写者冲突会清掉正确数据。
            skipped.append((sym, name, str(exc)))
            print(f'  [SKIP] {sym} {name} -> {exc}（保留文件中既有正确口径数据，不删除）')
            continue
        try:
            by[sym] = rows
            ok.append(sym)
            print(f'  [OK] {sym} {name} {len(rows)} 期 最新={rows[0]["label"]} '
                  f'营收={rows[0]["revenue_yi"]} 净利={rows[0]["net_profit_yi"]}')
        except Exception as exc:
            skipped.append((sym, name, str(exc)[:120]))
            print(f'  [SKIP] {sym} {name} -> {exc}')

    obj['meta']['hkQuarterly'].update({
        'source': 'akshare stock_financial_hk_report_em（东财港股报告期利润表/现金流量表）',
        'caliber': '年初至今累计值原值（与文件内 A 股条目同口径，单季由前端 qtrackSingleOf 差分还原）',
        'note': '港股半年报公司缺 0331/0930 期，前端因同年前一期缺失显示「—」，属诚实降级；'
                '拿不到的字段一律留空，绝不用 A 股口径冒充港股。',
        'reportCurrency': None,
        'reportCurrencyNote': '东财港股接口只提供交易币种（对全部 12 只均返回 HKD），'
                              '而报表金额实际多为人民币口径，公开源无可靠「报表币种」字段，故不做币种标注。',
        'generatedAt': datetime.datetime.now().replace(microsecond=0).isoformat(),
        'covered': len(ok),
        'skipped': [{'symbol': s, 'name': n, 'reason': r} for s, n, r in skipped],
    })

    tmp = QF_PATH + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        f.write(prefix + json.dumps(obj, ensure_ascii=False, indent=2) + suffix)
    os.replace(tmp, QF_PATH)

    # T05：JS 落盘后并网写入 market.db（best-effort，失败不影响抓取）
    try:
        import db_write_market
        db_write_market.sync_quarterly_financials()
    except Exception as _e:
        print(f'  [warn] market.db 同步失败（不影响 JS 落盘）: {_e}')

    after_hk = sum(1 for s in by if s.endswith('.HK'))
    print(f'\n[OK] 已写入 {QF_PATH}')
    print(f'港股覆盖 {before_hk} -> {after_hk} 只；文件内共 {before_total} -> {len(by)} 只')
    if skipped:
        print('未覆盖（如实记录，未写入任何占位数据）：')
        for sym, name, err in skipped:
            print(f'  - {sym} {name}: {err}')


if __name__ == '__main__':
    main()
