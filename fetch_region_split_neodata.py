#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""分地区收入（国内 vs 海外占比）实时抓取脚本。
复用 data_server.fetch_region_split_neodata 的 NeoData API 查询 + 解析逻辑，
对 region_split 覆盖缺口（无 entry / not_found / hk_skipped）的股票补抓，
并经由 data_server._merge_region_split_real 同时落库 MySQL + 写回 js/region_split_real.js。

用法：
  python fetch_region_split_neodata.py            # 自动补抓全部缺口股（无entry+not_found+hk_skipped）
  python fetch_region_split_neodata.py 000725.SZ  # 仅补抓指定股票（逗号分隔可多只）

防降级：已有 hk_skipped / not_found / no_overseas 标记的股票，仅当本次抓到更优
（ok / no_overseas）时才落库，绝不把已有诚实标记降级为 not_found。
规约：绝不编造数据；NeoData 仍查不到的诚实保留 not_found（前端标 GAP）。
"""
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import db_mysql
import universe


def get_gap_symbols():
    """取所有需补抓的股票：MySQL 中无 entry / not_found / hk_skipped（最新年）。
    排除已 ok / no_overseas（已有真实诚实数据，不重抓）。"""
    rows = db_mysql.query("market", "SELECT symbol, year, status FROM region_split ORDER BY symbol, year DESC")
    latest = {}
    for r in rows:
        latest.setdefault(r["symbol"], r)  # DESC → 首条即最新年
    have = set(latest.keys())
    uni = universe.load_full_universe()
    missing = [u["symbol"] for u in uni if u["symbol"] not in have]
    gaps = [s for s, v in latest.items() if v["status"] in ("not_found", "hk_skipped")]
    gaps += missing
    seen = set()
    out = []
    for s in gaps:
        if s not in seen:
            seen.add(s)
            out.append(s)
    return out


def _best_status(years):
    rank = {"ok": 3, "no_overseas": 2, "not_found": 1, None: 0}
    best = None
    best_r = 0
    for yv in (years or {}).values():
        r = rank.get(yv.get("status"), 0)
        if r > best_r:
            best_r = r
            best = yv.get("status")
    return best


def main():
    # data_server 在模块级别读取 sys.argv 作为端口，导入前须重置，避免参数污染
    orig_args = sys.argv[1:]  # 先保存用户传入的参数
    sys.argv = ["data_server.py"]
    from data_server import fetch_region_split_neodata, _merge_region_split_real, _read_neodata_token

    # --all = 全量重抓（67 只 universe，补中报锚点）；否则仅补缺口
    full = "--all" in orig_args
    arg_targets = [a.strip() for a in ",".join(orig_args).split(",") if a.strip() and a != "--all"]

    if arg_targets:
        targets = arg_targets
    elif full:
        uni = universe.load_full_universe()
        targets = [u["symbol"] for u in uni]
    else:
        targets = get_gap_symbols()

    token = _read_neodata_token()
    if not token:
        print("[ERROR] NeoData 令牌缺失/过期，请在 WorkBuddy 对话中执行一次 NeoData 查询以刷新令牌")
        sys.exit(2)

    uni = universe.load_full_universe()
    name_map = {u["symbol"]: u.get("name", "") for u in uni}
    name_map.update({u["symbol"].split(".")[0]: u.get("name", "") for u in uni})

    print("待抓: %d 只%s" % (len(targets), "（全量）" if full else "（缺口）"))
    merged = 0
    gap = 0
    for sym in targets:
        name = name_map.get(sym, "") or name_map.get(sym.split(".")[0], "")
        # 全量/指定模式直接 merge=True（upsert 按 yr_key，不降级旧年）；缺口模式走防降级预览
        if full or arg_targets:
            res = fetch_region_split_neodata(sym, name, merge=True)
        else:
            res = fetch_region_split_neodata(sym, name, merge=False)
            yrs = res.get("years", {})
            if not yrs:
                print("  [GAP]  %s %s -> %s" % (sym, name, res.get("error", "未取到")))
                gap += 1
                continue
            _merge_region_split_real(sym, yrs)
            # 清理该股残留 stale 旧行（本次未抓到年份的 not_found/hk_skipped 占位）
            fetched_years = list(yrs.keys())
            if fetched_years:
                ph = ",".join("%s" for _ in fetched_years)
                try:
                    db_mysql.execute(
                        "market",
                        "DELETE FROM region_split WHERE symbol=%%s AND year NOT IN (%s) AND status IN ('not_found','hk_skipped')" % ph,
                        [sym] + fetched_years)
                except Exception as _ce:
                    print("  [WARN] %s 清理旧行失败: %s" % (sym, _ce))
        if res.get("ok"):
            yrs = res.get("years", {})
            parts = []
            for y, yv in sorted(yrs.items()):
                if yv.get("status") == "ok":
                    parts.append("%s:%s%%" % (y, yv.get("overseas_pct")))
                elif yv.get("status") == "no_overseas":
                    parts.append("%s:no_overseas" % y)
            print("  [OK]   %s %s -> %s" % (sym, name, ", ".join(parts) or "仅not_found年"))
            merged += 1
        else:
            print("  [GAP]  %s %s -> %s" % (sym, name, res.get("error", "未取到")))
            gap += 1
        time.sleep(1.5)  # 限速避免 NeoData 限频（访问过于频繁）

    print()
    print("完成: 落库 %d / 仍缺失 %d" % (merged, gap))
    print("下一步: python scripts/gen_js_from_mysql.py region  (保证 MySQL→JS 两端一致)")


if __name__ == "__main__":
    main()
