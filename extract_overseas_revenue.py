# -*- coding: utf-8 -*-
"""
extract_overseas_revenue.py —— 年报「分地区」海外营收占比 全量抽取（编排器）

机制：
- 本脚本只做 DB 查询 + 子进程编排，自身不加载 pypdf。
- 每只 PDF 交给 _extract_one.py 子进程抽取，带超时隔离：
  单个 PDF 触发 pypdf C 层崩溃 / 死循环 / OOM 时只杀该子进程，整轮继续。
- 结果写入 js/region_split_real.js（window.REGION_SPLIT_REAL）。

数据性质（重要）：
- 取自公司年报官方披露「分地区」表，是真实的海外营收占比，非估算。
- 每条结果带 page（原文页码）与 source_url，供前端标注「年报 p.X（营业收入构成·分地区）」。
- 取不到（港股 CID 乱码 / 无分地区披露 / 扫描件 / 抽取超时）一律 status!='ok'，
  由前端诚实标注，绝不编造。
- 与 region_split_demo.js（硬编码示意拆分）严格区分：本文件是真实披露值，仅作替换数据源。

用法：python extract_overseas_revenue.py
"""
import sqlite3, os, sys, json, subprocess

DB = 'data/archive.db'
OUT = 'js/region_split_real.js'
WORKER = '_extract_one.py'
TIMEOUT = 90  # 单 PDF 抽取超时（秒）

PY = sys.executable


def query_rows():
    con = sqlite3.connect(DB)
    cur = con.cursor()
    cur.execute("""
        SELECT d.doc_id, d.symbol, d.pdf_path, d.source_url, f.ann_date, f.period, f.market, d.text_status
        FROM documents d JOIN filings f ON d.doc_id = f.doc_id
        WHERE f.filing_type = 'annual'
          AND d.pdf_path IS NOT NULL AND d.pdf_status = 'ok'
          AND d.text_status NOT IN ('garbled','empty')
    """)
    return cur.fetchall(), con


def dedup(rows):
    best = {}
    for doc_id, sym, path, url, ann_date, period, market, tstatus in rows:
        year = (period or ann_date or '')[:4]
        if not year:
            continue
        key = (sym, year)
        cur = best.get(key)
        if cur is None:
            best[key] = (doc_id, sym, path, url, ann_date, year, market, tstatus)
        else:
            # 优先 cninfo 源（中文披露更可靠）
            if (cur[3] or '').find('cninfo') >= 0 and (url or '').find('cninfo') < 0:
                continue
            best[key] = (doc_id, sym, path, url, ann_date, year, market, tstatus)
    return best


def run_worker(path, sym, year, url, ann_date):
    try:
        proc = subprocess.run(
            [PY, WORKER, path, sym, year, url or '', ann_date or ''],
            capture_output=True, text=True, timeout=TIMEOUT,
        )
    except subprocess.TimeoutExpired:
        return {'status': 'timeout'}
    except Exception as e:
        return {'status': 'spawn_error', 'error': f'{e!r}'}
    if proc.returncode != 0:
        return {'status': 'worker_error', 'rc': proc.returncode,
                'stderr': (proc.stderr or '')[:300]}
    try:
        return json.loads(proc.stdout.strip().splitlines()[-1])
    except Exception:
        return {'status': 'parse_error', 'raw': (proc.stdout or '')[:300]}


def main():
    rows, con = query_rows()
    best = dedup(rows)
    con.close()

    results = {}
    counters = {'ok': 0, 'not_found': 0, 'hk_skipped': 0, 'pdf_missing': 0,
                'timeout': 0, 'error': 0, 'other': 0}

    for key, (doc_id, sym, path, url, ann_date, year, market, tstatus) in best.items():
        if market == 'hk':
            results.setdefault(sym, {}).setdefault('years', {})[year] = {
                'status': 'hk_skipped', 'market': 'hk'}
            counters['hk_skipped'] += 1
            continue
        if not os.path.exists(path):
            results.setdefault(sym, {}).setdefault('years', {})[year] = {'status': 'pdf_missing'}
            counters['pdf_missing'] += 1
            continue
        rec = run_worker(path, sym, year, url, ann_date)
        st = rec.get('status', 'other')
        if st == 'ok':
            # worker 已带完整字段，直接落入
            rec_out = {k: v for k, v in rec.items() if k not in ('symbol', 'year', 'path')}
            results.setdefault(sym, {}).setdefault('years', {})[year] = rec_out
            counters['ok'] += 1
        elif st == 'not_found':
            results.setdefault(sym, {}).setdefault('years', {})[year] = {
                'status': 'not_found', 'total_rev': rec.get('total_rev'),
                'ann_date': rec.get('ann_date')}
            counters['not_found'] += 1
        else:
            results.setdefault(sym, {}).setdefault('years', {})[year] = {
                'status': st, 'detail': {k: v for k, v in rec.items()
                                          if k not in ('symbol', 'year', 'path')}}
            counters[st if st in counters else 'other'] = counters.get(st, 0) + 1

    # 汇总
    total_years = sum(len(d.get('years', {})) for d in results.values())
    print(f"年报 PDF 去重后 (symbol,year) 数: {total_years}")
    print(f"覆盖股票数: {len(results)}")
    print("计数:", json.dumps(counters, ensure_ascii=False))

    print("--- 抽样校验（含用户抽查的两只）---")
    for s in ('000333.SZ', '002594.SZ'):
        ys = results.get(s, {}).get('years', {})
        if ys:
            latest = max(ys.items(), key=lambda kv: kv[0])
            v = latest[1]
            print(f"  {s} {latest[0]}: 海外{v.get('overseas_pct')}% p{v.get('page')} "
                  f"rev={v.get('overseas_rev')} total={v.get('total_rev')} status={v.get('status')}")
        else:
            print(f"  {s}: 无数据")

    gaps = [(s, y, v.get('status')) for s, d in results.items()
            for y, v in d.get('years', {}).items() if v.get('status') != 'ok']
    print(f"缺口(非ok)数年数: {len(gaps)}；示例: {gaps[:8]}")

    # 写 js
    os.makedirs('js', exist_ok=True)
    with open(OUT, 'w', encoding='utf-8') as f:
        f.write("// 海外/境外营收占比 —— 取自年报「营业收入构成 · 分地区」官方披露（含原文页码）\n")
        f.write("// 生成器：extract_overseas_revenue.py（遍历 archive.db 最新/历史年报 PDF，逐 PDF 子进程抽取分地区海外行占营业收入比重）\n")
        f.write("// 数据性质：公司年报真实披露值，非估算。status!='ok' 为取不到（港股/无分地区/扫描件/超时），前端诚实标注，绝不编造。\n")
        f.write("// 与 region_split_demo.js（硬编码示意拆分）严格区分：本文件为真实披露数据源。\n")
        f.write("window.REGION_SPLIT_REAL = ")
        json.dump(results, f, ensure_ascii=False, indent=1)
        f.write(";\n")
    print(f"已写入 {OUT}")


if __name__ == '__main__':
    main()
