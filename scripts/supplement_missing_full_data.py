#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""为自选股补齐 / 回填 stockinsight_full_data。

两类目标
--------
1. **缺条目**（默认行为）：watchlist 里有、但 full_data 里完全没有的 symbol。
2. **条目不完整**（`--refresh-incomplete`）：full_data 里已有条目，但关键字段缺失，
   需要重新调 `data_server.fetch_stock_full_data` 抓取回填。

`--criteria` 决定「不完整」的判定口径：

* ``eval``（默认）——真正会让 js/sidebar.js 的 ``validateStockData()`` 判为「需补充」
  的字段，且这些字段确实由 ``mergeFullData()`` 从 full_data 合并进内存个股：
  ``price_history.closes`` 少于 100 根 / ``dividends`` 为空 / ``dps_ttm`` 不大于 0。
* ``quote``——缺 ``current_price`` / ``pe_ttm`` / ``total_market_cap_yi`` /
  ``total_shares_yi``。**注意**：前端 ``saveFullData()`` 本来就不往 full_data 写这四个
  字段（它们由 ``stockinsight_quotes`` 提供并在 init() 里合并），所以浏览器写入的条目
  普遍「缺」这四个字段属于正常设计。用这个口径会命中大量其实没问题的股票，
  只在明确需要把报价快照也塞进 full_data 时才用。
* ``both``——上面两者的并集。

用法
----
    # 只看会抓哪些，不联网、不写盘
    python scripts/supplement_missing_full_data.py --list
    python scripts/supplement_missing_full_data.py --refresh-incomplete --list

    # 补齐缺失条目（原有行为）
    python scripts/supplement_missing_full_data.py

    # 回填不完整条目（需要联网）
    python scripts/supplement_missing_full_data.py --refresh-incomplete

    # 指定股票
    python scripts/supplement_missing_full_data.py 600519.SH 01810.HK

诚实原则：抓不到就如实标注失败 / 保持为空，**绝不为缺失字段填假值**。
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import time
from typing import Any

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
USER_DATA_FILE = os.path.join(ROOT, "user_data.json")

FULL_DATA_KEY = "stockinsight_full_data"
CUSTOM_KEY = "stockinsight_custom_stocks"
WATCHLIST_KEY = "stockinsight_watchlist"

QUOTE_FIELDS = ("current_price", "pe_ttm", "total_market_cap_yi", "total_shares_yi")
MIN_CLOSES = 100
MAX_DECODE_DEPTH = 6

# 同步回 custom_stocks 的基础字段
SYNC_FIELDS = (
    "current_price", "prev_close", "pe_ttm", "pb", "eps_ttm",
    "total_market_cap_yi", "total_shares_yi", "dps_ttm", "dividend_yield",
)

sys.path.insert(0, ROOT)


def parse_symbol(sym: str) -> tuple[str, str]:
    """'600519.SH' -> ('600519', 'sh')"""
    if "." not in sym:
        raise ValueError(f"缺少市场后缀: {sym}")
    code, market = sym.split(".", 1)
    market = market.lower()
    if market not in ("sh", "sz", "hk"):
        raise ValueError(f"未知市场: {sym}")
    return code, market


def decode_json_value(value: Any, default: Any) -> Any:
    """容忍 str / 已解析对象 / 历史双重编码，一路解到真正的结构为止。

    与前端 js/data.js 的 _coerceFullDataDict() 保持同样的防御姿态。
    """
    if value is None:
        return default
    current = value
    depth = 0
    while isinstance(current, str) and depth < MAX_DECODE_DEPTH:
        try:
            current = json.loads(current)
        except (json.JSONDecodeError, TypeError):
            return default
        depth += 1
    if isinstance(current, type(default)):
        return current
    return default


def load_user_data() -> dict:
    with open(USER_DATA_FILE, "r", encoding="utf-8") as f:
        return json.load(f)


def save_user_data(payload: dict) -> None:
    """原子写 + 事前备份，避免中途失败留下半截文件。"""
    if os.path.exists(USER_DATA_FILE):
        shutil.copy2(USER_DATA_FILE, USER_DATA_FILE + ".bak")
    tmp = USER_DATA_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False)
    os.replace(tmp, USER_DATA_FILE)


def entry_gaps(entry: Any, criteria: str) -> list[str]:
    """返回该 full_data 条目按指定口径缺失的字段列表；空列表表示完整。"""
    if not isinstance(entry, dict):
        return ["<条目不是对象>"]

    gaps: list[str] = []
    if criteria in ("eval", "both"):
        history = entry.get("price_history") or {}
        closes = history.get("closes") or []
        if len(closes) < MIN_CLOSES:
            gaps.append(f"price_history({len(closes)}根<{MIN_CLOSES})")
        if not (entry.get("dividends") or []):
            gaps.append("dividends(空)")
        if not (entry.get("dps_ttm") or 0) > 0:
            gaps.append("dps_ttm(<=0)")
    if criteria in ("quote", "both"):
        gaps.extend(f for f in QUOTE_FIELDS if not entry.get(f))
    return gaps


def pick_targets(args, full_map: dict, watch_syms: list[str]) -> list[tuple[str, str]]:
    """返回 [(symbol, 原因)]。"""
    if args.symbols:
        return [(s, "命令行指定") for s in args.symbols]

    targets: list[tuple[str, str]] = []
    seen: set[str] = set()

    for sym in watch_syms:
        if sym not in full_map:
            targets.append((sym, "full_data 无此条目"))
            seen.add(sym)

    if args.refresh_incomplete:
        for sym in watch_syms:
            if sym in seen or sym not in full_map:
                continue
            gaps = entry_gaps(full_map[sym], args.criteria)
            if gaps:
                targets.append((sym, "缺 " + ", ".join(gaps)))
                seen.add(sym)

    if args.limit and args.limit > 0:
        targets = targets[: args.limit]
    return targets


def main() -> int:
    parser = argparse.ArgumentParser(
        description="补齐 / 回填 user_data.json 里的 stockinsight_full_data")
    parser.add_argument("symbols", nargs="*", help="显式指定要抓的 symbol，如 600519.SH")
    parser.add_argument("--refresh-incomplete", action="store_true",
                        help="除了缺条目，也重抓「条目已存在但字段不完整」的股票")
    parser.add_argument("--criteria", choices=("eval", "quote", "both"), default="eval",
                        help="不完整的判定口径，详见脚本文档字符串（默认 eval）")
    parser.add_argument("--list", dest="list_only", action="store_true",
                        help="只列出目标，不联网、不写盘")
    parser.add_argument("--dry-run", action="store_true", help="联网抓取但不写盘")
    parser.add_argument("--limit", type=int, default=0, help="最多处理几只（0=不限）")
    parser.add_argument("--sleep", type=float, default=0.8, help="每只之间的间隔秒数")
    args = parser.parse_args()

    payload = load_user_data()
    state = payload.get("state")
    if not isinstance(state, dict):
        print("[ERROR] user_data.json 缺少 state 对象，已中止。")
        return 1

    # 记住原始形态：写回时保持一致（磁盘上通常是「单重编码 JSON 字符串」）
    full_raw = state.get(FULL_DATA_KEY)
    custom_raw = state.get(CUSTOM_KEY)
    full_was_str = isinstance(full_raw, str)
    custom_was_str = isinstance(custom_raw, str)

    full_map: dict = decode_json_value(full_raw, {})
    custom_map: dict = decode_json_value(custom_raw, {})
    watchlist: list = decode_json_value(state.get(WATCHLIST_KEY), [])
    watch_syms = [w.get("symbol") for w in watchlist
                  if isinstance(w, dict) and w.get("symbol")]

    print(f"watchlist {len(watch_syms)} 只 | full_data {len(full_map)} 条 | "
          f"custom_stocks {len(custom_map)} 条")

    targets = pick_targets(args, full_map, watch_syms)
    if not targets:
        print("没有需要处理的股票。")
        return 0

    print(f"\n待处理 {len(targets)} 只：")
    for sym, reason in targets:
        print(f"  {sym:<12} {reason}")

    if args.list_only:
        print("\n[--list] 仅列出，未联网、未写盘。")
        return 0

    # 只有真的要抓时才导入 data_server（导入过程较重且可能触网）
    from data_server import fetch_stock_full_data

    ok: list[str] = []
    fail: list[tuple[str, str]] = []
    still_incomplete: list[tuple[str, list[str]]] = []

    for idx, (sym, reason) in enumerate(targets, 1):
        try:
            code, market = parse_symbol(sym)
        except ValueError as e:
            print(f"[skip] {sym} 格式异常: {e}")
            fail.append((sym, str(e)))
            continue

        print(f"\n[{idx}/{len(targets)}] FETCH {sym} ({market}{code}) — {reason}")
        try:
            result = fetch_stock_full_data(code, market)
            if not result or not result.get("price_history"):
                raise RuntimeError("返回结果缺少 price_history")

            # 保留旧条目里本次抓取没覆盖到的用户数据（笔记式字段），不要抓一次丢一次
            merged = dict(full_map.get(sym) or {})
            merged.update(result)
            for keep in ("news", "opinion"):
                old = (full_map.get(sym) or {}).get(keep)
                if old and not result.get(keep):
                    merged[keep] = old
            # 供 mergeFullData() 把 has_full_data 置 true（旧版脚本漏了这个标记，
            # 导致脚本补的股票在 UI 上仍显示成「无完整数据」）
            merged["has_full_data"] = True
            merged["lastFullDataFetched"] = int(time.time() * 1000)
            full_map[sym] = merged

            if sym in custom_map and isinstance(custom_map[sym], dict):
                d = custom_map[sym]
                for k in SYNC_FIELDS:
                    if result.get(k) is not None:
                        d[k] = result[k]
                d["has_full_data"] = True
                d["price_history"] = result.get("price_history")
                d["dividends"] = result.get("dividends")
                d["annual_dividends"] = result.get("annual_dividends")

            gaps = entry_gaps(merged, args.criteria)
            if gaps:
                still_incomplete.append((sym, gaps))

            ok.append(sym)
            closes = len((result.get("price_history") or {}).get("closes") or [])
            print(f"[OK] {sym}: {closes} 天K线, "
                  f"{len(result.get('dividends') or [])} 条分红, "
                  f"pe={result.get('pe_ttm')}, price={result.get('current_price')}")
        except Exception as e:  # noqa: BLE001 - 单只失败不能中断整批
            print(f"[FAIL] {sym}: {e}")
            fail.append((sym, str(e)))
        time.sleep(args.sleep)

    if args.dry_run:
        print("\n[--dry-run] 未写盘。")
    else:
        # 保持与读入时相同的编码形态，避免改变磁盘契约
        state[FULL_DATA_KEY] = (json.dumps(full_map, ensure_ascii=False)
                                if full_was_str else full_map)
        state[CUSTOM_KEY] = (json.dumps(custom_map, ensure_ascii=False)
                             if custom_was_str else custom_map)
        save_user_data(payload)
        print(f"\n已写回 {USER_DATA_FILE}（备份 .bak）")

    print(f"\n完成：成功 {len(ok)} 只，失败 {len(fail)} 只")
    if ok:
        print("成功:", ", ".join(ok))
    if fail:
        print("失败:", ", ".join(f"{s}({e})" for s, e in fail))
    if still_incomplete:
        print("\n抓取后仍不完整（如实标注，未填充任何假值）：")
        for sym, gaps in still_incomplete:
            print(f"  {sym:<12} 仍缺 {', '.join(gaps)}")
        print("  说明：长期不分红 / 亏损的公司本就没有分红记录或正的 PE，"
              "这属于事实缺失，不应人为补值。")
    print(f"{FULL_DATA_KEY}: {len(full_map)} 只")
    return 0 if not fail else 1


if __name__ == "__main__":
    sys.exit(main())
