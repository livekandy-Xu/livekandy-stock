# -*- coding: utf-8 -*-
"""
fetch_data.py — StockInsight 数据层预拉取脚本（v1.1 数据源接入）

职责：
  解析 real_data.js 取出 14 只股票清单（symbol / market / code / name），
  按市场分流拉取真实数据并生成静态缓存文件：
    - data_cache.js   （window.STOCK_DATA_CACHE = {...}，前端 <script> 顺序加载）
    - fetch_log.json  （每只 × 每维度 状态/命中/耗时，便于核查）

数据源（全部 zero-key 公开 HTTP 接口，复用 a-stock-data SKILL V3.2.1 已验证端点）：
  A股：新浪财报三表(lrb/fzb/llb) → 百度行业/概念 → 东财资金流(fflow) → 东财行情K线(成交量) → 东财新闻
  港股：仅东财新闻（其余维度源不支持 → 置 null）

工程约束：
  - 仅使用标准库（urllib/ssl/json/re/...），避免 requests 安装问题（与已验证探测脚本一致）。
  - 东财所有接口统一串行入口 em_get()，内置 ≥1s + 随机抖动(0.3–0.8s) 限流，禁并发（防封）。
  - 每个维度独立 try/except：失败 → 该维度置 null/[] + 记日志，整只继续，绝不中断整体。

运行：python fetch_data.py   （建议用 managed python：
  C:/Users/honor/.workbuddy/binaries/python/versions/3.13.12/python.exe fetch_data.py）
"""

import os
import re
import json
import time
import random
import datetime
import threading
import urllib.parse
import urllib.request
import urllib.error
import ssl

# ===================== 基础配置 =====================
PROJECT_DIR = os.path.dirname(os.path.abspath(__file__))

# 新浪 source 码（采用 a-stock-data SKILL V3.2.1 验证值，非 PRD 旧值 zcbf/xjll）
SOURCE_MAP = {"lrb": "lrb", "fzb": "fzb", "llb": "llb"}

KEEP_PERIODS = 4      # 财报三表保留最近 4 期（请求 num=8 留余量）
NEWS_COUNT = 20       # 新闻条数
FFLOW_DAYS = 60       # 资金流交易日
VOL_DAYS = 60         # 成交量交易日

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")

# 东财统一串行限流参数
EM_MIN_INTERVAL = 1.0  # 基础间隔（秒）

# 端点
URL_SINA_REPORT = "https://quotes.sina.cn/cn/api/openapi.php/CompanyFinanceService.getFinanceReport2022"
URL_BAIDU_BLOCK = "https://finance.pae.baidu.com/api/getrelatedblock"
URL_EM_FFLOW = "https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get"
URL_EM_KLINE = "https://push2his.eastmoney.com/api/qt/stock/kline/get"
URL_EM_NEWS = "https://search-api-web.eastmoney.com/search/jsonp"

# ===================== SSL 上下文（默认 + 兜底不校验） =====================
try:
    _DEFAULT_CTX = ssl.create_default_context()
except Exception:
    _DEFAULT_CTX = None
_UNVERIFIED_CTX = ssl._create_unverified_context()

# ===================== 东财串行锁 + 调用计数 =====================
_EM_LOCK = threading.Lock()
_EM_LAST = [0.0]
_EM_CALLS = [0]


# ===================== 底层 HTTP（urllib，仅标准库） =====================
def raw_get(url, params=None, headers=None, timeout=15, retries=4):
    """urllib GET，返回解码后的文本。

    - SSL/证书错误：切换不校验上下文重试。
    - 连接被重置/超时等可重试错误：最多重试 retries 次，指数退避（0.6s 起，上限 3s）。
      东财 push2his 偶发 'Remote end closed connection without response'，重试通常可恢复。
    """
    full = url
    if params:
        sep = "&" if "?" in url else "?"
        full = url + sep + urllib.parse.urlencode(params)
    req = urllib.request.Request(full, headers=headers or {})
    last_err = None
    delay = 0.6
    for attempt in range(retries):
        ctx = _DEFAULT_CTX if (attempt % 2 == 0) else _UNVERIFIED_CTX
        try:
            with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
                return resp.read().decode("utf-8", errors="replace")
        except Exception as e:  # noqa: BLE001
            last_err = e
            msg = str(e).lower()
            # SSL/证书错误：切换上下文即可，无需退避重试
            if "ssl" in msg or "certificate" in msg or "cert" in msg:
                continue
            # 其它错误（连接重置/超时）：退避后重试
            if attempt < retries - 1:
                time.sleep(delay)
                delay = min(delay * 2, 3.0)
                continue
            break
    raise last_err


# ===================== 限流封装 =====================
def em_get(url, params=None, headers=None, timeout=15):
    """东财统一串行入口：内置限流 + 复用思路（单连接顺序请求即自然复用 TCP），UA/Referer 伪装。"""
    with _EM_LOCK:
        gap = time.time() - _EM_LAST[0]
        need = EM_MIN_INTERVAL + random.uniform(0.3, 0.8)  # 净间隔 1.3–1.8s
        if gap < need:
            time.sleep(need - gap)
        text = raw_get(url, params, headers, timeout)
        _EM_LAST[0] = time.time()
        _EM_CALLS[0] += 1
        return text


def sina_get(url, params=None, headers=None, timeout=15):
    """新浪轻量节流（低风险，非东财，建议间隔即可）。"""
    time.sleep(random.uniform(0.3, 0.6))
    return raw_get(url, params, headers, timeout)


def baidu_get(url, params=None, headers=None, timeout=15):
    """百度轻量节流。"""
    time.sleep(random.uniform(0.2, 0.4))
    return raw_get(url, params, headers, timeout)


# ===================== 数值解析工具 =====================
def to_float(v):
    """宽容地将新浪/东财返回的原始数值字符串转为 float；缺失/非法 → None。"""
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v)
    s = str(v).strip().replace(",", "").replace("%", "")
    if s in ("", "--", "-", "N/A", "None", "null", "NaN"):
        return None
    try:
        return float(s)
    except ValueError:
        return None


def pick(items, keys):
    """从 {item_title: item_value} 中按候选键顺序取第一个非空数值。"""
    for k in keys:
        if k in items and items[k] not in (None, ""):
            val = to_float(items[k])
            if val is not None:
                return val
    return None


def fmt_period(period):
    """'20260331' -> '2026-03-31'。"""
    s = str(period)
    if len(s) == 8 and s.isdigit():
        return f"{s[0:4]}-{s[4:6]}-{s[6:8]}"
    return s


def normalize_news_time(raw):
    """新闻时间统一为 YYYY-MM-DD HH:mm（决策⑧）。"""
    if raw is None:
        return ""
    s = str(raw).strip()
    if s.isdigit() and len(s) >= 13:
        try:
            return datetime.datetime.fromtimestamp(int(s[:13]) / 1000).strftime("%Y-%m-%d %H:%M")
        except Exception:
            return s
    if len(s) >= 16 and " " in s:
        return s[:16]
    if len(s) >= 10:
        return s[:10] + " 00:00"
    return s


# ===================== 解析 real_data.js（单一事实源） =====================
def load_stocks():
    """复用 fetch_financials.py 的解析技巧：去行注释 + 去前缀 + 去尾分号 → json。"""
    path = os.path.join(PROJECT_DIR, "real_data.js")
    with open(path, "r", encoding="utf-8") as f:
        content = f.read()
    json_str = re.sub(r"^\s*//.+\n", "", content, flags=re.MULTILINE)
    json_str = json_str.replace("const REAL_STOCK_DATA = ", "", 1).rstrip().rstrip(";")
    return json.loads(json_str)


# ===================== 新浪财报三表 =====================
def parse_statement(source, period, items):
    """按 source + 科目映射，把一期的行项 dict 转成规范化记录。"""
    rec = {"报告期": fmt_period(period)}
    if source == "lrb":  # 利润表
        rev = pick(items, ["营业总收入", "营业收入"])
        cost = pick(items, ["营业成本", "营业总成本"])
        net = pick(items, ["归属于母公司所有者的净利润", "净利润"])
        gross = None
        if rev is not None and cost is not None and rev != 0:
            gross = round((rev - cost) / rev * 100, 2)
        roe = pick(items, ["加权平均净资产收益率", "净资产收益率"])
        rec["营业总收入"] = rev
        rec["净利润"] = net
        rec["毛利率"] = gross
        rec["ROE"] = roe
    elif source == "fzb":  # 资产负债表
        assets = pick(items, ["资产总计"])
        liab = pick(items, ["负债合计"])
        equity = pick(items, ["归属于母公司所有者权益合计", "所有者权益合计"])
        debt_ratio = None
        if assets is not None and liab is not None and assets != 0:
            debt_ratio = round(liab / assets * 100, 2)
        rec["资产总计"] = assets
        rec["负债合计"] = liab
        rec["负债率"] = debt_ratio
        rec["归母净资产"] = equity
    elif source == "llb":  # 现金流量表
        rec["经营现金流净额"] = pick(items, ["经营活动产生的现金流量净额"])
        rec["投资现金流净额"] = pick(items, ["投资活动产生的现金流量净额"])
        rec["筹资现金流净额"] = pick(items, ["筹资活动产生的现金流量净额"])
    return rec


def sina_report(code, source):
    """新浪财报单表：取最近 KEEP_PERIODS 期，返回记录列表（失败 → None）。"""
    prefix = "sh" if code[0] in "69" else "sz"
    params = {
        "paperCode": prefix + code,
        "source": SOURCE_MAP.get(source, source),
        "type": "0",
        "page": "1",
        "num": "8",
    }
    headers = {"User-Agent": UA}
    d = json.loads(sina_get(URL_SINA_REPORT, params, headers))
    rl = (d.get("result") or {}).get("data") or {}
    rl = rl.get("report_list") or {}
    if not rl:
        return None
    rows = []
    for period in sorted(rl.keys(), reverse=True)[:KEEP_PERIODS]:
        obj = rl[period]
        data = obj.get("data") if isinstance(obj, dict) else obj
        if not isinstance(data, list):
            data = []
        items = {}
        for it in data:
            if isinstance(it, dict) and it.get("item_title"):
                items[it.get("item_title")] = it.get("item_value")
        rows.append(parse_statement(source, period, items))
    return rows or None


def fetch_financials(code):
    """A股财报三表：income/balance/cashflow；任一有值则组装对象，全空 → None。"""
    income = sina_report(code, "lrb")
    balance = sina_report(code, "fzb")
    cashflow = sina_report(code, "llb")
    if income is None and balance is None and cashflow is None:
        return None
    return {
        "income": income or [],
        "balance": balance or [],
        "cashflow": cashflow or [],
    }


# ===================== 百度行业 / 概念 =====================
def baidu_industry(code):
    """百度股市通板块归属：tags(行业) + concept(概念)；未命中 → None。"""
    url = f"{URL_BAIDU_BLOCK}?code={code}&market=ab&typeCode=all&finClientType=pc"
    headers = {
        "Host": "finance.pae.baidu.com",
        "User-Agent": UA,
        "Accept": "application/vnd.finance-web.v1+json",
        "Origin": "https://gushitong.baidu.com",
        "Referer": "https://gushitong.baidu.com/",
    }
    d = json.loads(baidu_get(url, None, headers))
    if str(d.get("ResultCode", -1)) != "0":
        raise RuntimeError("百度PAE错误 ResultCode=%s" % d.get("ResultCode"))
    tags, concept = [], []
    for blk in (d.get("Result") or []):
        if not isinstance(blk, dict):
            continue
        items = blk.get("list") or []
        t = blk.get("type") or ""
        if "行业" in t:
            tags += [it.get("name") for it in items if isinstance(it, dict) and it.get("name")]
        elif "概念" in t:
            concept += [it.get("name") for it in items if isinstance(it, dict) and it.get("name")]
    if not tags and not concept:
        return None
    return {"tags": tags, "concept": concept}


# ===================== 东财资金流（fflow） =====================
def em_fflow(code, market):
    """东财资金流 daykline：数组形态 capital_flow。失败/空 → None。"""
    secid = ("1" if market == "sh" else "0") + "." + code
    params = {
        "lmt": FFLOW_DAYS, "klt": 101, "secid": secid,
        "fields1": "f1,f2,f3,f4,f5",
        "fields2": "f51,f52,f53,f54,f55,f56",
        "ut": ".news-time",
    }
    headers = {
        "User-Agent": UA,
        "Referer": "https://quote.eastmoney.com/",
        "Origin": "https://quote.eastmoney.com",
    }
    d = json.loads(em_get(URL_EM_FFLOW, params, headers))
    kl = (d.get("data") or {}).get("klines") or []
    if not kl:
        return None
    dates, main_net, super_l, big, mid, small = [], [], [], [], [], []
    for line in kl:
        p = line.split(",")
        if len(p) < 6:
            continue
        dates.append(p[0])
        main_net.append(to_float(p[1]))
        super_l.append(to_float(p[5]))
        big.append(to_float(p[4]))
        mid.append(to_float(p[3]))
        small.append(to_float(p[2]))
    if not dates:
        return None
    return {
        "dates": dates, "main_net": main_net, "super": super_l, "big": big,
        "mid": mid, "small": small, "last_date": dates[-1],
    }


# ===================== 东财行情 K 线（成交量） =====================
def em_kline_vol(code, market):
    """东财行情 day-kline 取 f56=成交量(手)：volumes=[{date,vol}]。失败/空 → None。

    注：fflow daykline 不含成交量，故成交量独立走行情 kline 端点（决策②）。
    """
    secid = ("1" if market == "sh" else "0") + "." + code
    params = {
        "lmt": VOL_DAYS, "klt": 101, "secid": secid,
        "fks": "1", "fqt": "1", "end": "20500101",
        "fields1": "f1,f2,f3,f4,f5",
        "fields2": "f51,f52,f53,f54,f55,f56,f57",
    }
    headers = {
        "User-Agent": UA,
        "Referer": "https://quote.eastmoney.com/",
        "Origin": "https://quote.eastmoney.com",
    }
    d = json.loads(em_get(URL_EM_KLINE, params, headers))
    kl = (d.get("data") or {}).get("klines") or []
    out = []
    for line in kl:
        p = line.split(",")
        if len(p) < 6:
            continue
        out.append({"date": p[0], "vol": to_float(p[5])})  # f56 = 成交量(手)
    return out or None


# ===================== 东财新闻 =====================
def _extract_news_list(d):
    """兼容多种返回结构：直接列表 / result.cmsArticleWebOld / d.result.cmsArticleWebOld。"""
    r = d.get("result")
    if isinstance(r, list):
        return r
    if isinstance(r, dict) and "cmsArticleWebOld" in r:
        return r.get("cmsArticleWebOld") or []
    dd = d.get("d")
    if isinstance(dd, dict):
        rr = dd.get("result")
        if isinstance(rr, dict) and "cmsArticleWebOld" in rr:
            return rr.get("cmsArticleWebOld") or []
    if "cmsArticleWebOld" in d:
        return d.get("cmsArticleWebOld") or []
    return []


def em_news(code):
    """东财个股新闻（JSONP）。返回最多 NEWS_COUNT 条；命中 0 或异常 → []（非 null）。"""
    inner = {
        "uid": "",
        "keyword": code,
        "type": ["cmsArticleWebOld"],
        "client": "web",
        "clientType": "web",
        "clientVersion": "curr",
        "param": {
            "cmsArticleWebOld": {
                "searchScope": "default", "sort": "default",
                "pageIndex": 1, "pageSize": NEWS_COUNT, "preTag": "", "postTag": "",
            }
        },
    }
    cb = "jsonp_" + str(int(time.time() * 1000))
    params = {"cb": cb, "param": json.dumps(inner, ensure_ascii=False)}
    headers = {"User-Agent": UA, "Referer": "https://so.eastmoney.com/"}
    text = em_get(URL_EM_NEWS, params, headers)
    text = text.strip()
    if text.startswith(cb + "("):
        text = text[len(cb) + 1:]
        if text.endswith(")"):
            text = text[:-1]
    d = json.loads(text)
    arts = _extract_news_list(d)
    out = []
    for a in arts[:NEWS_COUNT]:
        if not isinstance(a, dict):
            continue
        out.append({
            "title": re.sub(r"<[^>]+>", "", a.get("title", "") or "").strip(),
            "source": a.get("mediaName") or a.get("source") or "",
            "time": normalize_news_time(a.get("date")),
            "url": a.get("url") or "",
            "sentiment": "中性",  # 决策⑦：本次不计算情感
        })
    return out  # 可能为 []，但绝不返回 None


# ===================== 维度级安全包装（降级核心） =====================
def safe_run(fn, *args, log_key, stock_log, default=None):
    """执行单维度拉取；异常 → default（通常 None，新闻为 []）+ 记日志，绝不中断整体。"""
    t0 = time.time()
    try:
        val = fn(*args)
        if log_key == "news":
            meta = {"status": "ok", "count": len(val) if isinstance(val, list) else 0}
        elif log_key == "financials":
            periods = len(val["income"]) if val and val.get("income") else 0
            meta = {"status": "ok", "periods": periods}
        elif log_key == "industry":
            meta = {"status": "ok",
                    "tags": len(val["tags"]) if val else 0,
                    "concept": len(val["concept"]) if val else 0}
        elif log_key == "capital_flow":
            meta = {"status": "ok", "days": len(val["dates"]) if val else 0}
        elif log_key == "volumes":
            meta = {"status": "ok", "days": len(val) if val else 0}
        else:
            meta = {"status": "ok"}
        meta["elapsed_s"] = round(time.time() - t0, 2)
        stock_log[log_key] = meta
        return val
    except Exception as e:  # noqa: BLE001
        stock_log[log_key] = {
            "status": "fail",
            "error": str(e)[:200],
            "elapsed_s": round(time.time() - t0, 2),
        }
        return default


# ===================== 主流程 =====================
def main():
    stocks = load_stocks()
    print("=" * 60)
    print("StockInsight 数据层预拉取：共 %d 只" % len(stocks))
    print("=" * 60)

    cache = {}
    log = {
        "generated_at": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "total_em_calls": 0,
        "total_elapsed_s": 0.0,
        "stocks": {},
    }
    t0 = time.time()

    for idx, s in enumerate(stocks, 1):
        symbol = s.get("symbol", "")
        market = (s.get("market") or "").lower()
        code = symbol.split(".")[0] if symbol else ""
        name = s.get("name", symbol)
        if not code:
            print("[%d] 跳过：无 code (%s)" % (idx, symbol))
            continue

        entry = {"symbol": symbol, "market": market}
        stock_log = {"market": market, "name": name}
        print("\n[%d/%d] %s (%s) market=%s" % (idx, len(stocks), name, symbol, market))

        if market == "hk":
            # 港股：财报/行业/资金流/成交量源不支持 → null；仅新闻尽力
            for dim in ("financials", "industry", "capital_flow", "volumes"):
                entry[dim] = None
                stock_log[dim] = {"status": "skipped"}
            news = safe_run(em_news, code, log_key="news", stock_log=stock_log, default=[])
            entry["news"] = news if news is not None else []
        else:
            # A股：财报 → 行业 → 资金流 → 成交量 → 新闻
            fin = safe_run(fetch_financials, code, log_key="financials", stock_log=stock_log)
            entry["financials"] = fin

            ind = safe_run(baidu_industry, code, log_key="industry", stock_log=stock_log)
            entry["industry"] = ind

            cf = safe_run(em_fflow, code, market, log_key="capital_flow", stock_log=stock_log)
            entry["capital_flow"] = cf

            vols = safe_run(em_kline_vol, code, market, log_key="volumes", stock_log=stock_log)
            entry["volumes"] = vols

            news = safe_run(em_news, code, log_key="news", stock_log=stock_log, default=[])
            entry["news"] = news if news is not None else []

        cache[symbol] = entry
        log["stocks"][symbol] = stock_log

    log["total_elapsed_s"] = round(time.time() - t0, 2)
    log["total_em_calls"] = _EM_CALLS[0]

    write_data_cache(cache)
    write_log(log)
    print("\n" + "=" * 60)
    print("完成：data_cache.js / fetch_log.json 已生成")
    print("东财调用次数=%d，总耗时=%.1fs" % (_EM_CALLS[0], log["total_elapsed_s"]))
    print("=" * 60)


def write_data_cache(cache):
    path = os.path.join(PROJECT_DIR, "data_cache.js")
    with open(path, "w", encoding="utf-8") as f:
        f.write("window.STOCK_DATA_CACHE = ")
        f.write(json.dumps(cache, ensure_ascii=False, indent=2))
        f.write(";\n")


def write_log(log):
    path = os.path.join(PROJECT_DIR, "fetch_log.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(log, f, ensure_ascii=False, indent=2)


if __name__ == "__main__":
    main()
