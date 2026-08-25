#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""新闻量抓取脚本（fetch_news_count.py）

以 EastMoney 新闻搜索为可靠代理（akshare stock_news_em，失败则 urllib 直连），
统计每只股票近 30 / 90 天报道数、趋势（30天日均 vs 90天日均）、抽样 3-5 条，
原子写回 js/news_count.js（保留其它 symbol）。区分正负面为否，仅作聚合量。

用法：
  python fetch_news_count.py <code.symbol> <名称>      # 单只
  python fetch_news_count.py --all                       # 遍历全部自选股
单只模式向 stdout 输出 {"symbol":..., "data":...} 供 data_server.py 捕获回传前端。
"""

import sys, os, re, json, argparse, subprocess
import urllib.request
import urllib.parse
from datetime import datetime, timedelta

# 去代理：本机 HTTP_PROXY/HTTPS_PROXY=127.0.0.1:7897 会让出站请求全部失败
os.environ.pop("HTTP_PROXY", None)
os.environ.pop("HTTPS_PROXY", None)

if sys.platform == "win32":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_PATH = os.path.join(HERE, "js", "news_count.js")
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"


# --------------------------------------------------------------------------- #
# 股票列表（与 fetch_research_reports.py 一致：从 real_data.js + extra_stocks.js 解析）
# --------------------------------------------------------------------------- #
def load_stock_list():
    stocks = []
    seen = set()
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
            after = text[m.end(): m.end() + 200]
            nm = re.search(r'"name"\s*:\s*"([^"]+)"', after)
            name = nm.group(1) if nm else sym
            if sym in seen:
                continue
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


def parse_date(raw):
    """把多种日期格式归一为 YYYY-MM-DD；失败返回 ''"""
    if not raw:
        return ""
    s = str(raw).strip().replace("T", " ").replace("/", "-")
    m = re.match(r"(\d{4}-\d{2}-\d{2})", s)
    return m.group(1) if m else ""


def fetch_em_news_akshare(code):
    """优先 akshare：stock_news_em(symbol=6位代码)。返回 [{title,date,source}]"""
    try:
        import akshare as ak
    except Exception as e:
        sys.stderr.write("[news] akshare 不可用: %s\n" % e)
        return None
    try:
        df = ak.stock_news_em(symbol=code)
    except Exception as e:
        sys.stderr.write("[news] akshare stock_news_em 失败: %s\n" % e)
        return None
    out = []
    try:
        for _, row in df.iterrows():
            title = str(row.get("新闻标题", "") or "").strip()
            if not title:
                continue
            url = str(row.get("新闻链接", "") or row.get("新闻地址", "") or
                      row.get("url", "") or row.get("link", "") or "").strip()
            out.append({
                "title": title,
                "date": parse_date(str(row.get("发布时间", "") or "")),
                "source": str(row.get("文章来源", "") or "").strip(),
                "url": url,
            })
    except Exception as e:
        sys.stderr.write("[news] akshare 行解析失败: %s\n" % e)
        return None
    return out


def fetch_em_news_urllib(code, max_pages=8, page_size=100):
    """urllib 直连 EastMoney 搜索接口（akshare 不可用时的兜底，当前 akshare 同款端点）。

    端点 search-api-web.eastmoney.com/search/jsonp 返回最近个股新闻，
    字段：date / title / mediaName(来源) / url。分页累积至覆盖近 90 天或达到上限。
    """
    out = []
    cutoff90 = datetime.now() - timedelta(days=90)
    for page in range(1, max_pages + 1):
        param = json.dumps({
            "uid": "",
            "keyword": code,
            "type": ["cmsArticleWebOld"],
            "client": "web",
            "clientType": "web",
            "clientVersion": "lastest",
            "param": {
                "cmsArticleWebOld": {
                    "searchScope": "default",
                    "currentPage": page,
                    "pageSize": page_size,
                    "resultType": "detail",
                    "sort": "default",
                    "specificSites": ["stock"],
                }
            },
        }, ensure_ascii=False)
        url = ("https://search-api-web.eastmoney.com/search/jsonp?cb=jQuery&param="
               + urllib.parse.quote(param))
        try:
            req = urllib.request.Request(
                url, headers={"User-Agent": UA, "Referer": "https://so.eastmoney.com/"})
            resp = urllib.request.urlopen(req, timeout=20)
            raw = resp.read().decode("utf-8")
        except Exception as e:
            sys.stderr.write("[news] urllib 请求失败(p%d): %s\n" % (page, e))
            break
        try:
            body = raw[raw.find("(") + 1: raw.rfind(")")]
            data = json.loads(body)
            arr = (((data.get("result") or {}).get("cmsArticleWebOld")) or [])
        except Exception as e:
            sys.stderr.write("[news] urllib 解析失败(p%d): %s\n" % (page, e))
            break
        if not arr:
            break
        page_has_recent = False
        for it in arr:
            title = re.sub(r"<[^>]+>", "", str(it.get("title") or "")).strip()
            if not title:
                continue
            d = parse_date(str(it.get("date") or ""))
            src = str(it.get("mediaName") or it.get("source") or it.get("SOURCE") or "").strip()
            url = str(it.get("url") or it.get("link") or it.get("newsUrl") or "").strip()
            out.append({"title": title, "date": d, "source": src, "url": url})
            if d:
                try:
                    if datetime.strptime(d, "%Y-%m-%d") >= cutoff90:
                        page_has_recent = True
                except Exception:
                    pass
        # 整页都已早于 90 天，再多抓一页即可停止
        if not page_has_recent:
            break
    return out


def _norm_news_title(t):
    """归一新闻标题：去空白、转小写，用于去重判定。"""
    return re.sub(r"\s+", "", str(t or "")).lower()


def _dedup_news(news_list):
    """按（归一标题 + 日期）去重同条新闻（同源重复抓取 / akshare + urllib 叠加）。
    若两条同一 key，保留带 url 的版本（链接优先）。"""
    seen = {}
    out = []
    for n in news_list:
        key = (_norm_news_title(n.get("title")), n.get("date", ""))
        if key in seen:
            prev = seen[key]
            if not prev.get("url") and n.get("url"):
                prev["url"] = n["url"]
            continue
        seen[key] = n
        out.append(n)
    return out


def fetch_em_news(symbol, code):
    """统一入口：先 akshare，再用 urllib 兜底；合并两路结果并去重同条新闻。

    港股同样尝试（无数据则降级为空）。返回 [{title, date, source, url}]。
    """
    news = fetch_em_news_akshare(code) or []
    try:
        news2 = fetch_em_news_urllib(code)
        if news2:
            news = news + news2
    except Exception as e:
        sys.stderr.write("[news] urllib 兜底失败: %s\n" % e)
    return _dedup_news(news)


def compute_news_count(news_list):
    """统计近 7 / 30 / 90 / 365 天报道数（四桶），并输出去重后的新闻列表（含 url）。

    返回：
      {
        "counts": {"d7": N, "d30": N, "d90": N, "d365": N},
        "trend": "up"|"down"|"flat",   # 30天日均 vs 90天日均
        "items": [{"title", "url", "time", "source"}],   # 全部去重新闻（时间倒序，最多30条）
        "fetchedAt": "YYYY-MM-DD",
      }
    """
    now = datetime.now()
    cut7 = now - timedelta(days=7)
    cut30 = now - timedelta(days=30)
    cut90 = now - timedelta(days=90)
    cut365 = now - timedelta(days=365)
    buckets = {"d7": 0, "d30": 0, "d90": 0, "d365": 0}
    dated = []
    for n in news_list:
        d = n.get("date", "")
        if not d:
            continue
        try:
            dt = datetime.strptime(d, "%Y-%m-%d")
        except Exception:
            continue
        dated.append((d, n))
        if dt >= cut365:
            buckets["d365"] += 1
        if dt >= cut90:
            buckets["d90"] += 1
        if dt >= cut30:
            buckets["d30"] += 1
        if dt >= cut7:
            buckets["d7"] += 1
    # 趋势：30天日均 vs 90天日均（排除前30天区间）
    avg30 = buckets["d30"] / 30.0
    avg90 = (buckets["d90"] / 90.0) if buckets["d90"] > 0 else 0.0
    if avg90 <= 0:
        trend = "flat"
    elif avg30 > avg90 * 1.1:
        trend = "up"
    elif avg30 < avg90 * 0.9:
        trend = "down"
    else:
        trend = "flat"
    # 列表：全部去重后的新闻（按时间倒序，最多 30 条以控制体积）；含 url 与来源
    dated.sort(key=lambda x: x[0], reverse=True)
    items = [{
        "title": x[1].get("title", ""),
        "url": x[1].get("url", "") or "",
        "time": x[0],
        "source": x[1].get("source", "") or "",
    } for x in dated[:30]]
    return {
        "counts": buckets,
        "trend": trend,
        "items": items,
        "fetchedAt": now.strftime("%Y-%m-%d"),
    }


# --------------------------------------------------------------------------- #
# 写回 js/news_count.js（原子写 + 保留其它 symbol，对齐 research_reports 契约）
# --------------------------------------------------------------------------- #
def load_existing(path):
    if not os.path.exists(path):
        return {"meta": {}, "bySymbol": {}}
    try:
        with open(path, "r", encoding="utf-8") as f:
            text = f.read()
        i = text.find("const NEWS_COUNT")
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
    meta.setdefault("source", "EastMoney 新闻搜索")
    # coverage 统计
    by_symbol = data.get("bySymbol", {})
    total = len(by_symbol)
    with_data = 0
    empty = 0
    for sym, entry in by_symbol.items():
        cnt = (entry or {}).get("counts", {}) or {}
        tot = cnt.get("d365") or cnt.get("d90") or 0
        if not entry or not cnt or tot == 0:
            empty += 1
        else:
            with_data += 1
    meta["total"] = total
    meta["withData"] = with_data
    meta["empty"] = empty
    return ("// ============= 新闻量数据层（由 fetch_news_count.py 自动生成，前端只读） =============\n"
            "// 数据来源：EastMoney 新闻搜索（akshare / urllib 直连）。仅聚合量，不区分正负面。\n"
            "const NEWS_COUNT = " + json.dumps(data, ensure_ascii=False, indent=2) + ";\n")


def write_news(symbol, entry, path):
    data = load_existing(path)
    data.setdefault("bySymbol", {})[symbol] = entry
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(render_js(data))
    os.replace(tmp, path)


# --------------------------------------------------------------------------- #
# 单只处理
# --------------------------------------------------------------------------- #
def process_one(symbol, name):
    code = symbol.split(".")[0]  # 002594 / 09988
    sys.stderr.write("[news] %s (%s) code=%s\n" % (name or symbol, symbol, code))
    news = fetch_em_news(symbol, code)
    entry = compute_news_count(news)
    entry["initialized"] = True
    c = entry.get("counts", {})
    entry["empty"] = ((c.get("d30") or 0) == 0 and (c.get("d90") or 0) == 0)
    sys.stderr.write("[news]   counts d7=%d d30=%d d90=%d d365=%d trend=%s items=%d\n" %
                     (c.get("d7", 0), c.get("d30", 0), c.get("d90", 0), c.get("d365", 0),
                      entry["trend"], len(entry.get("items", []))))
    return entry


def main():
    ap = argparse.ArgumentParser(description="新闻量抓取（EastMoney -> js/news_count.js）")
    ap.add_argument("symbol", nargs="?", default="", help="股票代码（如 002594.SZ）")
    ap.add_argument("name", nargs="?", default="", help="股票名称（如 比亚迪）")
    ap.add_argument("--all", action="store_true", help="遍历 real_data.js + extra_stocks.js 全部自选股")
    args = ap.parse_args()

    if args.all:
        stocks = load_stock_list()
        sys.stderr.write("[news] --all: %d 只股票\n" % len(stocks))
        processed = []
        for sym, nm in stocks:
            try:
                entry = process_one(sym, nm)
                write_news(sym, entry, OUT_PATH)
                # T8 schema: 四桶位于 entry.counts.{d7,d30,d90,d365}
                processed.append((sym, entry.get("counts", {}).get("d90", 0)))
            except SystemExit:
                raise
            except Exception as e:
                sys.stderr.write("[warn] %s 失败: %s\n" % (sym, e))
        print(json.dumps({
            "ok": True, "mode": "all", "count": len(processed),
            "symbols": [{"symbol": s, "d90": c} for s, c in processed],
        }, ensure_ascii=False))
        return

    if not args.symbol or not args.name:
        sys.stderr.write("用法: python fetch_news_count.py <code.symbol> <名称>  |  --all\n")
        sys.exit(1)

    entry = process_one(args.symbol, args.name)
    write_news(args.symbol, entry, OUT_PATH)
    # 单只：向 stdout 输出该 symbol 的数据，供 data_server.py 捕获回传前端
    print(json.dumps({"symbol": args.symbol, "data": entry}, ensure_ascii=False))


if __name__ == "__main__":
    main()
