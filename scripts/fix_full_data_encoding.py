#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""体检并修复 user_data.json 里 state.stockinsight_full_data 的 JSON 编码层数。

背景
----
user_data.json 是浏览器 localStorage 的磁盘镜像。localStorage 的值**永远是字符串**，
所以 `state.stockinsight_full_data` 在磁盘上是「一个 JSON 字符串，其内容是 JSON 对象文本」
才是**正确形态**（本脚本称之为 depth=1 / 单重编码）。前端 `loadFullDataMap()` 对它做
一次 `JSON.parse` 即可拿到 symbol -> 数据 的字典。

真正的故障形态是 depth>=2（双重/多重编码）：字符串解一次之后**还是字符串**。
此时 `loadFullDataMap()` 拿到的是字符串而不是字典，`mergeFullData()` 里 `map[symbol]`
恒为 undefined，所有个股都合并不到完整数据，并且 `saveFullData()` 会把新数据写丢、
再包一层，使故障自我维持。

本脚本做什么
------------
1. 检测当前编码层数（depth），并打印修复前后的类型 / 键数；
2. 仅在 depth != 目标层数时才改写；已经正确时**完全不动文件**（幂等、可反复运行）；
3. 改写走 `.tmp` + `os.replace` 原子替换，并在改写前留一份 `.bak` 备份；
4. 打印数据体检：缺 current_price / pe_ttm / total_market_cap_yi / total_shares_yi
   的条目，以及 watchlist 里没有完整数据的股票。

关于 --format
-------------
默认 `--format string`（depth=1），即与 localStorage 镜像语义一致的规范形态，
浏览器端 `applyAllState()` 可直接写回 localStorage。
`--format object` 会把它写成真正的 JSON 对象（depth=0），便于人工查阅；但要求前端
`applyAllState()` 具备对象分支（本次已加），否则旧代码会把对象 setItem 成
"[object Object]" 而毁数据。**不确定就用默认值。**

用法
----
    python scripts/fix_full_data_encoding.py            # 体检 + 需要时修复
    python scripts/fix_full_data_encoding.py --dry-run  # 只体检，绝不写盘
    python scripts/fix_full_data_encoding.py --format object
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
from typing import Any

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
USER_DATA_FILE = os.path.join(ROOT, "user_data.json")
FULL_DATA_KEY = "stockinsight_full_data"
WATCHLIST_KEY = "stockinsight_watchlist"

# validateStockData()（js/sidebar.js）真正会用到的报价类字段
QUOTE_FIELDS = ("current_price", "pe_ttm", "total_market_cap_yi", "total_shares_yi")
MAX_DECODE_DEPTH = 6


def decode_depth(value: Any) -> tuple[int, Any]:
    """返回 (解码层数, 解开后的值)。

    depth=0 表示本来就是 dict；depth=1 表示单重编码（正确形态）；
    depth>=2 表示双重/多重编码（故障）。解不出 dict 时返回 (-1, 原值)。
    """
    current = value
    depth = 0
    while isinstance(current, str) and depth < MAX_DECODE_DEPTH:
        try:
            current = json.loads(current)
        except (json.JSONDecodeError, TypeError):
            return -1, value
        depth += 1
    if isinstance(current, dict):
        return depth, current
    return -1, value


def load_user_data(path: str) -> dict:
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def save_user_data(path: str, payload: dict) -> None:
    """原子写：先写 .tmp，再 os.replace 覆盖，避免写一半被读到。"""
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False)
    os.replace(tmp, path)


def describe(value: Any) -> str:
    type_name = type(value).__name__
    if isinstance(value, str):
        return f"{type_name}（{len(value):,} 字符）"
    if isinstance(value, dict):
        return f"{type_name}（{len(value)} 个键）"
    return type_name


def audit(full_map: dict, state: dict) -> None:
    """打印数据体检结果，只陈述事实，不臆测、不填补。"""
    print("\n---- 数据体检 ----")
    print(f"full_data 条目数: {len(full_map)}")

    lacking: list[tuple[str, list[str]]] = []
    no_history: list[str] = []
    for symbol, entry in sorted(full_map.items()):
        if not isinstance(entry, dict):
            lacking.append((symbol, ["<条目不是对象>"]))
            continue
        missing = [f for f in QUOTE_FIELDS if not entry.get(f)]
        if missing:
            lacking.append((symbol, missing))
        history = entry.get("price_history") or {}
        closes = history.get("closes") or []
        if len(closes) < 100:
            no_history.append(f"{symbol}({len(closes)}天)")

    print(
        f"缺报价字段(current_price/pe_ttm/total_market_cap_yi/total_shares_yi)的条目: "
        f"{len(lacking)}/{len(full_map)}"
    )
    print(
        "  注：前端 saveFullData() 本就不写这四个字段（它们由 stockinsight_quotes 提供），\n"
        "      因此浏览器写入的条目缺这些字段属于正常设计，不代表数据损坏。"
    )
    for symbol, missing in lacking[:100]:
        print(f"    {symbol:<12} 缺 {', '.join(missing)}")

    print(f"K线不足100根的条目: {len(no_history)}")
    for item in no_history:
        print(f"    {item}")

    raw_watchlist = state.get(WATCHLIST_KEY)
    depth, watchlist = decode_depth(raw_watchlist) if raw_watchlist else (-1, None)
    if isinstance(watchlist, list):
        symbols = [w.get("symbol") for w in watchlist if isinstance(w, dict)]
        absent = [s for s in symbols if s and s not in full_map]
        print(f"watchlist 共 {len(symbols)} 只，其中无 full_data 条目的: "
              f"{', '.join(absent) if absent else '（无）'}")


def main() -> int:
    parser = argparse.ArgumentParser(
        description="体检并修复 user_data.json 中 stockinsight_full_data 的 JSON 编码层数")
    parser.add_argument("--file", default=USER_DATA_FILE, help="user_data.json 路径")
    parser.add_argument("--format", choices=("string", "object"), default="string",
                        help="目标落盘形态：string=单重编码JSON字符串（默认、与localStorage一致）；"
                             "object=真正的JSON对象")
    parser.add_argument("--dry-run", action="store_true", help="只体检，不写盘")
    parser.add_argument("--force", action="store_true", help="即使形态已正确也重写一遍")
    args = parser.parse_args()

    path = args.file
    if not os.path.exists(path):
        print(f"[ERROR] 找不到文件: {path}")
        return 1

    payload = load_user_data(path)
    state = payload.get("state")
    if not isinstance(state, dict):
        print("[ERROR] user_data.json 缺少 state 对象，结构异常，已中止。")
        return 1

    if FULL_DATA_KEY not in state:
        print(f"[ERROR] state 中没有 {FULL_DATA_KEY}，无需处理。")
        return 1

    before = state[FULL_DATA_KEY]
    depth, full_map = decode_depth(before)

    print("==== 修复前 ====")
    print(f"{FULL_DATA_KEY}: {describe(before)}")
    if depth < 0:
        print("[ERROR] 无法解析出字典，数据可能已损坏。为避免二次破坏，脚本不做任何写入。")
        return 1
    print(f"JSON 编码层数 depth = {depth}  ->  解开后: {describe(full_map)}")
    if depth == 0:
        print("判定：磁盘上已是真正的 JSON 对象（object 形态）。")
    elif depth == 1:
        print("判定：单重编码 JSON 字符串 —— 这是与 localStorage 镜像一致的**正确形态**，未发现双重编码。")
    else:
        print(f"判定：**双重/多重编码（depth={depth}）**，即本次要修复的故障形态。")

    audit(full_map, state)

    target_depth = 0 if args.format == "object" else 1
    if depth == target_depth and not args.force:
        print(f"\n==== 结论 ====\n形态已是目标形态（--format {args.format}），"
              f"文件未做任何修改（幂等）。")
        return 0

    if args.dry_run:
        print(f"\n[DRY-RUN] 需要从 depth={depth} 归一到 depth={target_depth}，但 --dry-run 未写盘。")
        return 0

    state[FULL_DATA_KEY] = full_map if target_depth == 0 else json.dumps(full_map, ensure_ascii=False)

    backup = path + ".bak"
    shutil.copy2(path, backup)
    save_user_data(path, payload)

    verify = load_user_data(path)
    new_value = verify["state"][FULL_DATA_KEY]
    new_depth, new_map = decode_depth(new_value)

    print("\n==== 修复后 ====")
    print(f"备份已写入: {backup}")
    print(f"{FULL_DATA_KEY}: {describe(new_value)}")
    print(f"JSON 编码层数 depth = {new_depth}  ->  解开后: {describe(new_map)}")
    print(f"条目数: {len(full_map)} -> {len(new_map)}"
          f"{'  (一致 ✓)' if len(full_map) == len(new_map) else '  (不一致 ✗)'}")
    return 0 if new_depth == target_depth and len(new_map) == len(full_map) else 1


if __name__ == "__main__":
    sys.exit(main())
