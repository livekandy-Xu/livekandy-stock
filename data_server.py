#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""StockInsightNote Data Server - serves static files + data fetch API.
Usage: python data_server.py [port]
Default port: 8090
"""
import sys
import os
# Force UTF-8 encoding on Windows
if sys.platform == 'win32':
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')

import http.server
import json
import re
import subprocess
import threading
import urllib.parse
import urllib.request
import time
import math
from datetime import datetime, timedelta

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8090
ROOT = os.path.dirname(os.path.abspath(__file__))
# 用户本地数据（行情/买卖价/完整数据/笔记等）的磁盘落盘点。
# 由前端在每次变更时 POST 覆盖；即使页面以 file:// 双击打开，只要后端在运行，
# 数据就存到这里、跨浏览器重启保留。该文件不入库（见 .gitignore）。
USER_DATA_FILE = os.path.join(ROOT, "user_data.json")

# 让后端自带 akshare 路径：即便用系统 python 运行 data_server.py，
# 也能从项目内的 py-backend/.venv 找到 akshare（用于抓取财报六关指标）。
_VENV_SP = os.path.join(ROOT, "py-backend", ".venv", "Lib", "site-packages")
if os.path.isdir(_VENV_SP) and _VENV_SP not in sys.path:
    sys.path.insert(0, _VENV_SP)

# 系统 Python 3.12（已安装 akshare）。akshare 依赖的抓取脚本（fetch_margin / fetch_news_count）
# 必须用它运行；其余（fetch_research_reports 依赖 NeoData 技能）沿用启动本进程的 python。
SYSTEM_PYTHON = r"C:\Users\honor\AppData\Local\Programs\Python\Python312\python.exe"


def _akshare_python():
    """返回运行 akshare 依赖脚本所用的 python；系统 Python 缺失时回退到当前 python。"""
    if os.path.isfile(SYSTEM_PYTHON):
        return SYSTEM_PYTHON
    return sys.executable or "python"


# ============== Data Fetch Functions ==============

def fetch_quote(market, code):
    """Fetch real-time quote from Tencent Finance"""
    url = f"https://qt.gtimg.cn/q={market}{code}"
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    resp = urllib.request.urlopen(req, timeout=15)
    raw = resp.read().decode("gbk", errors="replace")
    values = raw.strip().split('="')[1].strip('";').split("~")

    price = float(values[3]) if values[3] else 0
    prev_close = float(values[4]) if values[4] else 0

    if market != "hk":
        pe_ttm = float(values[39]) if len(values) > 39 and values[39] else 0
        total_mc = float(values[45]) if len(values) > 45 and values[45] else 0
        pb = float(values[46]) if len(values) > 46 and values[46] else 0
    else:
        pe_ttm = float(values[39]) if len(values) > 39 and values[39] else 0
        total_mc = float(values[44]) if len(values) > 44 and values[44] else 0
        pb = 0

    total_shares = round(total_mc / price, 4) if price > 0 else 0
    eps_ttm = round(price / pe_ttm, 4) if pe_ttm > 0 else 0

    return {
        "current_price": price,
        "prev_close": prev_close,
        "pe_ttm": pe_ttm,
        "pb": pb,
        "total_market_cap_yi": total_mc,
        "total_shares_yi": total_shares,
        "eps_ttm": eps_ttm,
    }


def fetch_dividends_sina(code):
    """Fetch A-share dividends from Sina Finance.
    表格列序：公告日期 | 送股(股) | 转增(股) | 派息(税前)(元)[每10股] | 进度 | 除权除息日 | 股权登记日 | ...
    派息(税前)(元) 为「每10股」金额，需 /10 得到每股股息(dps)。
    修复：旧实现遍历单元格找纯数字，先遇 送股=0（不满足 >0）、再遇 派息=280.242（不满足 <100），
    两头都不中导致所有 A 股分红返回 0 条。现直接定位第 4 列(派息)并 /10。"""
    url = f"https://vip.stock.finance.sina.com.cn/corp/go.php/vISSUE_ShareBonus/stockid/{code}/type/0.phtml"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        resp = urllib.request.urlopen(req, timeout=20)
        text = resp.read().decode("gbk", errors="replace")

        dividends = []
        all_rows = re.findall(r'<tr[^>]*>(.*?)</tr>', text, re.DOTALL)
        for row_html in all_rows:
            cells = re.findall(r'<td[^>]*>(.*?)</td>', row_html, re.DOTALL)
            if len(cells) < 4:
                continue
            date_match = re.search(r'(\d{4}-\d{2}-\d{2})', cells[0])
            if not date_match:
                continue
            date_str = date_match.group(1)
            year = int(date_str[:4])
            # 第 4 列(index 3) = 派息(税前)(元)，为每10股金额
            bonus_cell = re.sub(r'<[^>]+>', '', cells[3]).strip()
            m = re.search(r'([\d.]+)', bonus_cell)
            if not m:
                continue
            try:
                per10 = float(m.group(1))
            except ValueError:
                continue
            dps = round(per10 / 10.0, 4)
            if dps <= 0:
                continue
            dividends.append({
                "date": date_str,
                "dps": dps,
                "year": year,
            })

        dividends.sort(key=lambda x: x["date"], reverse=True)
        return dividends
    except Exception as e:
        print(f"  Sina dividend error: {e}")
        return []


def fetch_prices_chunked(market, code):
    """Fetch 5+ years of daily K-line data in chunks"""
    chunks = [
        ("2019-01-01", "2021-06-30"),
        ("2021-07-01", "2023-12-31"),
        ("2024-01-01", "2026-12-31"),
    ]

    all_prices = []
    prefix = market if market != "hk" else "hk"

    for start, end in chunks:
        url = f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param={prefix}{code},day,{start},{end},640,qfq"
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            resp = urllib.request.urlopen(req, timeout=20)
            raw_bytes = resp.read()
            try:
                data = json.loads(raw_bytes.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                data = json.loads(raw_bytes.decode("gbk", errors="replace"))
            key = f"{prefix}{code}"
            if key in data.get("data", {}):
                kline = data["data"][key].get("qfqday") or data["data"][key].get("day") or []
                raw   = data["data"][key].get("day") or kline
                for i, row in enumerate(kline):
                    # 成交量（手/股）：东财日K row[5]；缺失时置 None，前端量比降级。
                    vol = None
                    try:
                        if len(row) > 5 and row[5] not in (None, ""):
                            vol = round(float(row[5]), 2)
                    except (ValueError, TypeError):
                        vol = None
                    all_prices.append({
                        "date": row[0],
                        "open": round(float(row[1]), 2),
                        "close": round(float(row[2]), 2),
                        "high": round(float(row[3]), 2),
                        "low": round(float(row[4]), 2),
                        "vol": vol,
                        "raw_close": round(float(raw[i][2]), 2) if i < len(raw) else round(float(row[2]), 2),
                    })
            time.sleep(0.3)
        except Exception as e:
            print(f"  K-line chunk error {start}-{end}: {e}")

    # Remove duplicates, sort
    seen = set()
    unique = []
    for p in all_prices:
        if p["date"] not in seen:
            seen.add(p["date"])
            unique.append(p)
    unique.sort(key=lambda x: x["date"])
    return unique


def calc_ttm_dividends(dividends):
    """Calculate trailing 12 months DPS"""
    cutoff = datetime.now() - timedelta(days=365)
    ttm_dps = 0.0
    for d in dividends:
        try:
            d_date = datetime.strptime(d["date"], "%Y-%m-%d")
            if d_date > cutoff:
                ttm_dps += d["dps"]
        except Exception:
            pass
    return round(ttm_dps, 4)


def fetch_financials(market, code, hk_ind=None, max_div_year=None):
    """抓取年度财报（营收/净利）与六关指标，返回 {annual_financials, sixgate} 或 None。
    依赖 akshare（项目 venv 已装）。失败时返回 None，不影响 K线/分红刷新。
    hk_ind: 复用 fetch_stock_full_data 已抓取过的港股指标，避免重复请求触发限流。
    max_div_year: 分红列表里的最大财年，用作年报年份（避免依赖易限流的报表接口）。"""
    if market == "hk":
        return fetch_financials_hk(code, hk_ind, max_div_year)
    try:
        import akshare as ak
    except Exception as e:
        print(f"  akshare 不可用，跳过财报: {e}")
        return None
    sym_ak = ("sh" if market == "sh" else "sz") + code
    try:
        df = ak.stock_financial_abstract(symbol=sym_ak)
    except Exception as e:
        print(f"  财报抓取失败: {e}")
        return None
    try:
        import math
        periods = [c for c in df.columns if c not in ("选项", "指标")]
        data = {}
        for _, row in df.iterrows():
            ind = row["指标"]
            for p in periods:
                v = row[p]
                try:
                    if v is not None and not (isinstance(v, float) and math.isnan(v)):
                        data.setdefault(p, {})[ind] = float(v)
                except Exception:
                    pass
        annual = sorted([p for p in data if p.endswith("1231")])
        if not annual:
            return None
        years = annual[-5:]                      # 由 -3 改为 -5（匹配分红表需求）
        af = {}
        for p in years:
            yr = p[:4]
            d = data[p]
            rev = d.get("营业总收入")
            prof = d.get("归母净利润")
            eps = d.get("基本每股收益")          # 新增：年度基本每股收益（元）
            if rev and prof:
                af[yr] = {
                    "revenue": round(rev / 1e8, 2),
                    "profit": round(prof / 1e8, 2),
                    "eps": round(eps, 4) if (eps is not None and not (isinstance(eps, float) and math.isnan(eps))) else None,
                }
        lp = annual[-1]
        ld = data[lp]

        def g(name):
            v = ld.get(name)
            return round(v, 2) if isinstance(v, (int, float)) and not (isinstance(v, float) and math.isnan(v)) else None

        six = {
            "gross_margin": g("毛利率"),
            "net_margin": g("销售净利率"),
            "revenue_growth": g("营业总收入增长率"),
            "profit_growth": g("归属母公司净利润增长率"),
            "debt_ratio": g("资产负债率"),
            "roe": g("净资产收益率(ROE)"),
            "ocf_to_profit": g("经营活动净现金/归属母公司的净利润"),
            "fetched_period": lp,
        }
        return {"annual_financials": af, "sixgate": six}
    except Exception as e:
        print(f"  财报解析失败: {e}")
        return None


def fetch_financials_hk(code, ind=None, max_div_year=None):
    """港股年报（多年份营收/净利/EPS）+ 六关指标，来自 akshare。
    主源：stock_financial_hk_analysis_indicator_em（含 2017 起多年份，营收/净利/EPS/成长/毛利/净利/ROE/负债率/OCF）。
    回退：stock_hk_financial_indicator_em（仅最新一期 TTM）。ind 为已抓取指标，主源失败时回退用，避免重复请求。
    返回 {annual_financials, sixgate} 或 None。"""
    # —— 主源：多年份分析指标（营收/净利/EPS + 六关，覆盖最近 5 个财年） —— #
    try:
        import akshare as ak
        import math
        adf = ak.stock_financial_hk_analysis_indicator_em(symbol=code)
        if adf is not None and len(adf):
            adf = adf.copy()
            adf["_yr"] = adf["REPORT_DATE"].apply(lambda x: str(x)[:4])
            adf = adf[adf["_yr"].str.isdigit()]
            adf = adf.sort_values("REPORT_DATE")
            if len(adf):
                keep = adf["_yr"].tolist()[-5:]
                af = {}
                for _, row in adf[adf["_yr"].isin(keep)].iterrows():
                    def anum(col):
                        v = row.get(col)
                        try:
                            if v is None or (isinstance(v, float) and math.isnan(v)):
                                return None
                            return float(v)
                        except Exception:
                            return None
                    rev = anum("OPERATE_INCOME")
                    prof = anum("HOLDER_PROFIT")
                    eps = anum("BASIC_EPS")
                    af[row["_yr"]] = {
                        "revenue": round(rev / 1e8, 2) if rev is not None else None,
                        "profit": round(prof / 1e8, 2) if prof is not None else None,
                        "eps": round(eps, 4) if eps is not None else None,
                    }
                last = adf.iloc[-1]
                def ag(name):
                    v = last.get(name)
                    try:
                        if v is None or (isinstance(v, float) and math.isnan(v)):
                            return None
                        return round(float(v), 2)
                    except Exception:
                        return None
                ocf_ps = ag("PER_NETCASH_OPERATE")
                eps_last = ag("BASIC_EPS")
                ocf_to_profit = None
                if ocf_ps is not None and eps_last:
                    try:
                        ocf_to_profit = round(ocf_ps / eps_last, 2)
                    except Exception:
                        pass
                six = {
                    "gross_margin": ag("GROSS_PROFIT_RATIO"),
                    "net_margin": ag("NET_PROFIT_RATIO"),
                    "revenue_growth": ag("OPERATE_INCOME_YOY"),
                    "profit_growth": ag("HOLDER_PROFIT_YOY"),
                    "debt_ratio": ag("DEBT_ASSET_RATIO"),
                    "roe": ag("ROE_AVG"),
                    "ocf_to_profit": ocf_to_profit,
                    "fetched_period": last["_yr"],
                }
                if af or six.get("roe") is not None:
                    return {"annual_financials": af or None, "sixgate": six}
    except Exception as e:
        print(f"  HK analysis-indicator error: {e}")

    # —— 回退：仅最新一期（ind 或再抓一次） —— #
    try:
        import akshare as ak
        if ind is None:
            ind = fetch_hk_indicators(code) or {}

        # 最新财年：优先用分红列表最大财年；缺失时退回当前年-1（港股多为12月年终）
        af = {}
        latest_year = max_div_year
        if not latest_year:
            try:
                rep = ak.stock_financial_hk_report_em(stock=code)
                if rep is not None and len(rep):
                    yrs = [str(x)[:4] for x in rep["REPORT_DATE"] if x]
                    yrs = [y for y in yrs if y.isdigit()]
                    if yrs:
                        latest_year = max(yrs)
            except Exception as e:
                print(f"  HK report year error: {e}")
        if not latest_year:
            latest_year = str(datetime.now().year - 1)
        try:
            latest_year_i = int(latest_year)
        except Exception:
            latest_year_i = datetime.now().year - 1

        def g2(name):
            v = ind.get(name)
            return round(v, 2) if isinstance(v, (int, float)) else None

        if ind.get("revenue") and ind.get("profit"):
            af[str(latest_year_i)] = {
                "revenue": round(ind["revenue"] / 1e8, 2),
                "profit": round(ind["profit"] / 1e8, 2),
                "eps": g2("eps") if ind.get("eps") else None,
            }
        # 港股EPS回填：若只有最新一期有值，用其eps回填近5年缺失年份（用户可手动改写）
        latest_eps = None
        if str(latest_year_i) in af and af[str(latest_year_i)].get("eps"):
            latest_eps = af[str(latest_year_i)]["eps"]
        elif ind.get("eps"):
            latest_eps = g2("eps")
        if latest_eps and max_div_year:
            try:
                mdy = int(max_div_year)
                for yr in range(max(mdy - 4, latest_year_i - 4), latest_year_i + 1):
                    ys = str(yr)
                    if ys not in af:
                        af[ys] = {"revenue": None, "profit": None, "eps": latest_eps}
            except Exception as e:
                print(f"  HK eps backfill error: {e}")

        ocf_to_profit = None
        if ind.get("ocf_per_share") and ind.get("eps"):
            try:
                ocf_to_profit = round(ind["ocf_per_share"] / ind["eps"], 2)
            except Exception:
                pass
        six = {
            "gross_margin": None,  # 港股指标表不含毛利率，留空由前端灰显
            "net_margin": g2("net_margin"),
            "revenue_growth": g2("revenue_growth"),
            "profit_growth": g2("profit_growth"),
            "debt_ratio": None,  # 同上
            "roe": g2("roe"),
            "ocf_to_profit": ocf_to_profit,
            "fetched_period": sorted(af.keys())[-1] if af else None,
        }
        if not af and six.get("roe") is None:
            return None
        return {"annual_financials": af or None, "sixgate": six}
    except Exception as e:
        print(f"  港股财报解析失败: {e}")
        return None


# 情绪面新闻抓取：基于标题/正文关键词的轻量极性分类（诚实标注为粗分类，非模型判定）
_SENT_BULL = ["增持", "买入", "利好", "增长", "超预期", "派息", "分红", "回购", "中标", "签约", "盈利", "扭亏", "上调", "突破", "创新高", "扩张"]
_SENT_BEAR = ["减持", "卖出", "利空", "下滑", "亏损", "下调", "退市", "处罚", "诉讼", "警示", "风险", "违约", "减值", "暴跌", "下修", "承压"]


def classify_sentiment(text):
    t = text or ""
    bull = sum(1 for w in _SENT_BULL if w in t)
    bear = sum(1 for w in _SENT_BEAR if w in t)
    if bull > bear:
        return "利好"
    if bear > bull:
        return "利空"
    return "中性"


def fetch_news(market, code):
    """抓取个股相关新闻（东方财富），返回 [{title, summary, time, source, url, sentiment}]。
    港股(code 为数字)与 A 股均可用。失败返回 []。"""
    try:
        import akshare as ak
        df = ak.stock_news_em(symbol=code)
        news = []
        for _, row in df.iterrows():
            title = str(row.get("新闻标题", "") or "")
            if not title:
                continue
            content = str(row.get("新闻内容", "") or "")
            t = str(row.get("发布时间", "") or "")
            src = str(row.get("文章来源", "") or "")
            url = str(row.get("新闻链接", "") or "")
            news.append({
                "title": title,
                "summary": content[:200],
                "time": t,
                "source": src,
                "url": url,
                "sentiment": classify_sentiment(title + " " + content),
            })
        return news[:20]
    except Exception as e:
        print(f"  news error: {e}")
        return []


def fetch_industry(code, market):
    """行业归属（akshare stock_individual_info_em），用于补全 watchlist 个股的行业赛道卡。
    仅取权威行业名称，不编造阶段/锚点（那些来自 INDUSTRY_DATA，缺则诚实留空）。"""
    try:
        import akshare as ak
        df = ak.stock_individual_info_em(symbol=code)
        info = dict(zip(df["item"], df["value"]))
        ind = info.get("行业") or info.get("Industry") or ""
        if ind and isinstance(ind, str) and 0 < len(ind.strip()) <= 20:
            return {"name": ind.strip()}
    except Exception as e:
        print(f"  industry error: {e}")
    return None


def persist_live_financials(symbol, sixgate, annual_financials, industry):
    """把六关 / 年度财报 / 行业归属持久化到 js/live_financials.js（bySymbol），
    使刷新后无需重抓即可渲染 六关 / 盈利与质量 / 行业赛道（覆盖默认股 + 自选股 + 自定义股）。
    带 Windows 文件锁退避重试；落盘失败仅告警，不影响本次接口返回。"""
    if not symbol:
        return
    path = os.path.join(ROOT, "js", "live_financials.js")
    data = {}
    if os.path.exists(path):
        try:
            txt = open(path, encoding="utf-8", errors="replace").read()
            m = re.search(r"=\s*(\{.*\})\s*;", txt, re.S)
            if m:
                data = json.loads(m.group(1))
        except Exception:
            data = {}
    data.setdefault("bySymbol", {})
    entry = data["bySymbol"].get(symbol, {}) if isinstance(data.get("bySymbol"), dict) else {}
    if sixgate is not None:
        entry["sixgate"] = sixgate
    if annual_financials is not None:
        entry["annual_financials"] = annual_financials
    if industry is not None:
        entry["industry"] = industry
    entry["lastFetched"] = datetime.now().strftime("%Y-%m-%dT%H:%M:%S")
    data["bySymbol"][symbol] = entry
    body = "// Auto-generated live financials (sixgate / annual_financials / industry) - " + time.strftime("%Y-%m-%d %H:%M") + "\n"
    body += "const LIVE_FINANCIALS = " + json.dumps(data, ensure_ascii=False, indent=2) + ";\n"
    tmp = path + ".tmp"
    for _ in range(15):
        try:
            with open(tmp, "w", encoding="utf-8") as f:
                f.write(body)
            os.replace(tmp, path)
            return
        except Exception:
            time.sleep(0.3)


def fetch_quarterly(code, market):
    """单季财报（利润表 + 现金流量表补全 FCF），供前端 FCF / 近四季营收 / 净利润 卡。

    - A 股：新浪单季利润表(营收/净利) + akshare 现金流(补全 FCF/capex/经营净额)。
    - 若该股票已存在于 js/quarterly_financials.js（离线脚本已生成且 fetch_cash_flow.py 已补 FCF），
      则跳过，避免重复慢抓（akshare 现金流每只约 8~15s）。这是「更新全量数据」按钮对新自选股的补全兜底。
    - 失败返回 []（前端诚实降级，绝不编造）。
    """
    if market not in ("sh", "sz"):
        return []  # 港股暂由离线脚本 best-effort 处理
    symbol = f"{code}.SH" if market == "sh" else f"{code}.SZ"
    # 已在离线文件中则跳过（离线管道已是权威来源）
    try:
        qf_path = os.path.join(ROOT, "js", "quarterly_financials.js")
        if os.path.exists(qf_path):
            txt = open(qf_path, encoding="utf-8", errors="replace").read()
            m = re.search(r"=\s*(\{.*\})\s*;", txt, re.S)
            if m:
                qf = json.loads(m.group(1))
                existing = qf.get("bySymbol", {}).get(symbol)
                if isinstance(existing, list) and existing:
                    print(f"    Quarterly 已存在于离线文件，跳过抓取 {symbol}")
                    return []
    except Exception:
        pass
    try:
        from fetch_financials import sina_quarterly_report
        rows = sina_quarterly_report(code)
        if not rows:
            return []
        sys.path.insert(0, ROOT)
        from cashflow_util import fetch_cashflow_map
        ak_sym = ("SH" if market == "sh" else "SZ") + code
        cf_map = fetch_cashflow_map(ak_sym)
        for r in rows:
            p = str(r.get("period", ""))
            cf = cf_map.get(p)
            if cf:
                r["net_cash_flow_operate_yi"] = cf["net_cash_flow_operate_yi"]
                r["net_cash_flow_invest_yi"] = cf["net_cash_flow_invest_yi"]
                r["net_cash_flow_finance_yi"] = cf["net_cash_flow_finance_yi"]
                r["capex_yi"] = cf["capex_yi"]
                r["free_cash_flow_yi"] = cf["free_cash_flow_yi"]
        n_fcf = sum(1 for r in rows if r.get("free_cash_flow_yi") is not None)
        print(f"    Quarterly: {len(rows)} 期（FCF 补全 {n_fcf} 期）")
        return rows
    except Exception as e:
        print(f"    Quarterly error: {e}")
        return []


def persist_quarterly(symbol, rows):
    """把单季财报（含 FCF）合并写回 js/quarterly_financials.js（bySymbol[symbol]）。
    离线脚本生成的全量文件与后端按需补全的新股共用同一份文件。Windows 文件锁退避重试。"""
    if not symbol or not isinstance(rows, list) or not rows:
        return
    path = os.path.join(ROOT, "js", "quarterly_financials.js")
    if not os.path.exists(path):
        return
    try:
        txt = open(path, encoding="utf-8", errors="replace").read()
        m = re.search(r"=\s*(\{.*\})\s*;", txt, re.S)
        if not m:
            return
        obj = json.loads(m.group(1))
        obj.setdefault("bySymbol", {})
        obj["bySymbol"][symbol] = rows
        body = ("// ============= 财报跟踪数据层（由 fetch_financials.py / fetch_cash_flow.py / data_server.py 自动生成，前端只读） =============\n"
                "// 数据来源：新浪单季利润表（A股）/ 港股财报（best-effort）/ akshare 现金流量表补全 FCF。bySymbol[sym] 为降序单季列表。\n")
        body += "const QUARTERLY_FINANCIALS = " + json.dumps(obj, ensure_ascii=False, indent=2) + ";\n"
        tmp = path + ".tmp"
        for _ in range(15):
            try:
                with open(tmp, "w", encoding="utf-8") as f:
                    f.write(body)
                os.replace(tmp, path)
                return
            except Exception:
                time.sleep(0.3)
    except Exception as e:
        print(f"  [warn] persist_quarterly failed: {e}")


# ============== 运行时自选股持久化（跨机器基线） ==============
# 背景：用户在 UI 里新增的自选股原本只落在 localStorage + user_data.json，而后者不入库
# （见 .gitignore），换机器 / 重新部署 / 清仓即丢。这里在每次保存用户数据时，把「非种子的
# 自定义股」抽出来写进受 git 跟踪的 js/user_watchlist_runtime.js 并做本地提交，使运行时
# 新增的股票与 js/user_watchlist.js 的种子一视同仁地成为跨机器持久化基线。
RUNTIME_WATCHLIST_REL = "js/user_watchlist_runtime.js"
RUNTIME_WATCHLIST_FILE = os.path.join(ROOT, "js", "user_watchlist_runtime.js")
SEED_WATCHLIST_FILE = os.path.join(ROOT, "js", "user_watchlist.js")
_RT_COMMIT_MIN_INTERVAL = 60.0   # 两次成功提交的最小间隔（秒）：高频保存时只落盘、不刷屏提交

_rt_lock = threading.Lock()      # 串行化「写文件 + git 提交」，避免并发保存请求交错
_rt_last_content = ""            # 上次已落盘的文件内容；内容无变化则不重复写盘
_rt_last_commit_ts = 0.0         # 上次提交「尝试」的时间戳（成功/失败都记，失败也据此节流，避免非 git 环境每次保存都起子进程）
_rt_pending_commit = False       # 有已落盘但尚未提交成功的改动；置位后由后续任意一次保存补提交

_RT_SYMBOL_RE = re.compile(r"^\d{4,6}\.(?:SH|SZ|HK)$")

_RUNTIME_WATCHLIST_HEADER = (
    "// js/user_watchlist_runtime.js — 运行时新增自选股（跨机器持久化基线，受 git 跟踪）\n"
    "//\n"
    "// 本文件由 data_server.py 自动写入并本地提交：内容为用户在 UI 里新增、且不属于\n"
    "// js/user_watchlist.js 种子的自选股。与种子一视同仁：展示、分析、面板渲染完全平等，\n"
    "// 唯一区别仅在于「数据源接口 + 展示币种」（港股 .HK 与 A股 .SZ/.SH 不同）。\n"
    "// name 取自前端条目 / stockinsight_custom_stocks 的真实名称；解析不到时回落为代码本身。\n"
    "// 手工编辑有效，但下次后端保存用户数据时会以前端自选列表为准整体重写。\n"
    "\n"
)


def _rt_parse_deep(value, max_depth=4):
    """健壮解析 localStorage 快照值：历史上出现过被多重 JSON.stringify 的情况。

    连续 json.loads 直到拿到 list/dict 或达到深度上限；解析不出结构则返回 None。
    与 universe.py._parse_json_deep / state.js.loadCustomStocksMap 同口径。
    """
    depth = 0
    while isinstance(value, str) and depth < max_depth:
        try:
            value = json.loads(value)
        except Exception:
            return None
        depth += 1
    if isinstance(value, (list, dict)):
        return value
    return None


def _rt_seed_symbols():
    """解析 js/user_watchlist.js 的种子 symbol 集合（纯正则，不 eval/exec JS）。"""
    out = set()
    try:
        with open(SEED_WATCHLIST_FILE, "r", encoding="utf-8", errors="replace") as f:
            text = f.read()
    except Exception:
        return out
    for m in re.finditer(r'"symbol"\s*:\s*"([^"]+)"', text):
        out.add(m.group(1))
    return out


def _rt_market_of(symbol, given=None):
    """市场归属：优先用前端条目自带的 market，否则按 symbol 后缀推导。"""
    if isinstance(given, str) and given.strip().lower() in ("hk", "sh", "sz"):
        return given.strip().lower()
    up = symbol.upper()
    if up.endswith(".HK"):
        return "hk"
    if up.endswith(".SH"):
        return "sh"
    return "sz"


def _rt_resolve_name(symbol, item, custom_map):
    """名称解析：自选条目 name -> custom_stocks 快照 name -> 代码本身。绝不编造公司名。"""
    name = item.get("name") if isinstance(item, dict) else None
    if isinstance(name, str) and name.strip() and name.strip() != symbol:
        return name.strip()
    detail = custom_map.get(symbol) if isinstance(custom_map, dict) else None
    if isinstance(detail, dict):
        alt = detail.get("name")
        if isinstance(alt, str) and alt.strip() and alt.strip() != symbol:
            return alt.strip()
    return symbol  # 两处都查不到：如实回落为代码，由前端照常展示


def _collect_runtime_watchlist(data):
    """从保存负载中提取「运行时新增的自定义股」列表（按 symbol 升序去重）。

    data 形态为 {state: {localStorage 键值（字符串）}, savedAt: ...}（前端 pushUserStateToServer），
    兼容扁平形态（顶层直接就是 state）。种子股与内置股（is_custom 为假）一律排除。

    返回 list 表示「本次负载给出的完整运行时清单」（可以是空列表 = 运行时股已被全部移除）；
    返回 None 表示「本次负载没有有效自选信号」，调用方应跳过写盘以免误清空已固化的基线。
    """
    if not isinstance(data, dict):
        return None
    inner = data.get("state")
    state = inner if isinstance(inner, dict) else data
    watchlist = _rt_parse_deep(state.get("stockinsight_watchlist"))
    # 「没有信号」与「确实一只都没有」必须区分：负载缺失/损坏/空列表时返回 None，
    # 上层据此完全跳过写盘，避免一次异常保存把已固化的运行时基线清空（自选股恒有内置 16 只，
    # 正常保存的 watchlist 绝不可能为空）。真正移除运行时股时 watchlist 仍非空，能正常收敛。
    if not isinstance(watchlist, list) or not watchlist:
        return None
    seed = _rt_seed_symbols()
    if not seed:
        return None   # 种子文件读失败：此时无法判定谁是种子，宁可不写，也不把 49 只种子误固化
    custom_map = _rt_parse_deep(state.get("stockinsight_custom_stocks"))
    if not isinstance(custom_map, dict):
        custom_map = {}
    out = []
    seen = set()
    for item in watchlist:
        if not isinstance(item, dict):
            continue
        symbol = str(item.get("symbol") or "").strip()
        if not symbol or not _RT_SYMBOL_RE.match(symbol):
            continue
        if symbol in seed or symbol in seen:
            continue          # 种子已在受跟踪文件里，无需重复固化
        if not item.get("is_custom"):
            continue          # 内置样本股（real_data.js / extra_stocks.js）不进运行时基线
        seen.add(symbol)
        out.append({
            "symbol": symbol,
            "name": _rt_resolve_name(symbol, item, custom_map),
            "market": _rt_market_of(symbol, item.get("market")),
            "is_custom": True,
        })
    out.sort(key=lambda e: e["symbol"])   # 稳定排序：避免前端列表顺序抖动引发无谓写盘/提交
    return out


def _rt_git_commit(count):
    """best-effort 本地提交（只提交本文件，不 push）。失败仅打印告警，返回是否成功。

    只做本地 commit：本仓库的 push 凭据不在服务进程里，push 必失败且非本功能目标。
    用 pathspec 限定提交范围，避免把用户工作区中已 stage 的其它改动一并带进这次自动提交。
    """
    try:
        add = subprocess.run(["git", "add", RUNTIME_WATCHLIST_REL],
                             cwd=ROOT, capture_output=True, timeout=30)
        if add.returncode != 0:
            print(f"  [warn] runtime-watchlist git add 失败: {add.stderr.decode('utf-8', 'replace').strip()}")
            return False
        # 已无待提交内容（内容与 HEAD 一致，通常是进程重启后的补提交探测）：视为成功，避免
        # 反复触发「nothing to commit」告警。用退出码判断而非匹配文案，不受 git 语言环境影响。
        staged = subprocess.run(["git", "diff", "--cached", "--quiet", "--", RUNTIME_WATCHLIST_REL],
                                cwd=ROOT, capture_output=True, timeout=30)
        if staged.returncode == 0:
            return True
        msg = f"chore: persist runtime watchlist ({count} stocks)"
        cm = subprocess.run(["git", "commit", "-m", msg, "--", RUNTIME_WATCHLIST_REL],
                            cwd=ROOT, capture_output=True, timeout=60)
        if cm.returncode != 0:
            detail = (cm.stdout.decode("utf-8", "replace") + cm.stderr.decode("utf-8", "replace")).strip()
            print(f"  [warn] runtime-watchlist git commit 未完成: {detail[:200]}")
            return False
        print(f"  [runtime-watchlist] 已本地提交（{count} 只）")
        return True
    except Exception as e:
        print(f"  [warn] runtime-watchlist git commit 异常: {e}")
        return False


def _rt_maybe_commit_locked(count):
    """在已持有 _rt_lock 的前提下，按节流尝试提交「已落盘但尚未提交成功」的改动。

    必须由每一条通往 return 的路径统一调用（包括内容无变化的早退路径）：否则一旦某次改动
    落在节流窗口内、或提交失败，而此后前端只是周期性重复保存相同内容，这次改动就再也拿不到
    提交机会（只能等下一次「内容变化」被连带提交）。这里用 _rt_pending_commit 兜住这种情况。
    """
    global _rt_pending_commit, _rt_last_commit_ts
    if not _rt_pending_commit:
        return
    now = time.time()
    if now - _rt_last_commit_ts < _RT_COMMIT_MIN_INTERVAL:
        return   # 节流窗口内：保持 pending，随后任意一次保存都会再来一次
    _rt_last_commit_ts = now         # 尝试即记时：提交失败时同样节流，避免每次保存都起 git 子进程
    if _rt_git_commit(count):
        _rt_pending_commit = False   # 失败则保持 pending，由后续保存自动重试


def persist_runtime_watchlist(data):
    """把运行时 UI 新增的自选股固化到受 git 跟踪的 js/user_watchlist_runtime.js 并本地提交。

    全程 best-effort：任何异常都在本函数内吞掉并打印，绝不影响 /api/save_user_data 的返回。
    - 内容相对上次无变化时不重复写盘（但仍会补提交此前欠下的改动）；
    - 写盘走 tmp + os.replace 原子替换（与其它 persist_* 一致）；
    - 提交做 60s 节流：窗口内只落盘并置 pending，之后任意一次保存都会把它补提交。
    """
    global _rt_last_content, _rt_pending_commit
    try:
        runtime_list = _collect_runtime_watchlist(data)
        if runtime_list is None:
            return   # 负载无有效自选信号（缺失/损坏/空）：保持已固化的基线不动
        body = (_RUNTIME_WATCHLIST_HEADER
                + "window.USER_WATCHLIST_RUNTIME = "
                + json.dumps(runtime_list, ensure_ascii=False, indent=2)
                + ";\n")
        with _rt_lock:
            if body == _rt_last_content:
                _rt_maybe_commit_locked(len(runtime_list))   # 内容没变，但可能还欠着一次提交
                return
            if not _rt_last_content and os.path.exists(RUNTIME_WATCHLIST_FILE):
                # 进程刚启动：先与磁盘现有内容比对，避免重启后的第一次保存产生空提交。
                # 但上一进程可能正是「已落盘、未提交」就退出的，故仍挂 pending 探测一次；
                # 若确无待提交内容，_rt_git_commit 会识别为已是最新并直接成功返回。
                try:
                    with open(RUNTIME_WATCHLIST_FILE, "r", encoding="utf-8", errors="replace") as f:
                        if f.read() == body:
                            _rt_last_content = body
                            _rt_pending_commit = True
                            _rt_maybe_commit_locked(len(runtime_list))
                            return
                except Exception:
                    pass
            tmp = RUNTIME_WATCHLIST_FILE + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                f.write(body)
            os.replace(tmp, RUNTIME_WATCHLIST_FILE)
            _rt_last_content = body
            _rt_pending_commit = True
            print(f"  [runtime-watchlist] 已写入 {len(runtime_list)} 只运行时自选股")
            _rt_maybe_commit_locked(len(runtime_list))
    except Exception as e:
        print(f"  [warn] persist_runtime_watchlist failed: {e}")


def fetch_stock_full_data(code, market):
    """Fetch complete data for a single stock"""
    print(f"\n[FETCH] Full data: {market}{code}...")

    # Determine symbol format
    if market == "sh":
        symbol = f"{code}.SH"
    elif market == "sz":
        symbol = f"{code}.SZ"
    else:
        symbol = f"{code}.HK"

    currency = "HK$" if market == "hk" else "\u00a5"

    # 1. Real-time quote
    print(f"  [1/3] Fetching quote...")
    q = fetch_quote(market, code)
    print(f"    Price: {currency}{q['current_price']}, PE: {q['pe_ttm']}, Market cap: {q['total_market_cap_yi']}亿")

    # 2. Dividends
    print("  [2/3] Fetching dividends...")
    if market != "hk":
        dividends = fetch_dividends_sina(code)
    else:
        dividends = fetch_dividends_hk(code)
    print(f"    Found {len(dividends)} dividend records")

    # TTM dividends
    ttm_dps = calc_ttm_dividends(dividends)
    dividend_yield = round(ttm_dps / q["current_price"] * 100, 2) if q["current_price"] > 0 else 0

    # 港股：用 akshare 指标表（仅抓一次，供分红与财报复用，避免限流）
    hk_ind = None
    if market == "hk":
        hk_ind = fetch_hk_indicators(code)
        if hk_ind and hk_ind.get("dps_ttm_hkd"):
            ttm_dps = round(hk_ind["dps_ttm_hkd"], 4)
            dividend_yield = round(hk_ind["dividend_yield"], 2) if hk_ind.get("dividend_yield") else dividend_yield

    # Annual summary
    annual = {}
    for d in dividends:
        yr = d["year"]
        if yr > 0:
            annual[yr] = round(annual.get(yr, 0) + d["dps"], 4)
    annual_dividends = {k: v for k, v in sorted(annual.items(), reverse=True)}

    # 3. K-line history
    print("  [3/4] Fetching K-line history...")
    prices = fetch_prices_chunked(market, code)
    print(f"    {len(prices)} trading days, {prices[0]['date'] if prices else 'N/A'} ~ {prices[-1]['date'] if prices else 'N/A'}")

    # 4. Financials (annual report + six-gate metrics)
    print("  [4/4] Fetching financials...")
    max_div_year = max([d.get("year") for d in dividends if d.get("year")], default=None)
    fin = fetch_financials(market, code, hk_ind, max_div_year)
    if fin:
        print(f"    Financial years: {list(fin['annual_financials'].keys())}, ROE: {fin['sixgate'].get('roe')}")
    else:
        print("    Financials skipped (akshare unavailable or fetch failed)")

    # 5. News / sentiment
    print("  [5/5] Fetching news...")
    news = fetch_news(market, code)
    print(f"    Found {len(news)} news items")

    # 5b. 行业归属（补全 watchlist 个股行业赛道卡；默认股以 INDUSTRY_DATA 为准，此处作兜底）
    print("  [5b] Fetching industry...")
    industry = fetch_industry(code, market)
    if industry:
        print(f"    Industry: {industry.get('name')}")
    else:
        print("    No industry info")

    # 5c. 单季财报（FCF / 近四季营收 / 净利润）：A 股在线补全；已在离线文件中则跳过
    print("  [5c] Fetching quarterly financials...")
    quarterly = fetch_quarterly(code, market)

    # Build result
    cutoff_year = datetime.now().year - 4     # 滚动5年：如 2026 -> 2022 起
    recent_divs = [dv for dv in dividends if dv["year"] >= cutoff_year]

    result = {
        "symbol": symbol,
        "name": "",  # Will be filled by frontend
        "market": market,
        "currency": currency,
        "current_price": round(q["current_price"], 2),
        "prev_close": round(q["prev_close"], 2),
        "pe_ttm": round(q["pe_ttm"], 2),
        "pb": round(q.get("pb", 0), 2),
        "eps_ttm": round(q["eps_ttm"], 4),
        "total_market_cap_yi": round(q["total_market_cap_yi"], 2),
        "total_shares_yi": round(q["total_shares_yi"], 4),
        "dps_ttm": ttm_dps,
        "dividend_yield": dividend_yield,
        "dividends": recent_divs,
        "annual_dividends": annual_dividends,
        "news": news,
        "price_history": {
            "dates": [p["date"] for p in prices],
            "closes": [p["close"] for p in prices],
            "highs": [p["high"] for p in prices],
            "lows": [p["low"] for p in prices],
            "raw_closes": [p["raw_close"] for p in prices],
        },
        "annual_financials": fin["annual_financials"] if fin else None,
        "sixgate": fin["sixgate"] if fin else None,
        "industry": industry,
        "quarterly": quarterly,
    }

    # 成交量序列：仅当存在有效值时写入 price_history.vols（T1 量比依赖；缺失则前端降级「—」）
    _vols = [p.get("vol") for p in prices if p.get("vol") is not None]
    if _vols:
        result["price_history"]["vols"] = _vols

    print(f"  [OK] Complete! {len(prices)} days, {len(dividends)} dividends, {len(news)} news, financials={'yes' if fin else 'no'}")
    return result


def fetch_dividends_hk(code):
    """Fetch HK stock dividends via akshare (Tencent endpoint deprecated).
    Returns list of {date, dps, year}; dps in HKD per share."""
    try:
        import akshare as ak
    except Exception as e:
        print(f"  akshare 不可用，跳过港股分红: {e}")
        return []
    try:
        df = ak.stock_hk_dividend_payout_em(symbol=code)
        dividends = []
        for _, row in df.iterrows():
            try:
                plan = str(row.get("分红方案", "") or "")
                # 优先取港币金额，其次人民币金额（保利物业等以人民币宣派、折港币发放）
                m = re.search(r"港币([\d.]+)元", plan)
                if not m:
                    m = re.search(r"人民币([\d.]+)元", plan)
                if not m:
                    continue
                dps = float(m.group(1))
                exdate = str(row.get("除净日", "") or "")
                dmatch = re.search(r"(\d{4}-\d{2}-\d{2})", exdate)
                date_str = dmatch.group(1) if dmatch else ""
                year = int(row.get("财政年度", 0) or 0)
                if dps > 0 and date_str:
                    dividends.append({"date": date_str, "dps": round(dps, 4), "year": year})
            except Exception:
                continue
        dividends.sort(key=lambda x: x["date"], reverse=True)
        return dividends
    except Exception as e:
        print(f"  HK dividend error: {e}")
        return []


_HK_IND_CACHE = {}


def fetch_hk_indicators(code):
    """HK 关键指标（股息TTM/股息率/ROE/净利率等），来自 akshare。失败返回 None。
    东方财富源偶发限流返回空，故加：模块级缓存（当次抓取分红/财报步骤复用同一结果）
    + 重试退避，避免重复请求触发限流。"""
    if code in _HK_IND_CACHE:
        return _HK_IND_CACHE[code]
    last_err = None
    for attempt in range(3):
        try:
            import akshare as ak
            df = ak.stock_hk_financial_indicator_em(symbol=code)
            if df is None or len(df) == 0:
                raise RuntimeError("empty indicator frame")
            r = df.iloc[0].to_dict()

            def g(name):
                v = r.get(name)
                if v is None:
                    return None
                try:
                    f = float(v)
                    if math.isnan(f):
                        return None
                    return f
                except Exception:
                    return None

            res = {
                "dps_ttm_hkd": g("每股股息TTM(港元)"),
                "dividend_yield": g("股息率TTM(%)"),
                "roe": g("股东权益回报率(%)"),
                "net_margin": g("销售净利率(%)"),
                "revenue_growth": g("营业总收入滚动环比增长(%)"),
                "profit_growth": g("净利润滚动环比增长(%)"),
                "eps": g("基本每股收益(元)"),
                "bvps": g("每股净资产(元)"),
                "pe": g("市盈率"),
                "pb": g("市净率"),
                "ocf_per_share": g("每股经营现金流(元)"),
                "revenue": g("营业总收入"),
                "profit": g("净利润"),
            }
            _HK_IND_CACHE[code] = res
            return res
        except Exception as e:
            last_err = e
            print(f"  HK indicators error (attempt {attempt+1}): {e}")
            time.sleep(1.5)
    return None


def fetch_holders(symbol, market):
    """股东结构 + 沪深港通持股：
    - A 股：股东户数(akshare stock_zh_a_gdhs) + 北向陆股通持股(akshare stock_hsgt_individual_em · zh_a)
    - 港股：港股通南向持股(akshare stock_hsgt_individual_em · zh_hk)
    - 股东户数接口只支持 A 股，港股该字段为 None。
    任一可用即尽力返回；全部失败返回 None（前端回落演示数据）。"""
    import re
    code = symbol or ""
    # 前端传入的 symbol 带市场后缀（688981.SH / 09988.HK），akshare 用裸代码，
    # 先剥离后缀再做纯数字校验，否则带 .SH/.SZ 的 A 股一律被判失败返回 None。
    code = re.sub(r"\.(SH|SZ|BJ|HK)$", "", code, flags=re.IGNORECASE)
    if not re.match(r"^\d{4,6}$", code):
        return None
    is_hk = (market == "hk") or (len(code) == 5)
    holders = None
    northbound = None
    src_parts = []
    # —— 股东户数（仅 A 股，交易所定期报告披露） —— #
    if not is_hk:
        try:
            import akshare as ak
            # akshare 新版接口为 stock_zh_a_gdhs_detail_em(symbol=code)，
            # 旧 stock_zh_a_gdhs(symbol=date) 已被弃；保留 fallback 兼容老版。
            df = None
            try:
                df = ak.stock_zh_a_gdhs_detail_em(symbol=code)
            except Exception:
                try:
                    df = ak.stock_zh_a_gdhs(symbol=code)
                except Exception:
                    df = None
            if df is not None and len(df) > 0:
                cols = [str(c) for c in df.columns]
                date_col = next((c for c in cols if "截止日" in c or "公告日" in c or "日期" in c), None)
                # 新接口列名 "股东户数-本次"；旧接口 "股东户数"
                cnt_col = next((c for c in cols if ("股东户数" in c and "本次" in c) or c == "股东户数"), None)
                if cnt_col and date_col:
                    recs = []
                    for _, row in df.iterrows():
                        try:
                            d = str(row[date_col])[:10]
                            c = float(row[cnt_col])
                        except Exception:
                            continue
                        recs.append({"date": d, "count": c})
                    if recs:
                        holders = recs[-12:]  # 近 12 期
                        src_parts.append("东方财富·股东户数")
        except Exception as e:
            print(f"  holders(gdhs) error: {e}")
    # —— 沪深港通持股（A 股北向 / 港股通南向）—— 同一接口 stock_hsgt_individual_em
    # 6 位代码自动走 zh_a；5 位港股代码自动走 zh_hk（query MUTUAL_TYPE="002"）
    try:
        import akshare as ak
        df2 = ak.stock_hsgt_individual_em(symbol=code)
        if df2 is not None and len(df2) > 0:
            cols2 = [str(c) for c in df2.columns]
            # A 股 zh_a: "持股数量" / "持股数量占A股百分比"
            # 港股 zh_hk: "持股数量" / "持股数量占A股百分比"（aks 列名沿用，实际为占港股流通股）
            sh_col = next((c for c in cols2 if "持股数量" == c or c == "持股数量"), None) \
                or next((c for c in cols2 if "持股数" in c and "量" in c), None)
            pct_col = next((c for c in cols2 if "持股数量占A股百分比" in c or "持股比例" in c), None) \
                or next((c for c in cols2 if "流通股" in c and "比" in c), None)
            date_col = next((c for c in cols2 if "持股日期" in c or "日期" in c), None)
            if sh_col:
                last = df2.iloc[-1].to_dict()
                nb = {"asof": ""}
                if date_col:
                    try:
                        nb["asof"] = str(last[date_col])[:10]
                    except Exception:
                        pass
                try:
                    nb["shares"] = float(last[sh_col])
                except Exception:
                    nb["shares"] = None
                if pct_col:
                    try:
                        nb["pct"] = float(last[pct_col])
                    except Exception:
                        nb["pct"] = None
                northbound = nb
                src_parts.append("沪深港通·" + ("北向持仓" if not is_hk else "港股通南向"))
    except Exception as e:
        print(f"  holders(northbound) error: {e}")
    if holders is None and northbound is None:
        return None
    return {
        "holders": holders,
        "instRatio": None,  # akshare 无稳定单股机构持仓比例口径，前端回落演示
        "northbound": northbound,
        "market": "hk" if is_hk else "a",
        "source": " · ".join(src_parts) if src_parts else "akshare(部分可用)",
        "asof": datetime.now().strftime("%Y-%m-%d"),
    }


# ============== LLM Proxy ==============

import hashlib
import time

_LLM_CACHE = {}
_LLM_CACHE_TTL = 3600  # 1 hour

def _llm_cache_key(system, prompt, temperature, max_tokens):
    h = hashlib.sha256()
    h.update(f"{system}|{prompt}|{temperature}|{max_tokens}".encode("utf-8"))
    return h.hexdigest()

def _llm_cache_get(key):
    if key in _LLM_CACHE:
        ts, text = _LLM_CACHE[key]
        if time.time() - ts < _LLM_CACHE_TTL:
            return text
        del _LLM_CACHE[key]
    return None

def _llm_cache_set(key, text):
    _LLM_CACHE[key] = (time.time(), text)


def call_llm(messages, temperature=0.6, max_tokens=1200, timeout=60):
    """Call an OpenAI-compatible /chat/completions endpoint.

    Reads configuration from environment variables:
      LLM_API_KEY  (required) - API key, never exposed to the frontend
      LLM_BASE_URL (optional) - default https://api.openai.com/v1
      LLM_MODEL    (optional) - default gpt-4o-mini
    Returns the assistant message content (str) on success, raises on failure.
    """
    api_key = os.environ.get("LLM_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("LLM_API_KEY not configured")

    base_url = os.environ.get("LLM_BASE_URL", "https://api.openai.com/v1").rstrip("/")
    model = os.environ.get("LLM_MODEL", "gpt-4o-mini").strip()
    url = f"{base_url}/chat/completions"

    payload = {
        "model": model,
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
        method="POST",
    )
    resp = urllib.request.urlopen(req, timeout=timeout)
    raw = resp.read().decode("utf-8", errors="replace")
    data = json.loads(raw)
    return data["choices"][0]["message"]["content"]


# ============== 宏观经济指标 实时拉取（akshare / 东方财富 / 美联储等） ==============
# 仅覆盖有干净序列的指标；其余（北向资金/成交额/美元指数/美债/原油/黄金/财新PMI 等）
# 暂无稳定免费 API，前端自动回退 sample 数据。任意单指标失败不影响其它指标。

_MACRO_CACHE = None
_MACRO_CACHE_AT = 0
_MACRO_CACHE_TTL = 30 * 60  # 30 分钟

def _fnum(v):
    """把 akshare 的 numpy / None / nan 安全地转成 float，失败返回 None。"""
    try:
        if v is None:
            return None
        f = float(v)
        if math.isnan(f):
            return None
        return f
    except Exception:
        return None

def _last_nonspark(df, col, n=12, order='desc'):
    """取某列最新 n 个非 null 值。
    order='desc'：akshare 最新在前（clean[0]=最新）；order='asc'：最新在后（clean[-1]=最新）。
    返回 (current, prev, spark)；spark 统一翻转为「由旧到新」时序，与 sample 约定一致。"""
    if df is None or col not in df.columns:
        return None, None, []
    vals = df[col].tolist()
    clean = [v for v in vals if _fnum(v) is not None]
    if not clean:
        return None, None, []
    if order == 'asc':                       # 最旧在前，最新在末
        cur = _fnum(clean[-1])
        prev = _fnum(clean[-2]) if len(clean) >= 2 else None
        spark = [_fnum(x) for x in clean[-n:]]   # 已是由旧到新
    else:                                    # 最新在前
        cur = _fnum(clean[0])
        prev = _fnum(clean[1]) if len(clean) >= 2 else None
        spark = list(reversed(clean[:n]))       # 翻转为由旧到新
    return cur, prev, spark

def _fmt_yoy(cur, prev, kind):
    """构造同比展示串（带 +/- 前缀，前端据此配色）。kind: pct|point|wan"""
    if cur is None or prev is None:
        return None
    d = cur - prev
    if kind == 'point':
        return ('+' if d >= 0 else '') + ('%.1f' % d) + ' 点'
    if kind == 'wan':
        return ('+' if d >= 0 else '') + ('%.1f' % d) + ' 万'
    return ('+' if d >= 0 else '') + ('%.2f' % d) + 'pct'

# 指标 key -> (akshare 函数名, 取值列, yoy 单位, 展示单位后缀, 时序方向)
# order: 'desc'=最新在前(cpi/ppi/pmi/m2/gdp), 'asc'=最新在后(lpr/shibor/us_*)
_MACRO_MAP = {
    'gdp':    ('macro_china_gdp', '国内生产总值-同比增长', 'pct', '%', 'desc'),
    'cpi':    ('macro_china_cpi', '全国-同比增长', 'pct', '%', 'desc'),
    'ppi':    ('macro_china_ppi', '当月同比增长', 'pct', '%', 'desc'),
    'pmioff': ('macro_china_pmi', '制造业-指数', 'point', '', 'desc'),
    'm2':     ('macro_china_money_supply', '货币和准货币(M2)-同比增长', 'pct', '%', 'desc'),
    'lpr1y':  ('macro_china_lpr', 'LPR1Y', 'pct', '%', 'asc'),
    'shibor': ('macro_china_shibor_all', '3M-定价', 'pct', '%', 'asc'),
    'uscp':   ('macro_usa_cpi_yoy', '现值', 'pct', '%', 'asc'),
    'usnfp':  ('macro_usa_non_farm', '今值', 'wan', '万人', 'asc'),
    'uspmi':  ('macro_usa_ism_pmi', '今值', 'point', '', 'asc'),
}

def fetch_macro_indicators(force=False):
    """返回 {key: {current, prev, yoy, spark, source, live}}。失败/不可用返回 {}。"""
    global _MACRO_CACHE, _MACRO_CACHE_AT
    now = time.time()
    if not force and _MACRO_CACHE is not None and (now - _MACRO_CACHE_AT) < _MACRO_CACHE_TTL:
        return _MACRO_CACHE
    try:
        import akshare as ak
    except Exception as e:
        print(f"  akshare 不可用，跳过宏观实时拉取: {e}")
        return {}
    result = {}
    for key, (fn, col, kind, unit, order) in _MACRO_MAP.items():
        try:
            f = getattr(ak, fn, None)
            if f is None:
                continue
            df = f()
            cur, prev, spark = _last_nonspark(df, col, 12, order)
            if cur is None:
                continue
            yoy = _fmt_yoy(cur, prev, kind)
            # 展示串：保留合适小数
            if kind == 'point':
                cur_s = ('%.1f' % cur)
            elif kind == 'wan':
                cur_s = ('%.1f' % cur)
            else:
                cur_s = ('%.2f' % cur) + (unit or '')
            prev_s = ('%.1f' % prev) if kind != 'pct' else ('%.2f' % prev) + (unit or '')
            result[key] = {
                'current': cur_s,
                'prev': prev_s,
                'yoy': yoy,
                'spark': spark,
                'source': 'akshare 实时',
                'live': True,
            }
            print(f"  macro {key}: {cur_s} (yoy {yoy})")
        except Exception as e:
            print(f"  macro {key} 拉取失败: {type(e).__name__}: {str(e)[:80]}")
        time.sleep(0.35)  # 礼貌节流，避免东方财富限流
    _MACRO_CACHE = result
    _MACRO_CACHE_AT = now
    return result


# ============== 观察指标：创新红利比 + 巴菲特指数当前值 ==============
_OBSERVE_CACHE = None
_OBSERVE_CACHE_AT = 0
_OBSERVE_TTL = 6 * 3600  # 6h：A股总市值拉取较慢，缓存避免每次全市场扫描

def fetch_observe_data(force=False):
    """返回 {ok, innovation:{current,history}, buffett:{current}, fetchedAt}。失败返回 {ok:False}。"""
    global _OBSERVE_CACHE, _OBSERVE_CACHE_AT
    now = time.time()
    if not force and _OBSERVE_CACHE is not None and (now - _OBSERVE_CACHE_AT) < _OBSERVE_TTL:
        return _OBSERVE_CACHE
    try:
        import akshare as ak
    except Exception as e:
        print(f"  akshare 不可用，跳过观察指标实时拉取: {e}")
        return {"ok": False, "error": "akshare 不可用"}
    try:
        # 创业板指 + 中证红利
        cy = ak.stock_zh_index_daily_em(symbol="sz399006")
        hl = ak.stock_zh_index_daily_em(symbol="sh000922")
        n = min(len(cy), len(hl))
        N = 243
        m = min(N, n)
        cy_s = cy["close"].iloc[-m:].reset_index(drop=True)
        hl_s = hl["close"].iloc[-m:].reset_index(drop=True)
        dates = [str(d)[:10] for d in cy["date"].iloc[-m:]]
        ratio = [round(float(a) / float(b), 4) for a, b in zip(cy_s, hl_s)]
        cy_v = [round(float(x), 2) for x in cy_s]
        hl_v = [round(float(x), 2) for x in hl_s]
        cur_cy = float(cy["close"].iloc[-1])
        cur_hl = float(hl["close"].iloc[-1])
        cur_date = str(cy["date"].iloc[-1])[:10]
        cur_ratio = round(cur_cy / cur_hl, 4)

        # A股总市值（慢，结果内缓存）
        spot = ak.stock_zh_a_spot_em()
        col = None
        for c in ["总市值", "总市值(元)", "市值"]:
            if c in spot.columns:
                col = c
                break
        total_yi = round(float(spot[col].sum()) / 1e12, 1)
        gdp2025 = 140.0
        buffett_ratio = round(total_yi / gdp2025 * 100, 1)

        out = {
            "ok": True,
            "fetchedAt": int(now * 1000),
            "innovation": {
                "current": {"chuangye": round(cur_cy, 2), "hongli": round(cur_hl, 2),
                            "ratio": cur_ratio, "date": cur_date},
                "history": {
                    "window": "近1年（约243交易日)", "count": m,
                    "dates": dates, "ratio": ratio, "chuangye": cy_v, "hongli": hl_v,
                    "min": round(min(ratio), 4), "max": round(max(ratio), 4), "last": ratio[-1]
                }
            },
            "buffett": {"current": {"ratio": buffett_ratio, "mcap": total_yi,
                                   "gdp": gdp2025, "date": cur_date}},
            # 美股巴菲特指数：无实时源（akshare 无 Wilshire 总市值/美国GDP 官方序列），以公开年度快照兜底。
            "buffett_us": {
                "current": {"ratio": 198.0, "mcap": 60.4, "gdp": 30.5, "date": "2025"},
                "note": "美股口径静态快照（Wilshire 5000 / 美国GDP），无实时源；正式上线接 FRED（WILL5000INDCAPL ÷ GDP）"
            }
        }
        _OBSERVE_CACHE = out
        _OBSERVE_CACHE_AT = now
        print(f"  observe: 创新红利比={cur_ratio} 巴菲特={buffett_ratio}% 市值={total_yi}万亿")
        return out
    except Exception as e:
        import traceback
        traceback.print_exc()
        return {"ok": False, "error": str(e)}


# ============== HTTP Server ==============

class StockInsightNoteHandler(http.server.SimpleHTTPRequestHandler):
    """Handles static files + /api/fetch + /api/llm endpoints."""

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/fetch":
            self._handle_fetch()
        elif parsed.path == "/api/llm":
            self._handle_llm()
        elif parsed.path == "/api/fetch_macro":
            self._read_body()  # 消费请求体，避免长连接串扰
            self._handle_static_source("macro")
        elif parsed.path == "/api/fetch_celebrity":
            self._read_body()
            self._handle_static_source("celebrity")
        elif parsed.path == "/api/fetch_observe":
            self._read_body()
            self._handle_fetch_observe()
        elif parsed.path == "/api/save_user_data":
            self._handle_save_user_data()
        elif parsed.path == "/api/fetch_research":
            self._handle_fetch_research()
        elif parsed.path == "/api/fetch_news_count":
            self._handle_fetch_news_count()
        elif parsed.path == "/api/fetch_margin":
            self._handle_fetch_margin()
        else:
            self.send_error(404, "Not Found")

    def do_GET(self):
        # Health check
        if self.path == "/api/health":
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(json.dumps({"status": "ok", "message": "StockInsightNote data server running"}).encode())
            return
        # 拉取磁盘上的用户数据（前端用 GET）
        if self.path == "/api/load_user_data":
            self._handle_load_user_data()
            return
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/fetch_holders":
            qs = urllib.parse.parse_qs(parsed.query)
            symbol = qs.get("symbol", [""])[0]
            market = qs.get("market", [""])[0]
            try:
                data = fetch_holders(symbol, market)
                if data is None:
                    self._send_json(200, {"ok": False, "real": False})
                else:
                    self._send_json(200, {"ok": True, "real": True, **data})
            except Exception as e:
                import traceback
                traceback.print_exc()
                self._send_json(200, {"ok": False, "real": False, "error": str(e)})
            return
        super().do_GET()

    def do_OPTIONS(self):
        self.send_response(200)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "POST, GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def _handle_fetch(self):
        try:
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length)
            params = json.loads(body.decode("utf-8", errors="replace"))
            code = params.get("code", "")
            market = params.get("market", "")
            name_hint = params.get("name", "")

            if not code or not market:
                self._send_json(400, {"error": "Missing code or market parameter"})
                return

            # Fetch full data (synchronous, ~3-5 seconds)
            print(f"\n[API] Fetch request: code={code}, market={market}")
            data = fetch_stock_full_data(code, market)
            data["name"] = name_hint  # Use the name from frontend

            # 持久化六关 / 年度财报 / 行业到离线文件，刷新后无需重抓即可渲染
            # （覆盖默认股 + 自选股 + 自定义股，彻底解决「刷新后六关/行业为空」）
            try:
                persist_live_financials(
                    data.get("symbol"),
                    data.get("sixgate"),
                    data.get("annual_financials"),
                    data.get("industry"),
                )
            except Exception as _pe:
                print(f"  [warn] persist_live_financials failed: {_pe}")

            # 单季财报（FCF/营收/净利润）：仅当本回合实际抓取了才写回，避免覆盖离线全量文件
            try:
                persist_quarterly(data.get("symbol"), data.get("quarterly"))
            except Exception as _pe:
                print(f"  [warn] persist_quarterly failed: {_pe}")

            self._send_json(200, data)

        except Exception as e:
            import traceback
            traceback.print_exc()
            self._send_json(500, {"error": str(e)})

    def _handle_fetch_research(self):
        """研报跟踪：触发 fetch_research_reports.py 抓取单只股票真实研报，回传前端。

        复用运行 data_server.py 的 python（须能访问 NeoData 技能 query.py）。
        若 NeoData 令牌过期（query.py 非零退出并打印 TOKEN_EXPIRED），明确回传 tokenExpired，
        绝不伪造数据。失败时前端已内置 file:// 降级与 toast 提示。
        """
        try:
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length)
            params = json.loads(body.decode("utf-8", errors="replace"))
            symbol = (params.get("symbol") or "").strip()
            name = (params.get("name") or "").strip()
            if not symbol:
                self._send_json(400, {"ok": False, "error": "Missing symbol parameter"})
                return

            script = os.path.join(ROOT, "fetch_research_reports.py")
            if not os.path.exists(script):
                self._send_json(200, {"ok": False, "error": "fetch_research_reports.py 不存在"})
                return

            # 复用本进程 python；若其环境无 NeoData 技能，抓取会失败并由前端优雅降级
            py = sys.executable or "python"
            cmd = [py, script, symbol, name] if name else [py, script, symbol, symbol]
            proc = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, timeout=300)
            out = (proc.stdout or "").strip()
            err = (proc.stderr or "").strip()

            # NeoData 令牌过期：query.py 以非零码退出并打印 TOKEN_EXPIRED
            if proc.returncode != 0 and ("TOKEN_EXPIRED" in err or "TOKEN_EXPIRED" in out):
                self._send_json(200, {"ok": False, "tokenExpired": True,
                                      "error": "NeoData 令牌已过期，请重新授权后重试。"})
                return

            # 先尝试从 stdout 提取数据：fetch_research_reports.py 已在落盘前打印 JSON，
            # 即便落盘因 Windows 文件锁偶发失败、或脚本非零退出，已抓到的数据仍可回传前端，
            # 避免「默认股有、自选股无」的差别（自选股完全依赖实时抓取路径）。
            data = None
            try:
                payload = json.loads(out)
                data = payload.get("data")
            except Exception:
                data = None
            if data is not None:
                self._send_json(200, {"ok": True, "data": data})
                return

            # 无有效数据：再据退出码/错误给出失败原因
            if proc.returncode != 0:
                self._send_json(200, {"ok": False,
                                      "error": "抓取失败：%s" % (err or ("exit %d" % proc.returncode))})
                return
            self._send_json(200, {"ok": False,
                                  "error": "抓取未返回有效数据（可能该股票暂无真实研报）。"})
            return

            self._send_json(200, {"ok": True, "symbol": symbol, "data": data})

        except subprocess.TimeoutExpired:
            self._send_json(200, {"ok": False, "error": "抓取超时（>300s）。"})
        except Exception as e:
            import traceback
            traceback.print_exc()
            self._send_json(200, {"ok": False, "error": str(e)})

    def _handle_fetch_news_count(self):
        """新闻量：触发 fetch_news_count.py 抓取单只/全部股票新闻量，回传前端（对齐 _handle_fetch_research）。

        单只模式：fetch_news_count.py 向 stdout 输出 {"symbol":..., "data":...}。
        全量模式：脚本直接写回 js/news_count.js。
        """
        try:
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length)
            params = json.loads(body.decode("utf-8", errors="replace"))
            symbol = (params.get("symbol") or "").strip()
            name = (params.get("name") or "").strip()
            all_mode = bool(params.get("all"))
            if not symbol and not all_mode:
                self._send_json(400, {"ok": False, "error": "Missing symbol parameter"})
                return

            script = os.path.join(ROOT, "fetch_news_count.py")
            if not os.path.exists(script):
                self._send_json(200, {"ok": False, "error": "fetch_news_count.py 不存在"})
                return

            py = _akshare_python()
            if all_mode:
                cmd = [py, script, "--all"]
            else:
                cmd = [py, script, symbol, name] if name else [py, script, symbol, symbol]
            proc = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, timeout=300)
            out = (proc.stdout or "").strip()
            err = (proc.stderr or "").strip()

            if proc.returncode != 0:
                self._send_json(200, {"ok": False,
                                      "error": "抓取失败：%s" % (err or ("exit %d" % proc.returncode))})
                return

            if all_mode:
                self._send_json(200, {"ok": True, "mode": "all"})
                return

            data = None
            try:
                payload = json.loads(out)
                data = payload.get("data")
            except Exception:
                data = None
            if data is None:
                self._send_json(200, {"ok": False,
                                      "error": "抓取未返回有效数据（该股票可能无 EastMoney 新闻覆盖）。"})
                return

            self._send_json(200, {"ok": True, "symbol": symbol, "data": data})

        except subprocess.TimeoutExpired:
            self._send_json(200, {"ok": False, "error": "抓取超时（>300s）。"})
        except Exception as e:
            import traceback
            traceback.print_exc()
            self._send_json(200, {"ok": False, "error": str(e)})

    def _handle_fetch_margin(self):
        """融资融券：触发 fetch_margin.py 抓取单只/全部股票融资融券，回传前端（对齐 _handle_fetch_news_count）。

        单只模式：fetch_margin.py 向 stdout 输出 {"symbol":..., "data":...}（data 可能为 null=已抓取但无数据）。
        全量模式：脚本直接写回 js/margin_data.js。
        外部数据源（东方财富数据中心 / 新浪 rzrq）不可达时，脚本返回 null，绝不伪造数据。
        """
        try:
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length)
            params = json.loads(body.decode("utf-8", errors="replace"))
            symbol = (params.get("symbol") or "").strip()
            name = (params.get("name") or "").strip()
            all_mode = bool(params.get("all"))
            if not symbol and not all_mode:
                self._send_json(400, {"ok": False, "error": "Missing symbol parameter"})
                return

            script = os.path.join(ROOT, "fetch_margin.py")
            if not os.path.exists(script):
                self._send_json(200, {"ok": False, "error": "fetch_margin.py 不存在"})
                return

            py = _akshare_python()
            if all_mode:
                cmd = [py, script, "--all"]
            else:
                cmd = [py, script, symbol, name] if name else [py, script, symbol, symbol]
            # 融资融券为 36 个月末采样（每次 akshare 调用 ~1s + 导入/交易日历开销），
            # 实测常 >30s，放宽到 240s（仍小于研报/新闻量的 300s）以免被超时杀死。
            proc = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, timeout=240)
            out = (proc.stdout or "").strip()
            err = (proc.stderr or "").strip()

            if proc.returncode != 0:
                self._send_json(200, {"ok": False,
                                      "error": "抓取失败：%s" % (err or ("exit %d" % proc.returncode))})
                return

            if all_mode:
                self._send_json(200, {"ok": True, "mode": "all"})
                return

            data = None
            try:
                payload = json.loads(out)
                data = payload.get("data")
            except Exception:
                data = None
            if data is None:
                # 已抓取但无数据（外部源不可达 / 该股票无融资融券），如实回传空，绝不伪造
                self._send_json(200, {"ok": True, "symbol": symbol, "data": None,
                                      "empty": True,
                                      "error": "该股票暂无融资融券数据（外部数据源不可达或无覆盖）。"})
                return

            self._send_json(200, {"ok": True, "symbol": symbol, "data": data})

        except subprocess.TimeoutExpired:
            self._send_json(200, {"ok": False, "error": "抓取超时（>30s）。"})
        except Exception as e:
            import traceback
            traceback.print_exc()
            self._send_json(200, {"ok": False, "error": str(e)})

    def _handle_llm(self):
        try:
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length)
            params = json.loads(body.decode("utf-8", errors="replace"))

            system = params.get("system", "").strip()
            prompt = params.get("prompt", "").strip()
            want_json = bool(params.get("json", False))
            temperature = float(params.get("temperature", 0.6))
            max_tokens = int(params.get("max_tokens", 1200))

            if not prompt:
                self._send_json(400, {"ok": False, "error": "Missing prompt parameter"})
                return

            # Detect configuration first so we can return a clean, non-500 signal
            if not os.environ.get("LLM_API_KEY", "").strip():
                self._send_json(200, {
                    "ok": False,
                    "notConfigured": True,
                    "error": "LLM_API_KEY 未配置，无法生成定性叙述。请在环境变量中设置 LLM_API_KEY / LLM_BASE_URL / LLM_MODEL。",
                })
                return

            messages = []
            if system:
                messages.append({"role": "system", "content": system})
            user_content = prompt
            if want_json:
                user_content += "\n\n请仅返回一个合法的 JSON 对象（不要使用 markdown 代码块，不要额外解释）。"
            messages.append({"role": "user", "content": user_content})

            cache_key = _llm_cache_key(system, prompt, temperature, max_tokens)
            cached = _llm_cache_get(cache_key)
            if cached is not None:
                self._send_json(200, {"ok": True, "text": cached, "cached": True})
                return

            print(f"[LLM] Request received (json={want_json}, model={os.environ.get('LLM_MODEL', 'gpt-4o-mini')})")
            text = call_llm(messages, temperature=temperature, max_tokens=max_tokens)
            _llm_cache_set(cache_key, text)
            self._send_json(200, {"ok": True, "text": text})

        except Exception as e:
            import traceback
            traceback.print_exc()
            self._send_json(200, {"ok": False, "error": str(e)})

    def _handle_static_source(self, kind):
        # 宏观经济：实时拉取 akshare 指标；无覆盖的指标前端自动回退 sample。
        if kind == "macro":
            try:
                indicators = fetch_macro_indicators()
                self._send_json(200, {
                    "static": False,
                    "kind": "macro",
                    "indicators": indicators,
                    "fetchedAt": int(time.time() * 1000),
                    "source": "akshare",
                    "coverage": f"{len(indicators)}/{len(_MACRO_MAP)}",
                })
            except Exception as e:
                import traceback
                traceback.print_exc()
                self._send_json(200, {"static": False, "kind": "macro",
                                      "indicators": {}, "error": str(e)})
            return
        # 财经名人言论仍为静态快照
        label = "财经名人言论"
        self._send_json(200, {
            "static": True,
            "kind": kind,
            "message": label + "为静态快照，尚未接入实时源；重新生成数据文件后刷新本页即可更新。",
        })

    def _handle_fetch_observe(self):
        # 观察指标：创新红利比（创业板/中证红利）+ 巴菲特指数当前值，实时拉取 akshare。
        try:
            data = fetch_observe_data()
            self._send_json(200, data)
        except Exception as e:
            import traceback
            traceback.print_exc()
            self._send_json(200, {"ok": False, "error": str(e)})

    def _handle_save_user_data(self):
        # 把前端传来的全部持久化键（行情/买卖价/完整数据/笔记/SOTP/宏观等）原子写入磁盘。
        # 这是 file:// 下 localStorage 跨重启丢失的根治手段：数据在服务器本地文件，不在浏览器。
        try:
            length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(length) if length else b"{}"
            data = json.loads(body.decode("utf-8", errors="replace"))
            tmp = USER_DATA_FILE + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False)
            os.replace(tmp, USER_DATA_FILE)  # 原子替换，避免写一半被读
            # 增量：把「运行时 UI 新增的自选股」同步进受 git 跟踪的基线文件并本地提交。
            # best-effort（函数内部吞掉全部异常），失败不影响本次保存的成功返回。
            persist_runtime_watchlist(data)
            self._send_json(200, {"ok": True, "savedAt": datetime.now().isoformat(), "bytes": os.path.getsize(USER_DATA_FILE)})
        except Exception as e:
            import traceback
            traceback.print_exc()
            self._send_json(500, {"ok": False, "error": str(e)})

    def _handle_load_user_data(self):
        # 返回磁盘上的用户数据；不存在时明确返回 ok:false，前端回退到浏览器 localStorage。
        if os.path.exists(USER_DATA_FILE):
            try:
                with open(USER_DATA_FILE, "r", encoding="utf-8") as f:
                    data = json.load(f)
                self._send_json(200, {"ok": True, "data": data})
                return
            except Exception as e:
                self._send_json(500, {"ok": False, "error": str(e)})
                return
        self._send_json(200, {"ok": False, "data": None})

    def _read_body(self):
        """读取并丢弃请求体（某些路由不需要 body，但客户端已发送 Content-Length）。"""
        try:
            length = int(self.headers.get("Content-Length", 0) or 0)
            if length > 0:
                self.rfile.read(length)
        except Exception:
            pass

    def _send_json(self, status, data):
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(json.dumps(data, ensure_ascii=False).encode())

    def log_message(self, format, *args):
        # Suppress default log, use custom.
        # 注意：本方法也被 log_error 复用，而 send_error() 走的是
        # log_error("code %d, message %s", code, message)，此时 args[0] 是
        # HTTPStatus 枚举而非 str（如 404 请求 /favicon.ico）。旧写法直接对
        # args[0] 做 in 判断会抛 TypeError 打断请求线程，浏览器侧表现为
        # ERR_EMPTY_RESPONSE。这里先做类型判定再匹配。
        msg = args[0] if args else ""
        if isinstance(msg, str) and "/api/" in msg:
            print(f"  API: {msg}")
        else:
            pass  # Suppress static file logs

    def end_headers(self):
        # 开发预览：禁用静态/接口缓存，避免浏览器长期缓存旧 JS/CSS 导致「改了代码却看不到」
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        super().end_headers()


def main():
    print("=" * 50)
    print("  StockInsightNote Data Server")
    print("  Data Fetch + Static Files")
    print("=" * 50)
    print(f"  Root: {ROOT}")
    print(f"  Port: {PORT}")
    print(f"  API:  http://localhost:{PORT}/api/fetch")
    print(f"  Home: http://localhost:{PORT}/prototype.html")
    print("\n  Press Ctrl+C to stop\n")

    os.chdir(ROOT)  # Change to root directory so SimpleHTTPRequestHandler serves from there
    # 多线程服务器：避免浏览器 keep-alive 单连接阻塞后续请求（单线程 HTTPServer 会导致页面偶发打不开）
    server = http.server.ThreadingHTTPServer(("0.0.0.0", PORT), StockInsightNoteHandler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n  Server stopped.")
        server.server_close()


if __name__ == "__main__":
    main()
