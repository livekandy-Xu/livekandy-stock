#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
fetch_westock.py — 用「腾讯自选股-金融数据查询」(WeStock Data) 技能补齐 StockInsight 缺口。

用法：
  python fetch_westock.py                       # 北向(全A，取自 universe) + 非自然财年港股单季(如阿里)，均 union 写回
  python fetch_westock.py --northbound-only     # 只写 js/northbound_data.js
  python fetch_westock.py --ali-only            # 只打印 09988.HK 季度 JSON（调试）

数据合规：腾讯自选股公开 API，免费，符合项目「只用公开免费源」红线。
已在用的腾讯财经 newfqkline 同属腾讯公开接口。

注意：
  - 本机 HTTP_PROXY/HTTPS_PROXY 指向本地开发代理(127.0.0.1:7897)，会强塞 WeStock CLI 的请求；
    已在子进程环境剔除（os.environ.pop），确保直连腾讯。
  - npx 偶发 npm safe-delete 缓存清理报错（非致命，stdout 为空）→ 自动重试。
  - 阿里(09988.HK)财年 3 月截止：WeStock 返回累计 YTD，本脚本在 Python 里预差分为单季，
    打 preSingle:true 标志；qtrackSingleOf 见标志直接取存储值，不触发日历季度差分。
  - 受管写入：本脚本只负责「非自然财年港股单季 + 全 A 北向」两类数据，均 union 合并写回，
    不触碰其它 symbol / 其它模块，与 fetch_hk_quarterly.py（自然财年港股，akshare）互不冲突。
"""
import os
import re
import sys
import json
import subprocess

# 剔除系统代理（关键：否则请求被本地代理污染）
for _pk in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):
    os.environ.pop(_pk, None)

WESTOCK = "westock-data-skillhub@1.0.5"
ROOT = os.path.dirname(os.path.abspath(__file__))


def run_westock(args, retries=3):
    """调用 npx westock CLI，返回 stdout 文本。失败重试。"""
    cmd = "npx --yes " + WESTOCK + " " + " ".join(args)
    last_err = ""
    for i in range(retries):
        try:
            p = subprocess.run(cmd, capture_output=True, text=True, timeout=120,
                                cwd=ROOT, env={**os.environ, "npm_config_yes": "true"},
                                shell=True)
            out = p.stdout or ""
            if out.strip():
                return out
            last_err = (p.stderr or "").strip()[-300:]
        except subprocess.TimeoutExpired:
            last_err = "timeout"
        except Exception as e:  # noqa
            last_err = str(e)[:300]
    raise RuntimeError("westock CLI 重试 %d 次仍无输出: %s | %s" % (retries, " ".join(args), last_err))


def parse_md_tables(text):
    """解析 markdown 表格，返回 {section:[ {col:val,...} ]}。section = **income** 等标记。"""
    parts = re.split(r'\n\*\*([a-z]+)\*\*\n', text)
    res = {}
    for i in range(1, len(parts), 2):
        marker = parts[i]
        body = parts[i + 1] if i + 1 < len(parts) else ""
        rows = []
        lines = [l for l in body.splitlines() if l.strip().startswith("|")]
        if len(lines) < 2:
            continue
        hdr = [h.strip() for h in lines[0].split("|")][1:-1]
        for ln in lines[2:]:  # 跳过表头分隔行
            cells = [c.strip() for c in ln.split("|")][1:-1]
            if len(cells) != len(hdr):
                continue
            if not re.search(r"\d{4}-\d{2}-\d{2}", ln):
                continue
            rows.append(dict(zip(hdr, cells)))
        res[marker] = rows
    return res


def fnum(s):
    try:
        return float(str(s).replace(",", ""))
    except Exception:  # noqa
        return None


def _hk_fy_end_mm(inc):
    """从利润表取年报(财年末) MMDD；取不到默认 0331（非自然财年，按既有口径处理）。"""
    for r in inc:
        if r.get("ReportType") == "年度报告":
            m = re.search(r"(\d{2})-(\d{2})-(\d{2})$", r.get("date", ""))
            if m:
                return m.group(2) + m.group(3)
    return "0331"


def _hk_pre_single_rows(inc, cf, fy_end_mm):
    """累计 YTD 利润表/现金流量表按财年分组差分得单季；返回带 preSingle/currency:HKD 的行列表。

    现金流口径（诚信红线）：
    - 单季经营现金流(ocf) = 累计 YTD 现金流量表 CFO 按财年组内差分（与营收同口径），
      全 4 季均可得 → 写入 net_cash_flow_operate_yi。
    - 港股 capex(资本开支) 仅半年报(0930)/年报(0331)披露，Q1(0630)/Q3(1231) 缺失，
      单季 capex 无法可靠差分（缺同季锚点）→ 真实单季 FCF 不可得。
      故 free_cash_flow_yi / capex_yi 一律置 null，由前端用单季 ocf 作透明代理蓝柱呈现，
      绝不以年报 FCF 冒充单季、绝不编造。
    """
    STD = ["0331", "0630", "0930", "1231"]
    try:
        i = STD.index(fy_end_mm)
    except ValueError:
        i = 0
    ordered = STD[i + 1:] + STD[:i + 1]   # 例 fy_end=0331 -> ['0630','0930','1231','0331']
    qmap = {mm: (idx + 1) for idx, mm in enumerate(ordered)}
    cf_by_date = {c.get("date"): c for c in cf}
    parsed = []
    for r in inc:
        d = r.get("date", "")
        if not d:
            continue
        ymd = d.replace("-", "")
        mmdd = ymd[4:8]
        yr = int(str(ymd[:4]))
        qn = qmap.get(mmdd)
        if not qn:
            continue
        fy = yr if mmdd <= fy_end_mm else yr + 1
        parsed.append({
            "date": d, "mmdd": mmdd, "qn": qn, "fy": fy,
            "rev": fnum(r.get("OperatingIncome")),
            "np": fnum(r.get("ProfitToShareholders")),
        })
    groups = {}
    for p in parsed:
        groups.setdefault(p["fy"], []).append(p)
    rows = []
    for fy, items in groups.items():
        items.sort(key=lambda x: x["qn"])
        cum_prev = None
        cum_prev_cfo = None   # 同财年上一季累计 CFO（用于单季 ocf 差分）
        for it in items:
            if cum_prev is None:
                sq_rev, sq_np = it["rev"], it["np"]
            else:
                sq_rev = (it["rev"] - cum_prev["rev"]) if (it["rev"] is not None and cum_prev["rev"] is not None) else None
                sq_np = (it["np"] - cum_prev["np"]) if (it["np"] is not None and cum_prev["np"] is not None) else None
            is_annual = (it["qn"] == 4)
            # 单季经营现金流：累计 YTD CFO 按财年组内差分
            sq_cfo = None
            cfrow = cf_by_date.get(it["date"])
            cfo_full = fnum(cfrow.get("CFO")) if cfrow else None
            if cfo_full is not None:
                if cum_prev_cfo is None:
                    sq_cfo = cfo_full                       # 财年首季：累计值即单季值
                elif cum_prev_cfo is not None:
                    sq_cfo = cfo_full - cum_prev_cfo
            rows.append({
                "period": it["date"].replace("-", ""),
                "label": "FY%dQ%d" % (fy % 100, it["qn"]),
                "revenue_yi": round(sq_rev / 1e8, 2) if sq_rev is not None else None,
                "net_profit_yi": round(sq_np / 1e8, 2) if sq_np is not None else None,
                "yoy_revenue": None, "yoy_profit": None,
                "net_cash_flow_operate_yi": round(sq_cfo / 1e8, 2) if sq_cfo is not None else None,
                "net_cash_flow_invest_yi": None,
                "net_cash_flow_finance_yi": None, "capex_yi": None,
                "free_cash_flow_yi": None, "asset_liab_ratio": None,
                "report_date": it["date"], "unconfirmed": False,
                "currency": "HKD", "preSingle": True,
                "is_annual": is_annual, "fy_end_mm": fy_end_mm,
            })
            cum_prev = it
            cum_prev_cfo = cfo_full
    rows.sort(key=lambda r: r["period"], reverse=True)
    return rows


def _fetch_hk_finance(sym):
    code = "hk" + sym.split(".")[0]
    txt = run_westock(["finance", code, "--num", "8"])
    tbl = parse_md_tables(txt)
    return tbl.get("income", []), tbl.get("cashflow", [])


def gen_hk_single(sym):
    """生成某港股单季行。自然财年(1231)返回 None（交给 akshare hk_quarterly 拥有）；
    非自然财年(如阿里 0331)返回 preSingle 单季行。"""
    inc, cf = _fetch_hk_finance(sym)
    if not inc:
        return None
    fy_end_mm = _hk_fy_end_mm(inc)
    if fy_end_mm == "1231":
        return None
    return _hk_pre_single_rows(inc, cf, fy_end_mm)


def gen_ali_quarterly():
    """向后兼容：生成 09988.HK 单季行。"""
    rows = gen_hk_single("09988.HK")
    if rows is None:
        return None, "income 表为空或自然财年(已移交 akshare)"
    return rows, "OK rows=%d (09988.HK)" % len(rows)


def _union_write_quarterly(rows_by_sym):
    """把 WeStock 拥有的港股单季行 union 合并写回 quarterly_financials.js（只改这些 symbol）。"""
    qf_path = os.path.join(ROOT, "js", "quarterly_financials.js")
    if not os.path.exists(qf_path):
        return 0
    txt = open(qf_path, encoding="utf-8").read()
    marker = "const QUARTERLY_FINANCIALS = "
    i = txt.index(marker) + len(marker)
    j = i
    while j < len(txt) and txt[j] in " \t\r\n":
        j += 1
    depth = 0
    end = j
    for k in range(j, len(txt)):
        if txt[k] == "{":
            depth += 1
        elif txt[k] == "}":
            depth -= 1
            if depth == 0:
                end = k
                break
    obj = json.loads(txt[j:end + 1])
    obj.setdefault("bySymbol", {})
    for sym, rows in rows_by_sym.items():
        obj["bySymbol"][sym] = rows
    tmp = qf_path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(txt[:j] + json.dumps(obj, ensure_ascii=False, indent=2) + txt[end + 1:])
    os.replace(tmp, qf_path)
    return len(rows_by_sym)


def gen_hk_quarterly_all():
    """所有非自然财年港股(来自 universe)单季写回 quarterly_financials.js（union 合并）。"""
    from universe import load_full_universe
    hk = [u["symbol"] for u in load_full_universe() if u["symbol"].endswith(".HK")]
    owned = {}
    for sym in hk:
        try:
            rows = gen_hk_single(sym)
        except Exception as e:  # noqa
            print("  hk skip %s: %s" % (sym, e), file=sys.stderr)
            continue
        if rows:
            owned[sym] = rows
            print("  hk quarterly %s: %d rows" % (sym, len(rows)))
    if owned:
        n = _union_write_quarterly(owned)
        print("hk quarterly union-written: %d symbols" % n)
    return len(owned)


def gen_northbound():
    """对所有 A 股生成北向 current 数据 → 写 js/northbound_data.js（取自 universe 全量 A 股）。"""
    from universe import load_full_universe
    all_syms = [u["symbol"] for u in load_full_universe() if not u["symbol"].endswith(".HK")]
    seen = set(); a_syms = []
    for s in all_syms:
        if s not in seen:
            seen.add(s); a_syms.append(s)
    data = {}
    for sym in a_syms:
        mkt = "sh" if sym.endswith("SH") else "sz"
        code = mkt + sym[:6]
        try:
            txt = run_westock(["fund", "north-holding", code])
        except Exception as e:  # noqa
            print("  northbound skip %s: %s" % (sym, e), file=sys.stderr)
            continue
        lines = [l for l in txt.splitlines() if l.strip().startswith("|")]
        latest = None
        for ln in lines:
            cells = [c.strip() for c in ln.split("|")][1:-1]
            if len(cells) >= 6 and cells[0] == "最新季度":
                latest = cells
                break
        if not latest:
            continue
        asof = latest[1]
        pct = fnum(latest[3])
        shares = fnum(latest[4])
        mv = fnum(latest[2])
        data[sym] = {
            "asof": asof,
            "pct": pct,
            "shares": shares,
            "marketValue": mv,
            "source": "腾讯自选股-金融数据查询(WeStock)",
        }
        print("  northbound %s: asof=%s pct=%s" % (sym, asof, pct))
    out = "// ============= 北向(陆股通)持仓 · 由 fetch_westock.py 生成（腾讯自选股 WeStock，最新披露期） =============\n"
    out += "// 单位：pct=持股比例(%), shares=持股数(股), marketValue=持股市值(元)。数据来源公开免费接口。\n"
    out += "const NORTHBOUND_DATA = " + json.dumps(data, ensure_ascii=False, indent=2) + ";\n"
    out += "if (typeof module !== 'undefined') module.exports = NORTHBOUND_DATA;\n"
    path = os.path.join(ROOT, "js", "northbound_data.js")
    with open(path, "w", encoding="utf-8") as f:
        f.write(out)
    print("written: %s (%d symbols)" % (path, len(data)))
    return len(data)


def main():
    args = sys.argv[1:]
    if "--northbound-only" in args:
        gen_northbound()
        return
    if "--ali-only" in args:
        rows, note = gen_ali_quarterly()
        print(json.dumps(rows, ensure_ascii=False, indent=2))
        print("NOTE:", note, file=sys.stderr)
        return
    # 默认（受管写入）：北向(全A，取自 universe) + 非自然财年港股单季(如阿里)，均 union 写回
    print("=== northbound (all A, from universe) ===", file=sys.stderr)
    gen_northbound()
    print("=== hk quarterly (non-calendar FY, union) ===", file=sys.stderr)
    gen_hk_quarterly_all()


if __name__ == "__main__":
    main()
