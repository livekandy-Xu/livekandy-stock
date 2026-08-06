"""离线补全现金流量表：把 akshare 现金流字段写回 js/quarterly_financials.js。

背景：fetch_financials.py 用新浪单季接口取 利润表(营收/净利) 正常，
但 现金流量表(xjllb) 与 资产负债表(zcfzb) 新浪常返回 null，
导致 free_cash_flow_yi / net_cash_flow_* / capex 全为空（FCF 卡只能显示"不适用"）。

本脚本只做"补全"：读取现有 quarterly_financials.js（已含营收/净利），
对其中每个 A 股代码用 akshare 东方财富现金流量表补全现金流字段与 FCF，
原样保留营收/净利/yoy 等字段。幂等：重复运行只会刷新现金流部分。

用法：
  python fetch_cash_flow.py            # 补全全部 A 股
  python fetch_cash_flow.py 601717 601766   # 仅补全指定代码(不带后缀)
"""
import json
import os
import re
import sys
import time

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


def main():
    only = [a for a in sys.argv[1:] if re.fullmatch(r"\d{6}", a)]
    txt, j, k, obj = _load_quarterly(QF_PATH)
    by = obj.setdefault("bySymbol", {})
    targets = [s for s in by if s.endswith((".SH", ".SZ"))]
    if only:
        targets = [t for t in targets if t.split(".")[0] in only]
    print(f"待补全现金流的 A 股数：{len(targets)}")
    done = skip = fail = 0
    for sym in targets:
        rows = by[sym]
        if not isinstance(rows, list) or not rows:
            skip += 1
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
    print(f"现金流补全完成：成功 {done}，无数据 {skip}，失败 {fail}")


if __name__ == "__main__":
    main()
