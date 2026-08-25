#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""融资融券（margin trading）抓取脚本（fetch_margin.py）v2

数据源（主→备）：akshare 个股融资融券明细
  - 上交所：ak.stock_margin_detail_sse(date="YYYYMMDD")  —— 该日期全市场个股明细
  - 深交所：ak.stock_margin_detail_szse(date="YYYYMMDD") —— 该日期全市场个股明细
  - 交易日历：ak.tool_trade_date_hist_sina()

抓取策略（T2）：对单只股票做「近 3 年月末交易日」采样（默认 36 个月），
每只股票约 36 次接口调用，得到月度时间序列，避免逐日海量请求。

统一字段（每只股票最新一条 + 时间序列）：
  rzye   融资余额(元)
  rzmre  融资买入额(元)
  rzche  融资偿还额(元)
  rqye   融券余额(元)
  rqyl   融券余量(股)
  rqmcl  融券卖出量(股)
  rqchl  融券偿还量(股)
  rz_ratio  融资余额 / 流通市值 * 100（%）；缺失→null（前端显示「比例暂不可用」）

流通市值口径（决策 B）：
  real_data.js 无 circulating_shares / float_shares 字段时，
  分母降级为 total_shares_yi * 0.8 * 现价（亿股*元/股=元）；仍缺失→rz_ratio=null。

输出：js/margin_data.js（原子写，保留其它 symbol），结构：
  const MARGIN_DATA = { meta:{...}, bySymbol:{ "002594.SZ": { latest, series, source, fetchedAt } } };

用法：
  python fetch_margin.py <code.symbol> <名称>      # 单只（如 002594.SZ 比亚迪）
  python fetch_margin.py --all                       # 遍历全部 A 股自选股（跳过港股）
单只模式额外向 stdout 输出 {"symbol":..., "data":...} 供 data_server.py 捕获回传前端。

注意：本脚本依赖 akshare，须用已安装 akshare 的 Python 运行（见 team 决策 A 的 SYSTEM_PYTHON）。
akshare 不可用时（ImportError 等）脚本优雅返回 None，绝不伪造数据。
"""

import sys, os, re, json, argparse
from datetime import date, timedelta, datetime

# 去代理：本机 HTTP_PROXY/HTTPS_PROXY=127.0.0.1:7897 会让出站请求全部失败
os.environ.pop("HTTP_PROXY", None)
os.environ.pop("HTTPS_PROXY", None)

if sys.platform == "win32":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_PATH = os.path.join(HERE, "js", "margin_data.js")


# --------------------------------------------------------------------------- #
# real_data.js 解析：按 symbol 取 总股本(亿) 与 现价
# --------------------------------------------------------------------------- #
def _shares_from_text(text, symbol):
    """从一段 JS 文本里解析单只股票的 (总股本亿, 现价)。"""
    m = re.search(r'"symbol"\s*:\s*"' + re.escape(symbol) + r'"', text)
    if not m:
        return None
    start = m.start()
    nxt = text.find('"symbol"', start + 10)
    block = text[start: nxt] if nxt > 0 else text[start: start + 2000]

    def num(key):
        mm = re.search(r'"' + key + r'"\s*:\s*([0-9.]+)', block)
        return float(mm.group(1)) if mm else None

    return (num("total_shares_yi"), num("current_price"))


def load_real_shares(symbol):
    """从 real_data.js / extra_stocks.js 解析单只股票的 总股本(亿) 与 现价。

    返回 (total_shares_yi, current_price) 或 None（两文件都找不到时）。
    circulating_shares / float_shares 字段若不存在，调用方按 total_shares_yi*0.8 兜底。
    """
    for fname in ("real_data.js", "extra_stocks.js"):
        fpath = os.path.join(HERE, fname)
        if not os.path.exists(fpath):
            continue
        try:
            with open(fpath, "r", encoding="utf-8", errors="replace") as f:
                text = f.read()
        except Exception:
            continue
        res = _shares_from_text(text, symbol)
        if res is not None:
            return res
    return None


def circulating_cap_yuan(symbol):
    """返回 流通市值（元）：流通股本(股) * 现价(元/股)。缺失→None。
    决策 B：无 circulating_shares 时按 total_shares_yi * 0.8 估算（亿股→股）。"""
    res = load_real_shares(symbol)
    if not res:
        return None
    total, price = res
    if total is None or price is None or price <= 0:
        return None
    circ_yi = total * 0.8  # 亿股兜底（real_data.js 无 circulating 字段）
    return circ_yi * 1e8 * price  # 亿股 * 1e8 = 股；股 * 元/股 = 元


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
# 交易日历：近 n_months 个月的月末交易日
# --------------------------------------------------------------------------- #
def get_month_end_trade_dates(n_months=36):
    """返回过去 n_months 个月每月最后一个交易日（升序 YYYYMMDD 列表）。"""
    try:
        import akshare as ak
        df = ak.tool_trade_date_hist_sina()
        col = "trade_date" if "trade_date" in getattr(df, "columns", []) else df.columns[0]
        all_dates = sorted(set(_norm_ymd(x) for x in df[col].tolist()))
    except Exception as e:
        sys.stderr.write("[margin] 交易日历获取失败: %s\n" % e)
        return []
    if not all_dates:
        return []
    # 新浪交易日历含未来规划交易日；剔除未来日期，避免月末采样选到尚未发生的交易日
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
    # month_ends 从最早到最近（升序）
    month_ends.sort()

    picked = []
    for last in month_ends:
        last_s = last.strftime("%Y%m%d")
        cand = [d for d in all_dates if d <= last_s]
        if cand:
            picked.append(cand[-1])
    # 去重并升序
    seen = set()
    out = []
    for d in picked:
        if d not in seen:
            seen.add(d)
            out.append(d)
    return out


# --------------------------------------------------------------------------- #
# akshare 个股融资融券明细
# --------------------------------------------------------------------------- #
def _find_stock_row(df, code):
    """从 akshare 明细 DataFrame 中找目标证券代码所在行。"""
    cols = list(getattr(df, "columns", []))
    code_col = None
    for c in ("证券代码", "标的证券代码", "代码", "stock_code", "symbol"):
        if c in cols:
            code_col = c
            break
    if code_col is None:
        return None
    target = code  # 如 "600036"
    for _, row in df.iterrows():
        v = str(row.get(code_col, "") or "")
        vdigits = re.sub(r"\D", "", v)
        if vdigits == target or v.strip() == target:
            return row
    return None


def _parse_margin_row(row, ymd):
    """把一行明细解析为统一字典；无有效余额/买入则返回 None。"""
    def g(*keys):
        for k in keys:
            if k in row and row[k] not in (None, ""):
                f = _to_float(row[k])
                if f is not None:
                    return f
        return None

    rzye = g("融资余额", "融资余额(元)")
    rzmre = g("融资买入额", "融资买入额(元)")
    rzche = g("融资偿还额", "融资偿还额(元)")
    rqye = g("融券余额", "融券余额(元)")
    rqyl = g("融券余量", "融券余量(股)")
    rqmcl = g("融券卖出量", "融券卖出量(股)")
    rqchl = g("融券偿还量", "融券偿还量(股)")
    if rzye is None and rzmre is None and rqye is None:
        return None
    iso = ymd[:4] + "-" + ymd[4:6] + "-" + ymd[6:8] if len(ymd) == 8 else ymd
    return {
        "date": iso,
        "rzye": rzye,
        "rzmre": rzmre,
        "rzche": rzche,
        "rqye": rqye,
        "rqyl": rqyl,
        "rqmcl": rqmcl,
        "rqchl": rqchl,
    }


def fetch_akshare_margin(symbol, code, sample_ymd):
    """对 sample_ymd（升序 YYYYMMDD）逐日调用 akshare 明细接口，返回记录列表（升序）。"""
    try:
        import akshare as ak
    except Exception as e:
        sys.stderr.write("[margin] akshare 不可用: %s\n" % e)
        return None

    is_sse = symbol.endswith(".SH")
    fn = ak.stock_margin_detail_sse if is_sse else ak.stock_margin_detail_szse
    out = []
    for ymd in sample_ymd:
        try:
            df = fn(date=ymd)
        except Exception as e:
            sys.stderr.write("[margin]   %s 接口失败: %s\n" % (ymd, e))
            continue
        if df is None or len(df) == 0:
            continue
        row = _find_stock_row(df, code)
        if row is None:
            continue
        rec = _parse_margin_row(row, ymd)
        if rec:
            out.append(rec)
    return out if out else None


# --------------------------------------------------------------------------- #
# 统一组装
# --------------------------------------------------------------------------- #
def _compute_ratio(rec, symbol):
    """rz_ratio = rzye / 流通市值(元) * 100；缺失→None（前端显示「比例暂不可用」）。"""
    rzye = rec.get("rzye")
    if rzye is None:
        return None
    cap = circulating_cap_yuan(symbol)
    if cap is None or cap <= 0:
        return None
    return round(rzye / cap * 100, 4)


def build_entry(symbol, name, series, source):
    """由原始记录列表（升序）组装统一 entry，并计算每期 rz_ratio。"""
    if not series:
        return None
    norm = []
    seen = set()
    for rec in series:
        d = rec.get("date")
        if d in seen:
            continue
        seen.add(d)
        rec2 = dict(rec)
        rec2["rz_ratio"] = _compute_ratio(rec, symbol)
        norm.append(rec2)
    latest = norm[-1]
    return {
        "symbol": symbol,
        "name": name,
        "source": source,
        "fetchedAt": datetime.now().strftime("%Y-%m-%d"),
        "latest": latest,
        "series": norm,
    }


def fetch_one(symbol, name, sample_ymd=None):
    """统一抓取：akshare 月末采样。返回 entry 或 None。"""
    code = symbol.split(".")[0]
    sys.stderr.write("[margin] %s (%s) code=%s\n" % (name or symbol, symbol, code))

    if sample_ymd is None:
        sample_ymd = get_month_end_trade_dates(36)
    if not sample_ymd:
        sys.stderr.write("[margin]   %s 无法确定交易日历，跳过\n" % symbol)
        return None

    series = fetch_akshare_margin(symbol, code, sample_ymd)
    source = "akshare"
    if not series:
        sys.stderr.write("[margin]   %s akshare 无融资融券数据\n" % symbol)
        return None

    entry = build_entry(symbol, name, series, source)
    if entry:
        lv = entry["latest"]
        sys.stderr.write("[margin]   source=%s 月份数=%d date=%s rzye=%s rqye=%s rz_ratio=%s\n" %
                         (source, len(entry["series"]), lv.get("date"), lv.get("rzye"),
                          lv.get("rqye"), lv.get("rz_ratio")))
    return entry


# --------------------------------------------------------------------------- #
# 写回 js/margin_data.js（原子写 + 保留其它 symbol）
# --------------------------------------------------------------------------- #
def load_existing(path):
    if not os.path.exists(path):
        return {"meta": {}, "bySymbol": {}}
    try:
        with open(path, "r", encoding="utf-8") as f:
            text = f.read()
        i = text.find("const MARGIN_DATA")
        if i < 0:
            return {"meta": {}, "bySymbol": {}}
        j = text.find("{", i)
        if j < 0:
            return {"meta": {}, "bySymbol": {}}
        k = text.rfind("}")
        data = json.loads(text[j:k + 1])
        data.setdefault("meta", {})
        data.setdefault("bySymbol", {})
        return data
    except Exception as e:
        sys.stderr.write("[warn] 解析现有 %s 失败，将重建: %s\n" % (path, e))
        return {"meta": {}, "bySymbol": {}}


def render_js(data):
    meta = data.setdefault("meta", {})
    meta["generatedAt"] = datetime.now().isoformat(timespec="seconds")
    meta.setdefault("source", "akshare 个股融资融券明细（月度采样）")
    meta.setdefault("sampling", "month-end · 近36个月")
    by_symbol = data.get("bySymbol", {})
    total = len(by_symbol)
    with_data = sum(1 for v in by_symbol.values() if v)
    meta["total"] = total
    meta["withData"] = with_data
    meta["empty"] = total - with_data
    return ("// ============= 融资融券数据层（由 fetch_margin.py 自动生成，前端只读） =============\n"
            "// 数据源：akshare 个股融资融券明细（上交所 stock_margin_detail_sse / 深交所 stock_margin_detail_szse），月末采样。\n"
            "const MARGIN_DATA = " + json.dumps(data, ensure_ascii=False, indent=2) + ";\n")


def write_margin(symbol, entry, path):
    """将单个 symbol 的抓取结果写回 js/margin_data.js（原子替换 tmp + os.replace）。

    健壮性：若本次抓取失败（entry 为 None），则保留既有有效数据，
    避免覆盖已成功抓取的历史数据；若仅有名称占位则保留名称；
    若连名称都无历史，则保留 null 占位（前端据此识别「已抓取但无数据」）。
    """
    data = load_existing(path)
    by = data.setdefault("bySymbol", {})
    if entry is None:
        prev = by.get(symbol)
        if isinstance(prev, dict) and prev.get("series"):
            # 已有有效历史序列 -> 原样保留，不覆盖好数据
            pass
        elif isinstance(prev, dict) and prev.get("name"):
            # 仅有名称占位 -> 保留名称，不写入空数据
            by[symbol] = {
                "symbol": symbol,
                "name": prev["name"],
                "source": prev.get("source", "akshare"),
            }
        else:
            # 无任何历史 -> 保留 null 占位
            by[symbol] = None
    else:
        by[symbol] = entry
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(render_js(data))
    os.replace(tmp, path)


# --------------------------------------------------------------------------- #
# 股票列表（跳过港股）
# --------------------------------------------------------------------------- #
def load_stock_list():
    stocks = []
    seen = set()
    # 证券代码形态（如 002594.SZ / 600036.SH / 09988.HK）——用于跳过 peer/关联股票引用
    CODE_RE = re.compile(r'^\d{6}\.(SZ|SH|HK)$')
    for fname in ("real_data.js", "extra_stocks.js"):
        fpath = os.path.join(HERE, fname)
        if not os.path.exists(fpath):
            continue
        try:
            with open(fpath, "r", encoding="utf-8", errors="replace") as f:
                text = f.read()
        except Exception:
            continue
        for m in re.finditer(r'"symbol"\s*:\s*"([^"]+)"', text):
            sym = m.group(1)
            if sym in seen:
                continue
            # 查找窗口：从本 symbol 到下一个 "symbol" 键之前（同一对象内），
            # 避免只向后看 200 字符时误抓 peer/可比引用（如对象内先出现的 "name":"600036.SH"）。
            nxt = text.find('"symbol"', m.end() + 10)
            window = text[m.end(): nxt if nxt != -1 else m.end() + 800]
            cand = None
            for nm_match in re.finditer(r'"name"\s*:\s*"([^"]+)"', window):
                val = nm_match.group(1)
                if CODE_RE.match(val):
                    continue  # 跳过看起来像证券代码的值（peer/可比引用）
                cand = val
                break
            name = cand if cand else sym
            seen.add(sym)
            stocks.append((sym, name))
    # 全量宇宙：补充自选股 / 自定义股，确保覆盖全量股票（不再只刷部分）
    try:
        from universe import load_watchlist_from_user_data
        for w in load_watchlist_from_user_data():
            if w["symbol"] in seen:
                continue
            seen.add(w["symbol"])
            stocks.append((w["symbol"], w["name"]))
    except Exception as _e:
        sys.stderr.write("[universe] 补充自选股失败: %s\n" % _e)
    return stocks


# --------------------------------------------------------------------------- #
# 入口
# --------------------------------------------------------------------------- #
def main():
    ap = argparse.ArgumentParser(description="融资融券抓取（akshare 月末采样 -> js/margin_data.js）")
    ap.add_argument("symbol", nargs="?", default="", help="股票代码（如 002594.SZ）")
    ap.add_argument("name", nargs="?", default="", help="股票名称（如 比亚迪）")
    ap.add_argument("--all", action="store_true", help="遍历 real_data.js + extra_stocks.js 全部 A 股（跳过港股）")
    args = ap.parse_args()

    # 一次性取交易日历，所有股票复用
    sample_ymd = get_month_end_trade_dates(36)
    sys.stderr.write("[margin] 交易日历：%d 个月末交易日\n" % len(sample_ymd))

    if args.all:
        stocks = load_stock_list()
        a_stocks = [s for s in stocks if not s[0].endswith(".HK")]
        sys.stderr.write("[margin] --all: 共 %d 只 A 股（已跳过港股）\n" % len(a_stocks))
        processed = 0
        for sym, nm in a_stocks:
            try:
                entry = fetch_one(sym, nm, sample_ymd)
                write_margin(sym, entry, OUT_PATH)
                if entry:
                    processed += 1
            except SystemExit:
                raise
            except Exception as e:
                sys.stderr.write("[warn] %s 失败: %s\n" % (sym, e))
        print(json.dumps({
            "ok": True, "mode": "all", "total": len(a_stocks), "withData": processed,
        }, ensure_ascii=False))
        return

    if not args.symbol:
        sys.stderr.write("用法: python fetch_margin.py <code.symbol> <名称>  |  --all\n")
        sys.exit(1)

    symbol = args.symbol.strip()
    name = args.name.strip() or symbol
    entry = fetch_one(symbol, name, sample_ymd)
    write_margin(symbol, entry, OUT_PATH)
    # 单只：向 stdout 输出该 symbol 的数据，供 data_server.py 捕获回传前端
    print(json.dumps({"symbol": symbol, "data": entry}, ensure_ascii=False))


if __name__ == "__main__":
    main()
