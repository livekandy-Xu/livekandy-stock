#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""补齐 business_segments.js 中缺失的分部业务数据（按 universe 逐只体检）。

背景：fetch_business_segments.py 的 STOCKS 是硬编码的 4 只，后续新增的自选股（如
600585 海螺水泥 / 600036 招商银行）从未被抓取，导致「业务板块构成」卡恒为空态。
本脚本以 universe.load_full_universe() 为准，只补 BUSINESS_SEGMENTS 里**尚不存在**的
A 股条目（港股东财无此接口），已有条目一律不动，避免覆盖他人手工补全的口径。

数据来源：东财 F10 经营分析 PageAjax（与 fetch_business_segments.py 同源同口径）。
运行：py-backend/.venv/Scripts/python.exe fetch_missing_segments.py
"""
import os
import re
import sys
import json
import gzip
import urllib.request

# 去代理：本机 HTTP_PROXY/HTTPS_PROXY=127.0.0.1:7897 会让出站请求全部失败
os.environ.pop("HTTP_PROXY", None)
os.environ.pop("HTTPS_PROXY", None)

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

from universe import load_full_universe  # noqa: E402

HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    'Referer': 'https://emweb.securities.eastmoney.com/PC_HSF10/BusinessAnalysis/Index',
    'Accept-Encoding': 'gzip',
}

SEG_FILE = os.path.join(HERE, 'business_segments.js')
# MAINOP_TYPE：1=按行业，2=按产品，3=按地区（地区不入库，与既有口径一致）
TYPE_INDUSTRY, TYPE_PRODUCT = '1', '2'


def em_code(symbol):
    """'600585.SH' -> 'SH600585'。"""
    code, _, suffix = symbol.partition('.')
    return suffix.upper() + code


def fetch_raw(code):
    url = f'https://emweb.securities.eastmoney.com/PC_HSF10/BusinessAnalysis/PageAjax?code={code}'
    req = urllib.request.Request(url, headers=HEADERS)
    resp = urllib.request.urlopen(req, timeout=60)
    raw = resp.read()
    if resp.headers.get('Content-Encoding') == 'gzip':
        raw = gzip.decompress(raw)
    return json.loads(raw.decode('utf-8'))


def build_rows(items):
    """东财条目 -> 既有 business_segments.js 的行结构（income/cost/profit/ratio/profit_margin）。"""
    rows = []
    for it in items:
        name = (it.get('ITEM_NAME') or '').strip()
        if not name or name.startswith('其中:'):
            continue
        income = it.get('MAIN_BUSINESS_INCOME')
        cost = it.get('MAIN_BUSINESS_COST')
        ratio = it.get('MBI_RATIO')
        if income is None:
            continue
        income = float(income)
        cost = float(cost) if cost is not None else None
        profit = round(income - cost, 2) if cost is not None else None
        rows.append({
            'name': name,
            'income': round(income, 2),
            'cost': round(cost, 2) if cost is not None else None,
            'profit': profit,
            'ratio': round(float(ratio), 4) if ratio is not None else None,
            'profit_margin': round(profit / income, 4) if (profit is not None and income > 0) else None,
        })
    rows.sort(key=lambda r: r['income'], reverse=True)
    return rows


def fetch_segments(symbol):
    j = fetch_raw(em_code(symbol))
    zy = j.get('zygcfx') or []
    if not zy:
        return None
    latest = sorted({i['REPORT_DATE'][:10] for i in zy}, reverse=True)[0]
    cur = [i for i in zy if i['REPORT_DATE'][:10] == latest]
    by_product = build_rows([i for i in cur if i.get('MAINOP_TYPE') == TYPE_PRODUCT])
    by_industry = build_rows([i for i in cur if i.get('MAINOP_TYPE') == TYPE_INDUSTRY])
    if not by_product and not by_industry:
        return None
    # by_product 为空时用行业口径顶上（hxProbeSegments 以 by_product 判定有无数据）
    if not by_product:
        by_product = by_industry
    return {'report_date': latest, 'by_product': by_product, 'by_industry': by_industry}


def existing_symbols(text):
    return set(re.findall(r'"(\d{5,6}\.(?:SH|SZ|HK))"\s*:\s*\{', text))


def render_entry(symbol, seg, indent='  '):
    """按既有文件风格渲染一个条目（每行一个分部，紧凑单行 JSON）。"""
    def row(r):
        parts = ['"name": ' + json.dumps(r['name'], ensure_ascii=False)]
        for k in ('income', 'cost', 'profit', 'ratio', 'profit_margin'):
            v = r[k]
            parts.append(f'"{k}": ' + ('null' if v is None else json.dumps(v)))
        return indent * 3 + '{ ' + ', '.join(parts) + ' }'

    def block(key, rows):
        if not rows:
            return indent * 2 + f'"{key}": []'
        return indent * 2 + f'"{key}": [\n' + ',\n'.join(row(r) for r in rows) + '\n' + indent * 2 + ']'

    return (indent + json.dumps(symbol) + ': {\n' +
            indent * 2 + '"report_date": ' + json.dumps(seg['report_date']) + ',\n' +
            block('by_product', seg['by_product']) + ',\n' +
            block('by_industry', seg['by_industry']) + '\n' +
            indent + '}')


def main():
    with open(SEG_FILE, 'r', encoding='utf-8') as f:
        text = f.read()
    have = existing_symbols(text)
    universe = load_full_universe()
    todo = [u for u in universe if u['market'] != 'hk' and u['symbol'] not in have]

    print(f'[universe] {len(universe)} 只；已有分部 {len(have)} 只；待补 {len(todo)} 只')
    if not todo:
        print('无需补充。')
        return

    entries = []
    for u in todo:
        try:
            seg = fetch_segments(u['symbol'])
        except Exception as exc:
            print(f'  [SKIP] {u["symbol"]} {u["name"]} -> {exc}')
            continue
        if not seg:
            print(f'  [SKIP] {u["symbol"]} {u["name"]} -> 东财无主营构成数据')
            continue
        entries.append(render_entry(u['symbol'], seg))
        print(f'  [OK] {u["symbol"]} {u["name"]} {seg["report_date"]} '
              f'产品{len(seg["by_product"])}项/行业{len(seg["by_industry"])}项')

    if not entries:
        print('未取到任何新数据，文件保持不变。')
        return

    # 在最后一个 '};' 前插入新条目，保留既有内容原样
    tail = text.rstrip()
    if not tail.endswith('};'):
        raise SystemExit('business_segments.js 结尾格式异常，已中止（未写入）')
    body = tail[:-2].rstrip()
    if body.endswith(','):
        body = body[:-1]
    new_text = body + ',\n' + ',\n'.join(entries) + '\n};\n'
    with open(SEG_FILE, 'w', encoding='utf-8') as f:
        f.write(new_text)

    # T05：JS 落盘后并网写入 market.db（best-effort，失败不影响抓取）
    try:
        import db_write_market
        db_write_market.sync_business_segments()
    except Exception as _e:
        print(f'  [warn] market.db 同步失败（不影响 JS 落盘）: {_e}')

    print(f'\n[OK] 已追加 {len(entries)} 只到 {SEG_FILE}')


if __name__ == '__main__':
    main()
