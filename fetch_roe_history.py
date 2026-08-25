#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""年度 ROE（净资产收益率）历史抓取脚本（fetch_roe_history.py）

背景
----
现有数据层里 ``annual_financials[year]`` 只有 {revenue, profit}，``sixgate.roe`` 是单值快照，
没有任何脚本抓取 ROE 的历史序列。本脚本补齐这一块，为「5 年 PE 走势 + 平均 PE」图
叠加「真实 ROE 走势」提供数据。

数据源
------
akshare ``ak.stock_financial_analysis_indicator(symbol='600036', start_year='2019')``
（东方财富财务分析指标，A 股）。返回按报告期（季度）排列的宽表，列中含：
  - ``净资产收益率(%)``      —— 摊薄/期末口径（本脚本的主字段 roe）
  - ``加权净资产收益率(%)``  —— 加权口径（附带存为 roeWeighted，供前端 tooltip 参考）
本脚本只取报告期为 ``YYYY-12-31`` 的行，即**年报口径的年度 ROE**。

⚠️ 数据源风险与「绝不伪造」原则
------------------------------
若接口对某只股票返回空/None/异常（参考此前现金流量表 xjllb 返回 null 的情况），
本脚本**不会**用任何推算值、行业均值或历史外推去填补：
  - 该 symbol 在 bySymbol 中写入空数组 ``[]``；
  - 失败原因记入 ``meta.errors``；
  - 前端 ``renderTechPE5y`` 检测到空数组即降级为「ROE 走势：暂无数据（数据源未提供）」。
港股（.HK）不在该接口覆盖范围内，直接跳过（不写入 bySymbol）。

输出
----
``js/roe_history.js``（原子写；合并模式：本次未抓取的 symbol 保留旧值；
本次抓取失败但旧值有数据时也保留旧值，避免把好数据覆盖成空）::

    const ROE_HISTORY = {
      "meta": {...},
      "bySymbol": {
        "600036.SH": [ {"year": 2021, "roe": 13.96, "roeWeighted": 16.96}, ... ]
      }
    };

数组按年份**升序**；``roe`` 为百分数数值（如 13.7 表示 13.7%）。

用法
----
  python fetch_roe_history.py                      # 抓取样本股（SAMPLE_SYMBOLS）
  python fetch_roe_history.py --all                # 抓取 real_data.js + extra_stocks.js 全部 A 股
  python fetch_roe_history.py --symbols 600036.SH,300274.SZ
  python fetch_roe_history.py --start-year 2018 --max-years 8

必须用已安装 akshare 的解释器运行（本项目为系统 Python 3.12）::

  C:\\Users\\honor\\AppData\\Local\\Programs\\Python\\Python312\\python.exe fetch_roe_history.py --all
"""

import argparse
import json
import os
import re
import sys
import time
from datetime import datetime

# 去代理：本机 HTTP_PROXY/HTTPS_PROXY=127.0.0.1:7897 会让出站请求全部失败
os.environ.pop("HTTP_PROXY", None)
os.environ.pop("HTTPS_PROXY", None)

if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_PATH = os.path.join(HERE, "js", "roe_history.js")

# 至少要覆盖的样本股（团队约定）
SAMPLE_SYMBOLS = [
    "300274.SZ",  # 阳光电源
    "600585.SH",  # 海螺水泥
    "002594.SZ",  # 比亚迪
    "600036.SH",  # 招商银行
    "600887.SH",  # 伊利股份
]

DEFAULT_START_YEAR = 2019
DEFAULT_MAX_YEARS = 8
RETRY = 3
RETRY_SLEEP = 1.5
POLITE_SLEEP = 0.6  # 相邻请求间隔，避免被限频

SOURCE_LABEL = "akshare · stock_financial_analysis_indicator（东方财富·财务分析指标）"
FIELD_LABEL = "净资产收益率(%)（年报口径，附加权口径 roeWeighted）"


# --------------------------------------------------------------------------- #
# 工具
# --------------------------------------------------------------------------- #
def to_float(val):
    """把接口返回的各种形态（str / numpy / None / '--'）安全转成 float；不可解析返回 None。"""
    if val is None:
        return None
    if isinstance(val, bool):
        return None
    if isinstance(val, (int, float)):
        f = float(val)
        return None if f != f else f  # 过滤 NaN
    s = str(val).strip().replace(",", "").replace("%", "")
    if not s or s in ("-", "--", "None", "null", "nan", "NaN", "False"):
        return None
    try:
        f = float(s)
    except Exception:
        return None
    return None if f != f else f


def log(msg):
    print(msg, flush=True)


# --------------------------------------------------------------------------- #
# symbol 处理
# --------------------------------------------------------------------------- #
def split_symbol(symbol):
    """'600036.SH' → ('600036', 'SH')；非法/非 A 股返回 (None, None)。"""
    if not symbol or "." not in symbol:
        return (None, None)
    code, _, suffix = symbol.partition(".")
    suffix = suffix.upper()
    if suffix not in ("SH", "SZ", "BJ"):
        return (None, None)
    if not re.fullmatch(r"\d{6}", code):
        return (None, None)
    return (code, suffix)


def prefixed_code(symbol):
    """'600036.SH' → 'SH600036'（部分 akshare 接口版本需要交易所前缀形态）。"""
    code, suffix = split_symbol(symbol)
    if not code:
        return None
    return suffix + code


def load_watchlist_symbols():
    """从 real_data.js / extra_stocks.js 解析全部 symbol（含港股，调用方自行过滤）。"""
    found = []
    for fname in ("real_data.js", "extra_stocks.js"):
        fpath = os.path.join(HERE, fname)
        if not os.path.exists(fpath):
            continue
        try:
            with open(fpath, "r", encoding="utf-8", errors="replace") as f:
                text = f.read()
        except Exception as exc:
            log("  ! 读取 %s 失败：%s" % (fname, exc))
            continue
        found.extend(re.findall(r'"symbol"\s*:\s*"([0-9A-Za-z.]+)"', text))
    # 补充自选股 / 自定义股（同花顺导入等），确保覆盖全量股票（不再只刷部分）
    try:
        from universe import load_watchlist_from_user_data
        for w in load_watchlist_from_user_data():
            found.append(w["symbol"])
    except Exception as _e:
        log("  ! 补充自选股失败：%s" % _e)
    # 去重保序
    seen = set()
    out = []
    for sym in found:
        if sym not in seen:
            seen.add(sym)
            out.append(sym)
    return out


def load_names():
    """symbol → 名称 映射（尽力而为，解析失败返回空 dict）。"""
    names = {}
    for fname in ("real_data.js", "extra_stocks.js"):
        fpath = os.path.join(HERE, fname)
        if not os.path.exists(fpath):
            continue
        try:
            with open(fpath, "r", encoding="utf-8", errors="replace") as f:
                text = f.read()
        except Exception:
            continue
        for sym, name in re.findall(
            r'"symbol"\s*:\s*"([0-9A-Za-z.]+)"\s*,\s*"name"\s*:\s*"([^"]*)"', text
        ):
            names.setdefault(sym, name)
    # 补充自选股 / 自定义股名称
    try:
        from universe import load_watchlist_from_user_data
        for w in load_watchlist_from_user_data():
            names.setdefault(w["symbol"], w["name"])
    except Exception as _e:
        log("  ! 补充自选股名称失败：%s" % _e)
    return names


# --------------------------------------------------------------------------- #
# akshare 抓取
# --------------------------------------------------------------------------- #
def pick_columns(columns):
    """在宽表列里定位 (日期列, 净资产收益率列, 加权净资产收益率列)；缺失项为 None。"""
    cols = [str(c) for c in columns]
    date_col = None
    for c in cols:
        if c in ("日期", "报告期", "date"):
            date_col = c
            break
    if date_col is None and cols:
        date_col = cols[0]  # 东财宽表首列即报告期

    roe_col = None
    weighted_col = None
    for c in cols:
        if "净资产收益率" not in c:
            continue
        if "加权" in c:
            if weighted_col is None:
                weighted_col = c
        elif "扣除" in c or "扣非" in c:
            continue  # 扣非口径不作为主字段
        elif roe_col is None:
            roe_col = c
    # 主字段缺失时退化用加权口径（仍是真实数据，只是口径不同，meta 会标注）
    return (date_col, roe_col, weighted_col)


def fetch_one(ak, symbol, start_year, max_years):
    """抓取单只股票的年度 ROE 历史。

    返回 (points, note)：
      points —— [{'year': int, 'roe': float, 'roeWeighted': float|None}]，按年份升序；
                无数据时为 []。
      note   —— 失败/降级说明字符串；完全正常时为 None。
    """
    code, suffix = split_symbol(symbol)
    if not code:
        return ([], "非 A 股或 symbol 非法（该接口仅覆盖 A 股）")

    df = None
    last_err = None
    # 主形态：纯 6 位代码；备用形态：交易所前缀（不同 akshare 版本签名差异）
    for variant in (code, prefixed_code(symbol)):
        if variant is None:
            continue
        for attempt in range(1, RETRY + 1):
            try:
                df = ak.stock_financial_analysis_indicator(
                    symbol=variant, start_year=str(start_year)
                )
                last_err = None
                break
            except Exception as exc:  # noqa: BLE001 - 接口异常形态多，统一兜底
                last_err = "%s: %s" % (type(exc).__name__, exc)
                if attempt < RETRY:
                    time.sleep(RETRY_SLEEP * attempt)
        if df is not None and last_err is None:
            break

    if df is None or last_err is not None:
        return ([], "接口异常：%s" % (last_err or "未知错误"))
    if getattr(df, "empty", True):
        return ([], "接口返回空表（数据源未提供）")

    date_col, roe_col, weighted_col = pick_columns(df.columns)
    if roe_col is None and weighted_col is None:
        return ([], "接口返回列中未找到『净资产收益率』字段（列名可能已变更）")

    degraded = None
    if roe_col is None:
        roe_col = weighted_col
        weighted_col = None
        degraded = "主口径缺失，已降级使用『加权净资产收益率(%)』"

    by_year = {}
    for _, row in df.iterrows():
        raw_date = str(row.get(date_col, "")).strip()
        if not re.match(r"^\d{4}-12-31", raw_date):
            continue  # 只取年报口径
        year = int(raw_date[:4])
        roe = to_float(row.get(roe_col))
        if roe is None:
            continue  # 该年真实缺失 → 直接跳过，绝不补值
        weighted = to_float(row.get(weighted_col)) if weighted_col else None
        point = {"year": year, "roe": round(roe, 4)}
        if weighted is not None:
            point["roeWeighted"] = round(weighted, 4)
        by_year[year] = point

    points = [by_year[y] for y in sorted(by_year)]
    if max_years and len(points) > max_years:
        points = points[-max_years:]
    if not points:
        return ([], "无 12-31 年报行或 ROE 全为空（数据源未提供）")
    return (points, degraded)


# --------------------------------------------------------------------------- #
# 输出
# --------------------------------------------------------------------------- #
def load_existing():
    """读取已有 js/roe_history.js 的 bySymbol（用于合并保留）。失败返回 {}。"""
    if not os.path.exists(OUT_PATH):
        return {}
    try:
        with open(OUT_PATH, "r", encoding="utf-8", errors="replace") as f:
            text = f.read()
    except Exception:
        return {}
    start = text.find("{")
    end = text.rfind("}")
    if start < 0 or end <= start:
        return {}
    try:
        obj = json.loads(text[start : end + 1])
    except Exception:
        return {}
    by_symbol = obj.get("bySymbol")
    return by_symbol if isinstance(by_symbol, dict) else {}


def write_out(by_symbol, meta):
    """原子写 js/roe_history.js。"""
    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    payload = {"meta": meta, "bySymbol": by_symbol}
    body = json.dumps(payload, ensure_ascii=False, indent=2)
    header = (
        "// ============= 年度 ROE 历史数据层（由 fetch_roe_history.py 自动生成，前端只读） =============\n"
        "// 数据源：%s\n"
        "// 字段：%s；roe 为百分数数值（13.7 表示 13.7%%），数组按年份升序。\n"
        "// 空数组 = 数据源未提供该股 ROE 历史（前端降级为「暂无数据」，绝不伪造占位值）。\n"
        % (SOURCE_LABEL, FIELD_LABEL)
    )
    text = header + "const ROE_HISTORY = " + body + ";\n"
    tmp = OUT_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    os.replace(tmp, OUT_PATH)


# --------------------------------------------------------------------------- #
# 主流程
# --------------------------------------------------------------------------- #
def main():
    parser = argparse.ArgumentParser(description="抓取 A 股年度 ROE 历史 → js/roe_history.js")
    parser.add_argument("--all", action="store_true", help="抓取自选股全部 A 股（跳过港股）")
    parser.add_argument("--symbols", default="", help="逗号分隔的 symbol 列表，如 600036.SH,300274.SZ")
    parser.add_argument("--start-year", type=int, default=DEFAULT_START_YEAR, help="起始年份（默认 2019）")
    parser.add_argument("--max-years", type=int, default=DEFAULT_MAX_YEARS, help="最多保留年数（默认 8）")
    args = parser.parse_args()

    if args.symbols.strip():
        targets = [s.strip() for s in args.symbols.split(",") if s.strip()]
    elif args.all:
        targets = load_watchlist_symbols()
    else:
        targets = list(SAMPLE_SYMBOLS)

    a_targets = [s for s in targets if split_symbol(s)[0]]
    skipped = [s for s in targets if not split_symbol(s)[0]]
    if skipped:
        log("跳过非 A 股 %d 只（该接口不覆盖）：%s" % (len(skipped), ", ".join(skipped)))
    if not a_targets:
        log("没有可抓取的 A 股 symbol，退出。")
        return 1

    try:
        import akshare as ak  # noqa: WPS433 - 延迟导入，缺失时给出明确提示
    except Exception as exc:  # noqa: BLE001
        log("akshare 不可用（%s）。请用已安装 akshare 的解释器运行；本次不写任何文件，绝不伪造数据。" % exc)
        return 2

    log("akshare %s，待抓取 %d 只：%s" % (getattr(ak, "__version__", "?"), len(a_targets), ", ".join(a_targets)))

    names = load_names()
    by_symbol = load_existing()
    errors = {}
    notes = {}
    ok_syms, empty_syms = [], []

    for idx, sym in enumerate(a_targets, 1):
        points, note = fetch_one(ak, sym, args.start_year, args.max_years)
        label = names.get(sym, "")
        if points:
            by_symbol[sym] = points
            ok_syms.append(sym)
            years = "%d-%d" % (points[0]["year"], points[-1]["year"])
            log("  [%d/%d] %s %s → %d 年（%s），最新 ROE %.2f%%"
                % (idx, len(a_targets), sym, label, len(points), years, points[-1]["roe"]))
            if note:
                notes[sym] = note
                log("        · 降级说明：%s" % note)
        else:
            errors[sym] = note or "未知原因"
            old = by_symbol.get(sym)
            if isinstance(old, list) and old:
                log("  [%d/%d] %s %s → 抓取失败（%s），保留已有 %d 条旧数据"
                    % (idx, len(a_targets), sym, label, errors[sym], len(old)))
            else:
                by_symbol[sym] = []  # 显式空数组：前端据此降级
                empty_syms.append(sym)
                log("  [%d/%d] %s %s → 无数据（%s），写入空数组"
                    % (idx, len(a_targets), sym, label, errors[sym]))
        if idx < len(a_targets):
            time.sleep(POLITE_SLEEP)

    with_data = sum(1 for v in by_symbol.values() if isinstance(v, list) and v)
    meta = {
        "generatedAt": datetime.now().strftime("%Y-%m-%dT%H:%M:%S"),
        "source": SOURCE_LABEL,
        "field": FIELD_LABEL,
        "caliber": "年报（12-31）口径年度 ROE，百分数",
        "startYear": args.start_year,
        "maxYears": args.max_years,
        "total": len(by_symbol),
        "withData": with_data,
        "empty": len(by_symbol) - with_data,
        "skippedNonA": skipped,
        "errors": errors,
        "degraded": notes,
    }
    write_out(by_symbol, meta)
    log("\n写入 %s：%d 只（有数据 %d，空 %d）" % (OUT_PATH, len(by_symbol), with_data, len(by_symbol) - with_data))
    if errors:
        log("失败/无数据：%s" % json.dumps(errors, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
