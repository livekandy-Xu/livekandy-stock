#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生成 js/live_financials.js —— 全宇宙「六关指标 + 年度财务」实时快照。

覆盖范围：universe.load_full_universe()（合并全部股票）。
数据来源：
  · A 股 —— akshare `stock_financial_abstract`（东财财报摘要，口径与 gen_extra_stocks.py 一致）
  · 港股 —— akshare `stock_financial_hk_analysis_indicator_em`（东财港股年度财务指标）
铁律：只写真实抓到的字段，抓不到就整只跳过并在末尾汇总，绝不为凑数编造。

写文件策略：与既有 js/live_financials.js 按 symbol 做 union 合并（本次抓到的优先），
源限流/不可用时只会「不更新」，绝不会让已有股票凭空消失（防回归硬保证）。

运行：
  py-backend/.venv/Scripts/python.exe gen_live_financials.py
  py-backend/.venv/Scripts/python.exe gen_live_financials.py --only 601717.SH,688256.SH   # 定点补抓
  py-backend/.venv/Scripts/python.exe gen_live_financials.py --missing                    # 只抓文件里还缺的
"""
import sys
import os
import json
import math
import re
import time
import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, 'py-backend', '.venv', 'Lib', 'site-packages'))
sys.path.insert(0, HERE)

import akshare as ak  # noqa: E402
from universe import load_full_universe  # noqa: E402

# 保留最近多少个年报期进入 annual_financials
ANNUAL_YEARS = 5

# 抓取节流与重试：东财在高频连续请求下会返回空响应（表现为 JSONDecodeError），
# 导致「明明源可用却整批 SKIP」的假性缺失。加请求间隔 + 指数退避重试后可稳定拿全。
REQUEST_INTERVAL = 0.35
MAX_RETRY = 3
RETRY_BACKOFF = 1.8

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


def _with_retry(fn, sym):
    """对单只股票的抓取做节流 + 重试；仍失败则抛出最后一次异常，由调用方如实记录。"""
    last = None
    for attempt in range(MAX_RETRY):
        try:
            return fn(sym)
        except Exception as exc:  # 空响应 / 网络抖动 / 限流
            last = exc
            if attempt < MAX_RETRY - 1:
                time.sleep(RETRY_BACKOFF * (attempt + 1))
    raise last


def load_existing(path):
    """读出既有 live_financials.js 的 bySymbol（用于 union 合并，保证只增不减）。"""
    try:
        with open(path, 'r', encoding='utf-8') as f:
            text = f.read()
    except OSError:
        return {}
    marker = 'const LIVE_FINANCIALS = '
    i = text.find(marker)
    if i < 0:
        return {}
    j = i + len(marker)
    while j < len(text) and text[j] in ' \t\r\n':
        j += 1
    if j >= len(text) or text[j] != '{':
        return {}
    depth = 0
    end = j
    for k in range(j, len(text)):
        if text[k] == '{':
            depth += 1
        elif text[k] == '}':
            depth -= 1
            if depth == 0:
                end = k
                break
    try:
        obj = json.loads(text[j:end + 1])
    except Exception:
        return {}
    by = obj.get('bySymbol')
    return by if isinstance(by, dict) else {}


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
    full_universe = list(universe)  # 覆盖率统计始终以全量宇宙为分母，不受 --only/--missing 影响

    # union 基线：既有文件内容全部保留，本次抓到的按 symbol 覆盖（新数据优先）。
    # 这样即便源临时不可用/限流，也只会「不更新」，绝不会让已有股票凭空消失。
    existing = load_existing(out_path)
    by_symbol = dict(existing)
    print(f'[baseline] 既有文件覆盖 {len(existing)} 只（本次采用 union 合并，只增不减）')

    # --only SYM,SYM / --missing：定点补抓，避免对已成功的股票重复请求（源侧限流时尤为重要）
    only_arg = next((a.split('=', 1)[1] for a in sys.argv[1:] if a.startswith('--only=')), None)
    if only_arg is None and '--only' in sys.argv[1:]:
        idx = sys.argv.index('--only')
        only_arg = sys.argv[idx + 1] if idx + 1 < len(sys.argv) else None
    if only_arg:
        wanted = {s.strip().upper() for s in only_arg.split(',') if s.strip()}
        universe = [u for u in universe if u['symbol'].upper() in wanted]
        print(f'[--only] 本次仅抓 {len(universe)} 只：{[u["symbol"] for u in universe]}')
    elif '--missing' in sys.argv[1:]:
        universe = [u for u in universe if u['symbol'] not in existing]
        print(f'[--missing] 本次仅抓文件中缺失的 {len(universe)} 只：{[u["symbol"] for u in universe]}')
    if not universe:
        print('[skip] 没有需要抓取的股票，文件保持不变。')
        return
    fetched = []
    skipped = []
    now = datetime.datetime.now().replace(microsecond=0).isoformat()

    for u in universe:
        sym, name, market = u['symbol'], u['name'], u['market']
        try:
            time.sleep(REQUEST_INTERVAL)
            if market == 'hk':
                sixgate, annual, currency = _with_retry(fetch_hk, sym)
                source = '东财港股年度财务指标（akshare stock_financial_hk_analysis_indicator_em）'
            else:
                sixgate, annual = _with_retry(fetch_a_share, sym)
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
            fetched.append(sym)
            print(f'  [OK] {sym} {name} 期={sixgate["fetched_period"]} '
                  f'roe={sixgate["roe"]} gm={sixgate["gross_margin"]} 年度={list(annual.keys())}')
        except Exception as exc:  # 单只失败不影响其余，如实记录
            kept = ' (保留既有数据)' if sym in existing else ''
            skipped.append((sym, name, str(exc)[:120], bool(kept)))
            print(f'  [SKIP] {sym} {name}{kept} -> {exc}')

    # 排序输出，diff 更稳定
    payload = {'bySymbol': {k: by_symbol[k] for k in sorted(by_symbol)}}
    covered = sum(1 for u in full_universe if u['symbol'] in by_symbol)
    header = (
        f'// Auto-generated live financials (sixgate / annual_financials) - {now}\n'
        f'// 由 gen_live_financials.py 生成：A股取东财财报摘要、港股取东财年度财务指标（akshare）。\n'
        f'// 覆盖 {covered}/{len(full_universe)} 只（universe.load_full_universe）；抓不到的股票整只不写入，绝不编造。\n'
        f'// 本次新抓 {len(fetched)} 只，与既有数据按 symbol union 合并（只增不减），文件内共 {len(by_symbol)} 只。\n'
    )
    with open(out_path, 'w', encoding='utf-8') as f:
        f.write(header + 'const LIVE_FINANCIALS = ' + json.dumps(payload, ensure_ascii=False, indent=2) + ';\n')

    # T05：JS 落盘后并网写入 market.db（best-effort，失败不影响抓取）
    try:
        import db_write_market
        db_write_market.sync_live_financials()
    except Exception as _e:
        print(f'  [warn] market.db 同步失败（不影响 JS 落盘）: {_e}')

    lost = [s for s in existing if s not in by_symbol]
    print(f'\n[OK] 已写入 {out_path}')
    print(f'universe 覆盖 {covered}/{len(full_universe)} 只；文件内共 {len(by_symbol)} 只；本次新抓 {len(fetched)} 只')
    print(f'[防回归] 相对既有文件丢失 {len(lost)} 只 {lost if lost else ""}')
    if skipped:
        print('本次未抓到：')
        for sym, name, err, kept in skipped:
            print(f'  - {sym} {name}{" [沿用既有数据]" if kept else " [文件内仍缺失]"}: {err}')


if __name__ == '__main__':
    main()
