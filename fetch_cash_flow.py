"""离线补全现金流量表：把 akshare 现金流字段写回 js/quarterly_financials.js。

背景：fetch_financials.py 用新浪单季接口取 利润表(营收/净利) 正常，
但 现金流量表(xjllb) 与 资产负债表(zcfzb) 新浪常返回 null，
导致 free_cash_flow_yi / net_cash_flow_* / capex 全为空（FCF 卡只能显示"不适用"）。

本脚本只做"补全"：读取现有 quarterly_financials.js（已含营收/净利），
对其中每个 A 股代码用 akshare 东方财富现金流量表补全现金流字段与 FCF，
原样保留营收/净利/yoy 等字段。幂等：重复运行只会刷新现金流部分。

覆盖范围：universe.load_full_universe()（合并全部股票）中的 A 股，
与 quarterly_financials.js 内已有 A 股取并集——保证自选/自定义股不再被漏掉，
同时不丢弃文件中已存在但已移出自选的历史条目。
港股（.HK）单季现金流东财无对应接口，整只跳过、诚实不写，绝不用 A 股口径冒充。

用法：
  python fetch_cash_flow.py            # 补全缺现金流的 A 股（幂等，已补全的跳过）
  python fetch_cash_flow.py --force    # 强制刷新全部 A 股现金流
  python fetch_cash_flow.py 601717 601766   # 仅补全指定代码(不带后缀)
"""
import json
import os
import re
import sys
import time

# 去代理：本机 HTTP_PROXY/HTTPS_PROXY=127.0.0.1:7897 会让出站请求全部失败
os.environ.pop("HTTP_PROXY", None)
os.environ.pop("HTTPS_PROXY", None)

ROOT = os.path.dirname(os.path.abspath(__file__))
QF_PATH = os.path.join(ROOT, "js", "quarterly_financials.js")
sys.path.insert(0, ROOT)
from cashflow_util import fetch_cashflow_map  # noqa: E402


def _load_quarterly(path):
    txt = open(path, encoding="utf-8").read()
    marker = "const QUARTERLY_FINANCIALS = "
    i = txt.index(marker) + len(marker)
    j = i
    while txt[j] in " \t\r\n":
        j += 1
    assert txt[j] == "{", "quarterly_financials.js 结构异常"
    depth = 0
    k = j
    for k in range(j, len(txt)):
        if txt[k] == "{":
            depth += 1
        elif txt[k] == "}":
            depth -= 1
            if depth == 0:
                break
    obj = json.loads(txt[j:k + 1])
    return txt, j, k, obj


def _save_quarterly(path, txt, j, k, obj):
    new_obj = json.dumps(obj, ensure_ascii=False, indent=2)
    new_txt = txt[:j] + new_obj + txt[k + 1:]
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(new_txt)
    os.replace(tmp, path)


def _ak_symbol(sym):
    code, mkt = sym.split(".")
    return ("SH" if mkt == "SH" else "SZ") + code


def _universe_a_shares():
    """全量宇宙中的 A 股 symbol 列表；universe 不可用时返回空列表（退化为纯文件驱动）。"""
    try:
        from universe import load_full_universe
        return [u["symbol"] for u in load_full_universe() if u["symbol"].endswith((".SH", ".SZ"))]
    except Exception as exc:
        print(f"[universe] 加载全量宇宙失败，退化为文件驱动：{exc}")
        return []


def _needs_cashflow(rows):
    """该股是否还缺现金流字段（任一期缺 free_cash_flow_yi 即视为需补）。"""
    if not isinstance(rows, list) or not rows:
        return False
    return any(r.get("free_cash_flow_yi") is None for r in rows)


def main():
    only = [a for a in sys.argv[1:] if re.fullmatch(r"\d{6}", a)]
    force = "--force" in sys.argv[1:]
    txt, j, k, obj = _load_quarterly(QF_PATH)
    by = obj.setdefault("bySymbol", {})

    # 全量宇宙 A 股 ∪ 文件内已有 A 股（union，既覆盖自选/自定义股，也不丢历史条目）
    file_a = [s for s in by if s.endswith((".SH", ".SZ"))]
    uni_a = _universe_a_shares()
    missing_in_file = [s for s in uni_a if s not in by]
    targets = list(file_a) + [s for s in uni_a if s not in by]
    if only:
        targets = [t for t in targets if t.split(".")[0] in only]
    if missing_in_file:
        # 这些股票连单季利润表都没有（需先跑 fetch_financials.py），此处如实提示，不臆造空壳
        print(f"[universe] {len(missing_in_file)} 只 A 股尚无单季数据，需先跑 fetch_financials.py：{missing_in_file}")
    print(f"[universe] 全量宇宙 A 股 {len(uni_a)} 只 / 文件内 A 股 {len(file_a)} 只 / 本次候选 {len(targets)} 只")

    done = skip = fail = filled_ok = 0
    for sym in targets:
        rows = by.get(sym)
        if not isinstance(rows, list) or not rows:
            skip += 1
            continue
        if not force and not _needs_cashflow(rows):
            filled_ok += 1
            continue
        cf_map = fetch_cashflow_map(_ak_symbol(sym))
        if not cf_map:
            fail += 1
            print(f"  {sym} 现金流抓取失败（跳过）")
            time.sleep(0.3)
            continue
        filled = 0
        for r in rows:
            p = str(r.get("period", ""))
            cf = cf_map.get(p)
            if cf:
                r["net_cash_flow_operate_yi"] = cf["net_cash_flow_operate_yi"]
                r["net_cash_flow_invest_yi"] = cf["net_cash_flow_invest_yi"]
                r["net_cash_flow_finance_yi"] = cf["net_cash_flow_finance_yi"]
                r["capex_yi"] = cf["capex_yi"]
                r["free_cash_flow_yi"] = cf["free_cash_flow_yi"]
                filled += 1
        done += 1
        print(f"  {sym} 补全 {filled}/{len(rows)} 期现金流")
        time.sleep(0.5)
    # 全部在内存 obj 上累加，最后一次落盘（json.dumps 会改文件长度，不能按旧 j/k 多次写）
    _save_quarterly(QF_PATH, txt, j, k, obj)

    # T05：JS 落盘后并网写入 market.db（best-effort，失败不影响抓取）
    try:
        import db_write_market
        db_write_market.sync_quarterly_financials()
    except Exception as _e:
        print(f"  [warn] market.db 同步失败（不影响 JS 落盘）: {_e}")
    print(f"现金流补全完成：本次补全 {done}，已完整跳过 {filled_ok}，无单季数据 {skip}，抓取失败 {fail}")


if __name__ == "__main__":
    main()
