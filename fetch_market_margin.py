#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""市场级融资融券（全 A 两融余额 / 流通市值）抓取脚本（fetch_market_margin.py）

数据源（akshare，须用系统 Python 3.12 运行，见 update_all_data.py 的 SYSTEM_PYTHON）：
  - 全 A 两融余额（日频，单位亿元）：ak.stock_margin_account_info()
        列：['日期','融资余额','融券余额','融资买入额','融券卖出额','证券公司数量','营业部数量',
             '个人投资者数量','机构投资者数量','参与交易的投资者数量',
             '有融资融券负债的投资者数量','担保物总价值','平均维持担保比例']
        约 (3360, 13)，最新 ~2026-08-03。两融余额 total = 融资余额 + 融券余额（亿元）。
  - 沪市流通市值（按月末交易日采样，统一亿元）：ak.stock_sse_deal_daily(date="YYYYMMDD")
        返回 8 行 6 列，列 ['单日情况','股票','主板A','主板B','科创板','股票回购']
        取 单日情况=='流通市值' 那一行的 '股票' 列 → 单位已是【亿元】，直接用。
  - 深市流通市值（单位元）：ak.stock_szse_summary(date="YYYYMMDD")
        列 ['证券类别','数量','成交金额','总市值','流通市值']
        取 证券类别=='股票' 那一行的 '流通市值' → 单位是【元】，必须 /1e8 换算成亿元。
  floatCap = 沪(亿元) + 深(亿元)  （北交所量级可忽略，口径在 src-note 注明）。

采样：近 36 个「月末交易日」（交易日历用 ak.tool_trade_date_hist_sina()），
与既有 fetch_margin.py 的 get_month_end_trade_dates 口径一致。

输出：js/market_margin_data.js（原子写），结构：
  const MARKET_MARGIN_DATA = {
    meta: { generatedAt, source, sampling, unit:'亿元' },
    latest: { date, rzye, rqye, total, floatCap, ratio },
    series: [ { date, rzye, rqye, total, floatCap, ratio }, ... ]  // 时间升序
  };
  ratio = total / floatCap * 100（%）；任一分量缺失 → 该点 ratio = null（绝不伪造）。

铁律：akshare 不可达 / ImportError → 优雅退出并 return，不得用空数据覆盖已有文件。
"""

import sys, os, re, json
from datetime import date, timedelta, datetime

# 去代理：本机 HTTP_PROXY/HTTPS_PROXY=127.0.0.1:7897 会让出站请求全部失败
os.environ.pop("HTTP_PROXY", None)
os.environ.pop("HTTPS_PROXY", None)

if sys.platform == "win32":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_PATH = os.path.join(HERE, "js", "market_margin_data.js")


# --------------------------------------------------------------------------- #
# 工具
# --------------------------------------------------------------------------- #
def _to_float(val):
    if val is None:
        return None
    if isinstance(val, (int, float)):
        return float(val)
    s = str(val).strip().replace(",", "")
    if not s or s in ("-", "--", "None", "null"):
        return None
    try:
        return float(s)
    except Exception:
        return None


def _norm_ymd(s):
    """把各种日期形态规整为 8 位 YYYYMMDD 字符串。"""
    s = str(s or "").strip().replace("-", "").replace("/", "").replace(" ", "")
    digits = re.sub(r"\D", "", s)
    return digits[:8] if len(digits) >= 8 else ""


# --------------------------------------------------------------------------- #
# 交易日历：近 n_months 个月的月末交易日（升序）—— 与 fetch_margin.py 同口径
# --------------------------------------------------------------------------- #
def get_month_end_trade_dates(n_months=36):
    try:
        import akshare as ak
        df = ak.tool_trade_date_hist_sina()
        col = "trade_date" if "trade_date" in getattr(df, "columns", []) else df.columns[0]
        all_dates = sorted(set(_norm_ymd(x) for x in df[col].tolist()))
    except Exception as e:
        sys.stderr.write("[market-margin] 交易日历获取失败: %s\n" % e)
        return []
    if not all_dates:
        return []
    # 新浪交易日历含未来规划交易日；剔除未来日期
    today_s = date.today().strftime("%Y%m%d")
    all_dates = [d for d in all_dates if d <= today_s]

    today = date.today()
    month_ends = []
    y, m = today.year, today.month
    for _ in range(n_months):
        if m == 12:
            nm, ny = 1, y + 1
        else:
            nm, ny = m + 1, y
        last = date(ny, nm, 1) - timedelta(days=1)
        month_ends.append(last)
        if m == 1:
            m, y = 12, y - 1
        else:
            m -= 1
    month_ends.sort()  # 最早 → 最近

    picked = []
    for last in month_ends:
        last_s = last.strftime("%Y%m%d")
        cand = [d for d in all_dates if d <= last_s]
        if cand:
            picked.append(cand[-1])
    seen = set()
    out = []
    for d in picked:
        if d not in seen:
            seen.add(d)
            out.append(d)
    return out


# --------------------------------------------------------------------------- #
# akshare 数据源
# --------------------------------------------------------------------------- #
def load_margin_df():
    """一次性拉取全 A 两融账户信息（日频全量），返回规整后的 DataFrame（含 _d 归一化日期列）。
    失败返回 None。"""
    import akshare as ak
    df = ak.stock_margin_account_info()
    if df is None or len(df) == 0:
        return None
    out = df.copy()
    out["_d"] = out["日期"].astype(str).str.replace("-", "").str.replace("/", "")
    return out


def fetch_margin_components(margin_df, ymd):
    """从全量 df 取指定月末交易日的两融余额（亿元）。
    返回 (rzye, rqye)；该日无数据返回 (None, None)。"""
    row = margin_df[margin_df["_d"] == ymd]
    if len(row) == 0:
        return None, None
    r = row.iloc[0]
    rzye = _to_float(r.get("融资余额"))
    rqye = _to_float(r.get("融券余额"))
    return rzye, rqye


def fetch_sh_float_cap(ymd):
    """沪市流通市值（亿元）。stock_sse_deal_daily 的 流通市值 列已是亿元。失败返回 None。"""
    import akshare as ak
    df = ak.stock_sse_deal_daily(date=ymd)
    if df is None or len(df) == 0:
        return None
    row = df[df["单日情况"] == "流通市值"]
    if len(row) == 0:
        return None
    return _to_float(row.iloc[0].get("股票"))


def fetch_sz_float_cap(ymd):
    """深市流通市值（元 → 换算亿元）。stock_szse_summary 的 流通市值 列为元，须 /1e8。失败返回 None。"""
    import akshare as ak
    df = ak.stock_szse_summary(date=ymd)
    if df is None or len(df) == 0:
        return None
    row = df[df["证券类别"] == "股票"]
    if len(row) == 0:
        return None
    v = _to_float(row.iloc[0].get("流通市值"))  # 元
    return (v / 1e8) if v is not None else None


# --------------------------------------------------------------------------- #
# 组装 + 原子写
# --------------------------------------------------------------------------- #
def render_js(data):
    meta = data.setdefault("meta", {})
    meta.setdefault("generatedAt", datetime.now().isoformat(timespec="seconds"))
    meta.setdefault("source",
                    "akshare stock_margin_account_info + stock_sse_deal_daily + stock_szse_summary")
    meta.setdefault("sampling", "month-end · 近36个月")
    meta.setdefault("unit", "亿元")
    return ("// ============= 市场级融资融券数据层（由 fetch_market_margin.py 自动生成，前端只读） =============\n"
            "// 数据源：akshare 全 A 两融账户信息(stock_margin_account_info) + 沪深两市月末流通市值"
            "(stock_sse_deal_daily / stock_szse_summary)，月末采样。\n"
            "// 口径：ratio = (融资余额 + 融券余额) / (沪流通市值 + 深流通市值) * 100(%)；"
            "未含北交所（量级可忽略）。\n"
            "const MARKET_MARGIN_DATA = " + json.dumps(data, ensure_ascii=False, indent=2) + ";\n")


def write_market_margin(data):
    tmp = OUT_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(render_js(data))
    os.replace(tmp, OUT_PATH)


def main():
    try:
        import akshare as ak  # noqa: F401
    except Exception as e:
        sys.stderr.write("[market-margin] akshare 不可用（ImportError），跳过抓取: %s\n" % e)
        return

    sample_ymd = get_month_end_trade_dates(36)
    if not sample_ymd:
        sys.stderr.write("[market-margin] 无法确定交易日历，跳过\n")
        return
    sys.stderr.write("[market-margin] 交易日历：%d 个月末交易日\n" % len(sample_ymd))

    try:
        margin_df = load_margin_df()
    except Exception as e:
        sys.stderr.write("[market-margin] 两融账户信息拉取失败: %s\n" % e)
        return
    if margin_df is None:
        sys.stderr.write("[market-margin] 两融账户信息为空，跳过\n")
        return

    series = []
    for ymd in sample_ymd:
        iso = "%s-%s-%s" % (ymd[:4], ymd[4:6], ymd[6:8])
        try:
            rzye, rqye = fetch_margin_components(margin_df, ymd)
        except Exception as e:
            sys.stderr.write("[market-margin]   %s 两融账户信息筛选失败: %s\n" % (ymd, e))
            continue
        if rzye is None and rqye is None:
            sys.stderr.write("[market-margin]   %s 两融账户信息无该日数据，跳过\n" % ymd)
            continue
        try:
            sh = fetch_sh_float_cap(ymd)
            sz = fetch_sz_float_cap(ymd)
        except Exception as e:
            sys.stderr.write("[market-margin]   %s 流通市值拉取失败: %s\n" % (ymd, e))
            continue
        total = (rzye or 0) + (rqye or 0)  # 亿元
        float_cap = (sh + sz) if (sh is not None and sz is not None) else None  # 亿元
        # 任一分量缺失 → ratio = null（绝不伪造）
        ratio = round(total / float_cap * 100, 4) if float_cap else None
        series.append({
            "date": iso,
            "rzye": rzye,
            "rqye": rqye,
            "total": total,
            "floatCap": float_cap,
            "ratio": ratio,
        })
        sys.stderr.write("[market-margin]   %s total=%.2f 亿 floatCap=%s 亿 ratio=%s%%\n"
                         % (iso, total, ("%.2f" % float_cap) if float_cap else "None",
                            ("%.4f" % ratio) if ratio is not None else "null"))

    if not series:
        sys.stderr.write("[market-margin] 无有效数据，不覆盖已有文件\n")
        return

    # 升序（get_month_end_trade_dates 已是升序，保险再排一次）
    series.sort(key=lambda x: x["date"])
    latest = series[-1]
    data = {
        "meta": {},
        "latest": latest,
        "series": series,
    }
    write_market_margin(data)
    sys.stderr.write("[market-margin] 已写 js/market_margin_data.js：%d 个月末采样点\n" % len(series))


if __name__ == "__main__":
    main()
