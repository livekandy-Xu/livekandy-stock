#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""StockInsightNote Data Server - serves static files + data fetch API.
Usage: python data_server.py [port]
Default port: 8090

⚠️ DEPRECATED — 本文件已废弃，请勿再启动（勿被任何启动脚本引用）。
认证逻辑（bcrypt/会话/限流/网关/admin_create）已于 2026-08-23 移植进
data_server.py（8090，stdlib http.server），数据源改为 MySQL（db_user.py）。
本文件保留仅作历史参考；其认证库为 SQLite（违反 MySQL 铁律），不再使用。
"""
import sys
import os
import posixpath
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
import urllib.error
import time
import math
from datetime import datetime, timedelta, timezone
import sqlite3
import secrets

# 去除系统代理环境变量：本机 HTTP_PROXY/HTTPS_PROXY 指向本地开发代理(127.0.0.1:7897)，
# 会强塞 akshare / 腾讯财经等公网接口请求，导致返回残缺或失败（如股东户数只拿到 12 期、
# 行情接口越界崩溃）。LLM 接口已自行用 urllib ProxyHandler({}) 绕过代理，故全局去代理
# 不影响 LLM；akshare/腾讯直连后实测可达且数据完整。
for _pk in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):
    os.environ.pop(_pk, None)

def _parse_args():
    """解析启动参数：位置参数 PORT（兼容 Docker `python server_fastapi.py "$PORT"`），
    以及可选 `--host`（默认 0.0.0.0 保持原 Docker 行为；传 `--host ::` 可启用
    双栈使 localhost 解析到 ::1 时亦可访问）。也支持 `--host=::` 写法。"""
    port = 8090
    host = "0.0.0.0"
    args = sys.argv[1:]
    i = 0
    while i < len(args):
        a = args[i]
        if a == "--host":
            i += 1
            if i < len(args):
                host = args[i]
            else:
                raise SystemExit("--host requires an argument")
        elif a.startswith("--host="):
            host = a.split("=", 1)[1]
        elif a.lstrip("-").isdigit():
            port = int(a)
        # 其余未知参数（如未来扩展）忽略
        i += 1
    return port, host


PORT, HOST = _parse_args()
ROOT = os.path.dirname(os.path.abspath(__file__))

# FR0 安全止血：POST 请求体硬上限（1MB）。do_POST 入口统一拦截，超限返回 413。
# 后续 FR1 迁移 FastAPI 后会由框架级 limits 接管，此处仅为 stdlib 时期的临时防护。
# 例外：/api/user_state 是应用自身状态同步通道，需承载 full_data(数MB)+custom_stocks(数MB)
# 等大字段整包提交，单设更高上限，避免 Kandy 等大账户触发 413；其余端点仍守 1MB 止血线。
MAX_POST_BODY_BYTES = 1 * 1024 * 1024
MAX_POST_BODY_BYTES_STATE = 64 * 1024 * 1024  # /api/user_state 同步专用上限


def _load_dotenv():
    """无依赖读取项目根目录 .env，把键值注入 os.environ（已存在的环境变量不覆盖）。

    LLM 相关配置（LLM_API_KEY / LLM_BASE_URL / LLM_MODEL）只放本地 .env、不入库，
    因此服务端必须自行加载，否则 llm_configured() 恒为 False。
    文件缺失或格式异常一律静默跳过：没有 key 就走诚实降级，绝不影响服务启动。
    """
    p = os.path.join(ROOT, '.env')
    if not os.path.isfile(p):
        return
    try:
        with open(p, 'r', encoding='utf-8') as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith('#') or '=' not in line:
                    continue
                k, v = line.split('=', 1)
                k, v = k.strip(), v.strip()
                if k and k not in os.environ:
                    os.environ[k] = v
    except Exception:
        pass


_load_dotenv()
import bcrypt

# 用户本地数据（行情/买卖价/完整数据/笔记等）的磁盘落盘点。
# 由前端在每次变更时 POST 覆盖；即使页面以 file:// 双击打开，只要后端在运行，
# 数据就存到这里、跨浏览器重启保留。该文件不入库（见 .gitignore）。
# Docker 部署时通过 STOCKINSIGHT_USER_DATA 指向持久化 volume（默认仍在 ROOT，开发模式不变）。
USER_DATA_FILE = os.environ.get("STOCKINSIGHT_USER_DATA") or os.path.join(ROOT, "user_data.json")

# 写盘串行锁：/api/save_user_data 的前后端已改为「每请求唯一 tmp + os.replace」，
# 但 os.replace 之前的「写 tmp」仍需串行，避免多线程同时写各自 tmp 时磁盘 IO 争用
# 导致某一临时文件被截断/混合。仅锁写盘段，读路径(_api/load_user_data)不加锁以保持高并发。
_SAVE_LOCK = threading.Lock()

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

def _safe_float(seq, idx, default=0.0):
    """下标/取值安全转 float：下标越界、空串、非数字一律返回 default，绝不抛异常。"""
    try:
        if idx < 0 or idx >= len(seq):
            return default
        v = seq[idx]
        if v is None or v == "":
            return default
        return float(v)
    except (ValueError, TypeError):
        return default


def fetch_quote(market, code):
    """Fetch real-time quote from Tencent Finance.

    防御性加固（数据诚信铁律：源异常须降级，不应把整次抓取打成 500）：
    - 行情源偶发返回短行/缺字段/非数字（停牌、收盘间隙、限流、源抖动），旧实现
      `values[3]` 直接下标访问会 IndexError、非数字字段会 ValueError，整次抓取 500；
      现统一走 _safe_float，越界/空串/非数字降级为 0（与旧「空串→0」语义一致）。
    - 报文整体缺失 '="'"' 分隔（错误页/空响应）或网络异常，整体 try/except 降级为零值字典，
      让 dividends/financials/news 等后续步骤仍能完成，而非整批中止。
    """
    zero_quote = {"current_price": 0, "prev_close": 0, "pe_ttm": 0, "pb": 0,
                  "total_market_cap_yi": 0, "total_shares_yi": 0, "eps_ttm": 0}
    try:
        url = f"https://qt.gtimg.cn/q={market}{code}"
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        resp = urllib.request.urlopen(req, timeout=15)
        raw = resp.read().decode("gbk", errors="replace")
        parts = raw.strip().split('="', 1)
        if len(parts) < 2:
            # 源返回非预期报文（错误页/空响应）→ 降级而非崩溃
            return zero_quote
        values = parts[1].strip('";').split("~")

        price = _safe_float(values, 3)
        prev_close = _safe_float(values, 4)

        if market != "hk":
            pe_ttm = _safe_float(values, 39)
            total_mc = _safe_float(values, 45)
            pb = _safe_float(values, 46)
        else:
            pe_ttm = _safe_float(values, 39)
            total_mc = _safe_float(values, 44)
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
    except Exception as _qe:
        print(f"  [warn] fetch_quote failed ({market}{code}): {_qe} -> degrade to zero quote")
        return zero_quote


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
                    # 跳过无日期/非法行：row[0] 须为有效非空字符串，否则既会让后续
                    # sorted(None vs str) 抛 TypeError 触发整次 fetch 降级，也会把 None 写进
                    # price_history.dates 导致前端解析 new Date(...) 抛 Invalid time value。
                    if not row or len(row) < 5 or not isinstance(row[0], str) or not row[0]:
                        continue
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
    # 兜底：剔除任何日期非法的残留行（防御性，正常情况下上面的循环已过滤）
    unique = [p for p in unique if isinstance(p.get("date"), str) and p["date"]]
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
    使刷新后无需重抓即可渲染 六关 / 盈利与质量 / 行业赛道（覆盖全部股票）。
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
    # 已在离线文件中：若已达 5 年（≈20 季）则跳过；否则重抓补全（避免陈旧短数据被永久跳过，
    # 导致「更新完整数据」永远刷新不出 5 年单季 / FCF）。
    try:
        qf_path = os.path.join(ROOT, "js", "quarterly_financials.js")
        if os.path.exists(qf_path):
            txt = open(qf_path, encoding="utf-8", errors="replace").read()
            m = re.search(r"=\s*(\{.*\})\s*;", txt, re.S)
            if m:
                qf = json.loads(m.group(1))
                existing = qf.get("bySymbol", {}).get(symbol)
                if isinstance(existing, list) and len(existing) >= 20:
                    print(f"    Quarterly 已存在 {len(existing)} 期（≈5年），跳过抓取 {symbol}")
                    return []
                elif isinstance(existing, list) and existing:
                    print(f"    Quarterly 仅 {len(existing)} 期（<5年），重新抓取补全 {symbol}")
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
# Docker 部署时通过 STOCKINSIGHT_RUNTIME_WATCHLIST 指向持久化 volume（默认仍在 ROOT/js，
# 开发模式不变）。注意：容器内通常无 .git，写入仍生效但不会自动 git 提交（已有 try/except 兜底）。
RUNTIME_WATCHLIST_FILE = os.environ.get("STOCKINSIGHT_RUNTIME_WATCHLIST") or os.path.join(ROOT, "js", "user_watchlist_runtime.js")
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
            continue          # 种子股（real_data.js / extra_stocks.js）不进运行时基线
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


# ============= 累积型数据的覆盖防护 =============
# 背景（真实事故）：/api/save_user_data 是「整份替换」语义——前端把自己那份 localStorage
# 全量 POST 上来覆盖磁盘。但 localStorage 是**每个页面各自的快照**，而 scripts/ 下的补数脚本
# 直接改磁盘上的 user_data.json。于是出现这个竞态：
#   1. 用户开着页面（其快照里只有 55 只的完整数据）；
#   2. 脚本在磁盘上把数据补到 65 只；
#   3. 页面任意一次 setItem 触发保存，把陈旧的 55 只推上来 → 脚本补的 10 只被静默删除。
# 现场证据：根目录曾残留一个 savedAt 更新于主文件的 user_data.json.tmp，其中
#   - stockinsight_full_data 只有 55 只，缺的恰好是脚本补的 10 只 A 股；
#   - stockinsight_custom_stocks 虽然还是 49 条，但那 10 只已被掏成「全 0 / null」空壳
#     （completeness 打分 9 -> 0），即 buildStockFromCustomDetail(sym, {}) 的占位形态。
# 那次只是碰巧没走完 os.replace 才幸免。
#
# 对策：对下列**累积型键**改为「按 symbol 并集合并」，重叠时保留更完整的一份。
#   - stockinsight_full_data    ：每只股票的 K线/分红/财报快照；
#   - stockinsight_custom_stocks：自定义股详情快照，是 js/state.js 兜底建仓路径
#                                 （「自定义股兜底恢复」段）的**权威源**，被掏空会
#                                 直接导致 UI 退化为「需补充」。
# 两者语义上都是只增资产：用户「移除自选股」走的是 stockinsight_removed，不会、也不该
# 通过把这两个键里的条目抹成空壳来表达。因此并集不违背任何用户意图，而整份替换会真丢数据。
# 其它所有键（watchlist/quotes/notes/settings...）保持原有的整份替换语义不变。
FULL_DATA_STATE_KEY = "stockinsight_full_data"
CUSTOM_STOCKS_STATE_KEY = "stockinsight_custom_stocks"

# 受并集合并保护的键（值形态均为 symbol -> 记录 的字典）
_PROTECTED_MAP_KEYS = (FULL_DATA_STATE_KEY, CUSTOM_STOCKS_STATE_KEY)

# 打分用字段：与 js/sidebar.js.validateStockData 关注的字段保持一致
_FD_SCALAR_FIELDS = ("current_price", "pe_ttm", "total_market_cap_yi",
                     "total_shares_yi", "dps_ttm")


def _full_data_to_dict(val):
    """把 full_data 归一为 dict（symbol -> 记录）。无法得到 dict 时返回 None。

    复用 _rt_parse_deep：它能吃 dict、单重编码 JSON 字符串，以及历史上出现过的
    多重 JSON 编码字符串。这里额外要求最终必须是 dict（list 不是合法 full_data）。
    """
    parsed = _rt_parse_deep(val)
    return parsed if isinstance(parsed, dict) else None


def _record_score(rec):
    """给单只股票的完整数据记录打「完整度」分，用于重叠时保留更充实的一份。

    非 dict 记为 -1，保证任何合法记录都优先于损坏记录。
    """
    if not isinstance(rec, dict):
        return -1
    score = 0
    for field in _FD_SCALAR_FIELDS:
        if rec.get(field):          # None / 0 / '' 均视为缺失
            score += 1
    history = rec.get("price_history")
    if isinstance(history, dict) and history.get("closes"):
        score += 2                  # K线是评估的地基，权重最高
    if rec.get("dividends"):
        score += 1
    if rec.get("has_full_data"):
        score += 1
    return score


def _merge_symbol_map(incoming, existing):
    """按 symbol 并集合并两份「symbol -> 记录」映射。

    - 磁盘独有的 symbol：保留（防陈旧覆盖的核心）；
    - 两边都有：按 _record_score 取更完整的一份，同分取本次上传的（更新鲜）。

    返回 (merged, preserved, rescued)：
      preserved = 本次上传里没有、靠磁盘保住的 symbol；
      rescued   = 两边都有但上传版本更空、因此保留了磁盘版本的 symbol。
    """
    merged = dict(existing)
    rescued = []
    for symbol, record in incoming.items():
        if symbol not in merged:
            merged[symbol] = record
            continue
        if _record_score(record) >= _record_score(merged[symbol]):
            merged[symbol] = record     # 同分取新：本次上传更新鲜
        else:
            rescued.append(symbol)      # 上传的是空壳，保留磁盘上更完整的一份
    preserved = [s for s in merged if s not in incoming]
    return merged, preserved, rescued


def _merge_full_data_protected(data):
    """对累积型键（见 _PROTECTED_MAP_KEYS）做并集合并，防陈旧快照静默删数据。

    - 入参不含 / 无法解析这些键：原样返回，不做任何干预（不臆测、不补造）。
    - 合并结果以**单重编码 JSON 字符串**写回，维持与 localStorage 镜像一致的字符串契约
      （前端 loadFullDataMap / loadCustomStocksMap 走的都是 string -> dict）。
    - 磁盘只读一次，两个键共用，避免重复 IO。

    全程 best-effort：任何异常都吞掉并返回原始 data，绝不让防护逻辑本身弄坏保存。
    """
    try:
        if not isinstance(data, dict):
            return data
        state = data.get("state")
        if not isinstance(state, dict):
            return data

        # 先把本次负载里「存在且可解析」的受保护键收齐；一个都没有就不必读磁盘。
        incoming_maps = {}
        for key in _PROTECTED_MAP_KEYS:
            if key not in state:
                continue
            parsed = _full_data_to_dict(state.get(key))
            if parsed is not None:
                incoming_maps[key] = parsed
        if not incoming_maps:
            return data

        if not os.path.exists(USER_DATA_FILE):
            return data     # 首次保存，磁盘无历史可保护

        try:
            with open(USER_DATA_FILE, "r", encoding="utf-8") as f:
                disk = json.load(f)
        except Exception as e:
            # 磁盘文件读不动（损坏/占用）：退化为「只用本次上传」，不阻断保存
            print(f"  [warn] 覆盖防护：磁盘现有数据读取失败，跳过合并: {e}")
            return data

        disk_state = disk.get("state") if isinstance(disk, dict) else None
        if not isinstance(disk_state, dict):
            return data

        for key, incoming in incoming_maps.items():
            existing = _full_data_to_dict(disk_state.get(key)) or {}
            if not existing:
                continue    # 磁盘本来就没有，无可保护，省掉一次序列化

            merged, preserved, rescued = _merge_symbol_map(incoming, existing)
            if preserved or rescued:
                print(f"  [覆盖防护/{key}] 本次上传 {len(incoming)} 条 -> 合并后 {len(merged)} 条")
                if preserved:
                    print(f"    保留磁盘独有 {len(preserved)} 条: "
                          f"{', '.join(sorted(preserved)[:20])}"
                          f"{' ...' if len(preserved) > 20 else ''}")
                if rescued:
                    print(f"    上传为空壳、保留磁盘完整版 {len(rescued)} 条: "
                          f"{', '.join(sorted(rescued)[:20])}"
                          f"{' ...' if len(rescued) > 20 else ''}")

            state[key] = json.dumps(merged, ensure_ascii=False)
        return data
    except Exception as e:
        print(f"  [warn] _merge_full_data_protected failed: {e}")
        return data


def _fetch_stock_full_data_impl(code, market):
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

    # 5b. 行业归属（补全 watchlist 个股行业赛道卡；以 INDUSTRY_DATA 为准，此处作兜底）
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


def fetch_stock_full_data(code, market):
    """Fail-soft 编排包装：任一子步骤未预料的异常都降级为「字段完整 + _fetch_error 标记」的结果，
    绝不把整次 /api/fetch 打成 500（数据诚信铁律：降级而非整批崩溃）。"""
    try:
        return _fetch_stock_full_data_impl(code, market)
    except Exception as _e:
        _tb.print_exc()
        if market == "sh":
            _sym = f"{code}.SH"
        elif market == "sz":
            _sym = f"{code}.SZ"
        else:
            _sym = f"{code}.HK"
        _cur = "HK$" if market == "hk" else "\u00a5"
        print(f"  [ERROR] fetch_stock_full_data 未预料异常，降级返回最小完整结果: {_e}")
        return {
            "symbol": _sym,
            "name": "",
            "market": market,
            "currency": _cur,
            "current_price": 0,
            "prev_close": 0,
            "pe_ttm": 0,
            "pb": 0,
            "eps_ttm": 0,
            "total_market_cap_yi": 0,
            "total_shares_yi": 0,
            "dps_ttm": 0,
            "dividend_yield": 0,
            "dividends": [],
            "annual_dividends": {},
            "news": [],
            "price_history": {"dates": [], "closes": [], "highs": [], "lows": [], "raw_closes": []},
            "annual_financials": None,
            "sixgate": None,
            "industry": None,
            "quarterly": [],
            "_fetch_partial": True,
            "_fetch_error": str(_e),
        }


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
                        holders = recs[-20:]  # 近 20 期（约 5 年季频披露）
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


# ---- 多通道配置：免费主用 + 收费兜底 ----------------------------------------
# 设计意图：日常跑免费额度模型（智谱 GLM-4-Flash / DeepSeek 免费档等），
# 一旦免费额度耗尽 / 被限流 / key 失效，自动切到收费通道，业务无感。
#
#   通道 1（主 · 建议填免费模型）  LLM_API_KEY / LLM_BASE_URL / LLM_MODEL
#   通道 2（备 · 建议填收费模型）  LLM_FALLBACK_API_KEY / LLM_FALLBACK_BASE_URL / LLM_FALLBACK_MODEL
#
# 两个通道都只需 OpenAI 兼容的 /chat/completions，无需改动任何调用方。
# 只配主通道 = 退化为原有单通道行为（完全向后兼容）。

_LLM_DEFAULT_BASE = "https://api.openai.com/v1"
_LLM_DEFAULT_MODEL = "gpt-4o-mini"

# 触发「换下一个通道」的 HTTP 状态：额度/限流/鉴权/网关类
_LLM_FAILOVER_STATUS = {401, 402, 403, 408, 429, 500, 502, 503, 504}

# 触发「换下一个通道」的响应文案特征（各家额度耗尽的措辞不统一，做关键词兜底）
_LLM_FAILOVER_KEYWORDS = (
    "insufficient", "quota", "exceeded", "rate limit", "ratelimit",
    "too many requests", "balance", "expired", "unauthorized", "forbidden",
    "额度", "余额", "欠费", "限流", "超出", "已用完", "配额",
)


def _llm_providers():
    """按优先级返回已配置的通道列表。未配 key 的通道自动跳过。"""
    out = []
    primary = os.environ.get("LLM_API_KEY", "").strip()
    if primary:
        out.append({
            "name": "primary",
            "api_key": primary,
            "base_url": os.environ.get("LLM_BASE_URL", _LLM_DEFAULT_BASE).strip().rstrip("/") or _LLM_DEFAULT_BASE,
            "model": os.environ.get("LLM_MODEL", _LLM_DEFAULT_MODEL).strip() or _LLM_DEFAULT_MODEL,
        })
    fb = os.environ.get("LLM_FALLBACK_API_KEY", "").strip()
    if fb:
        out.append({
            "name": "fallback",
            "api_key": fb,
            "base_url": os.environ.get("LLM_FALLBACK_BASE_URL", _LLM_DEFAULT_BASE).strip().rstrip("/") or _LLM_DEFAULT_BASE,
            "model": os.environ.get("LLM_FALLBACK_MODEL", _LLM_DEFAULT_MODEL).strip() or _LLM_DEFAULT_MODEL,
        })
    return out


def llm_configured():
    """是否至少配置了一个可用通道。"""
    return len(_llm_providers()) > 0


def _llm_should_failover(err_text, status=None):
    """判断该错误是否值得切换到下一个通道（而非直接放弃）。"""
    if status is not None and status in _LLM_FAILOVER_STATUS:
        return True
    low = (err_text or "").lower()
    return any(k in low for k in _LLM_FAILOVER_KEYWORDS)


def _llm_call_one(provider, messages, temperature, max_tokens, timeout):
    """向单个通道发起请求。成功返回文本；失败抛 (RuntimeError, status) 语义异常。"""
    url = f"{provider['base_url']}/chat/completions"
    payload = {
        "model": provider["model"],
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {provider['api_key']}",
        },
        method="POST",
    )
    try:
        # 绕过本机系统代理：HTTP_PROXY/HTTPS_PROXY 指向的本地代理会让所有出站请求失败。
        _no_proxy = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        resp = _no_proxy.open(req, timeout=timeout)
        raw = resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as e:
        body = ""
        try:
            body = e.read().decode("utf-8", errors="replace")[:400]
        except Exception:
            pass
        raise _LLMProviderError(f"HTTP {e.code}: {body or e.reason}", status=e.code)
    except Exception as e:
        # 网络错误 / 超时 → 一律视为可切换
        raise _LLMProviderError(f"{type(e).__name__}: {e}", status=503)

    data = json.loads(raw)
    # 部分兼容实现会以 HTTP 200 + body.error 的形式返回额度问题
    if isinstance(data, dict) and data.get("error"):
        raise _LLMProviderError(f"provider error: {json.dumps(data['error'], ensure_ascii=False)[:300]}")
    try:
        return data["choices"][0]["message"]["content"]
    except Exception:
        raise _LLMProviderError(f"unexpected response shape: {raw[:300]}")


class _LLMProviderError(RuntimeError):
    def __init__(self, msg, status=None):
        super().__init__(msg)
        self.status = status


def call_llm_ex(messages, temperature=0.6, max_tokens=1200, timeout=60):
    """多通道调用。返回 (text, meta)。

    meta = {provider, model, fellBack, attempts:[{provider, error}]}
    主通道失败且属于「额度/限流/鉴权/网关」类时自动尝试备用通道。
    """
    providers = _llm_providers()
    if not providers:
        raise RuntimeError("LLM_API_KEY not configured")

    attempts = []
    last_err = None
    for i, p in enumerate(providers):
        try:
            text = _llm_call_one(p, messages, temperature, max_tokens, timeout)
            return text, {
                "provider": p["name"],
                "model": p["model"],
                "fellBack": i > 0,
                "attempts": attempts,
            }
        except _LLMProviderError as e:
            last_err = e
            attempts.append({"provider": p["name"], "error": str(e)[:300]})
            is_last = (i == len(providers) - 1)
            if is_last:
                break
            if not _llm_should_failover(str(e), getattr(e, "status", None)):
                break  # 非额度/限流类错误（如 prompt 违规），换通道也没用
            print(f"[LLM] provider '{p['name']}' failed ({str(e)[:120]}) → 切换下一通道")

    detail = "；".join(f"{a['provider']}: {a['error'][:120]}" for a in attempts)
    raise RuntimeError(detail or (str(last_err) if last_err else "LLM 调用失败"))


def call_llm(messages, temperature=0.6, max_tokens=1200, timeout=60):
    """向后兼容包装：只返回文本。新代码建议用 call_llm_ex 以拿到通道信息。"""
    text, _meta = call_llm_ex(messages, temperature=temperature, max_tokens=max_tokens, timeout=timeout)
    return text


# ============== 关键人物言论：新闻正文原话抽取（诚实标注·非生成） ==============
# 铁律：LLM 只从新闻正文里「抽取」当事人本人已说出的原话，绝不生成、不改写、不归纳成
# 「当事人说过的话」。抽取结果在前端一律标注「原文引述·经 AI 抽取（源自新闻正文，非生成）」，
# 并始终保留原始新闻链接 +「原文待核」。任何环节失败（无 key / 无正文 / 超时 / 解析失败）
# 只做降级——保持该条 remark 原样——不编造、不崩溃。

def _fetch_article_body(url):
    """抓取新闻详情页正文（绕过本机系统代理）。失败一律返回空串，由调用方降级。"""
    if not url or not str(url).startswith('http'):
        return ''
    try:
        req = urllib.request.Request(str(url), headers={
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            'Referer': 'https://finance.eastmoney.com/',
        }, method='GET')
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(req, timeout=20) as r:
            html = r.read().decode('utf-8', errors='replace')
        text = ''
        m = re.search(r'<meta[^>]+name=["\']description["\'][^>]+content=["\']([^"\']+)', html, re.I)
        if m:
            text += m.group(1) + '\n'
        ps = re.findall(r'<p[^>]*>(.*?)</p>', html, re.S | re.I)
        body = ' '.join(re.sub(r'<[^>]+>', '', p) for p in ps)
        text += re.sub(r'\s+', ' ', body).strip()
        return text[:4000]
    except Exception:
        return ''


def _llm_text(ret):
    """兼容 call_llm_ex 的 (text, meta) 与 call_llm 的纯文本返回。"""
    if isinstance(ret, tuple):
        return ret[0] if ret else ''
    return ret


def enrich_remarks_with_quotes(remarks, fetch_body=None, call_llm=None, max_calls=15):
    """给 speech 类 remark 用 LLM 从新闻正文抽取当事人本人原话。

    Args:
        remarks: {person: [remark, ...]}，remark 为 fetch_exec_remarks.py 产出的 dict。
        fetch_body: 正文抓取函数，默认 _fetch_article_body（单测可注入）。
        call_llm: LLM 调用函数，默认 call_llm_ex；未配 key 时为 None（单测可注入）。
        max_calls: 单次请求最多发起的 LLM 调用次数，控成本。

    Returns:
        bool: 是否至少成功抽取到一条原话。无 key / 无正文 / 异常 → 诚实降级（不动该条）。
    """
    if not isinstance(remarks, dict):
        return False
    if fetch_body is None:
        fetch_body = _fetch_article_body
    if call_llm is None:
        call_llm = call_llm_ex if llm_configured() else None
    if call_llm is None:
        return False

    attempts = 0   # LLM 调用次数（含无果调用），用于封顶控成本
    hits = 0       # 成功抽到原话的条数，决定返回值
    for person, items in remarks.items():
        if attempts >= max_calls:
            break
        if not isinstance(items, list):
            continue
        for r in items:
            if attempts >= max_calls:
                break
            if not isinstance(r, dict):
                continue
            # 只处理「本人言辞」信号条目：公开活动 / 他人提及本就不该有本人原话
            if r.get('speech_signal') != 'speech' or not r.get('url'):
                continue
            body = fetch_body(r['url'])
            if not body:
                continue
            try:
                prompt = (
                    f"从以下新闻正文中，抽取【{person}】本人说出的原话（直接引语，保留原文引号与措辞，不要改写、不要归纳）。"
                    f"只返回该人本人原话；若正文只是他人谈论{person}或描述官方活动、无{person}本人原话，返回空数组。\n\n"
                    f"新闻正文：\n{body}\n\n"
                    f"请仅返回一个合法 JSON 对象，形如 {{\"quotes\":[\"原话1\",\"原话2\"]}}，"
                    f"不要 markdown 代码块、不要额外解释。"
                )
                attempts += 1
                text = _llm_text(call_llm(
                    [{"role": "user", "content": prompt}],
                    temperature=0.2, max_tokens=600, timeout=40))
                m = re.search(r'\{.*\}', text or '', re.S)
                data = json.loads(m.group(0)) if m else {}
                quotes = data.get('quotes') or [] if isinstance(data, dict) else []
                if isinstance(quotes, list) and quotes:
                    r['quotes'] = [str(q) for q in quotes][:5]
                    r['llm'] = True
                    hits += 1
            except Exception:
                # 单条失败不影响其余条目：保持该 remark 原样（无 quotes 字段）
                continue
    return hits > 0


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

# =====================================================================
# FastAPI transport layer (replaces http.server.StockInsightNoteHandler)
# 上方所有业务逻辑（helper / LLM 双通道 / 宏微观抓取 / 归档接口等）均逐字
# 保留自 data_server.py（stdlib 版）；本层仅用 FastAPI + uvicorn 重写传输层，
# 并保留 FR0 安全止血、CORS、no-store 以及完全相同的端点行为与响应形态。
# =====================================================================

import asyncio
import traceback as _tb
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, FileResponse, Response, RedirectResponse, StreamingResponse
import uvicorn

app = FastAPI(title="StockInsightNote Data Server (FastAPI)")


# ----------------------------------------------------------------------
# FR0 安全止血：路径归一化 + 静态白名单 + 敏感路径强制 404
# 与 data_server.py 的 _normalize_path / _is_sensitive_path /
# _is_static_whitelisted 完全一致。
# ----------------------------------------------------------------------
def _normalize_path(raw_path):
    path = urllib.parse.urlsplit(raw_path).path
    path = path.replace("\\", "/")
    path = posixpath.normpath(path)
    return path


def _is_sensitive_path(norm):
    segments = [s for s in norm.split("/") if s]
    basename = segments[-1] if segments else ""
    if ".env" in segments:
        return True
    if "user_data.json" in segments:
        return True
    if ".git" in segments:
        return True
    if basename.endswith((".py", ".db", ".md", ".bak", ".json")):
        return True
    return False


def _is_static_whitelisted(norm):
    exact = {
        "/prototype.html",
        "/data_inventory.html",
        "/multi_opinion.html",
        "/homepage.html",
        "/login.html",
        "/favicon.ico",
    }
    if norm in exact:
        return True
    for prefix in ("/js/", "/assets/", "/api/"):
        if norm.startswith(prefix):
            return True
    if norm.endswith(".css"):
        return True
    # T5/FR4：按扩展名放行前端静态资源（含根目录数据 JS、图片、字体、sourcemap）。
    # 安全纵深：敏感路径（.py/.db/.md/.bak/.json/.env/.git/user_data.json）
    # 由 _is_sensitive_path 优先判定并 404，故此处扩展名放行安全。
    if norm.rsplit("/", 1)[-1].endswith(
        (".js", ".svg", ".png", ".jpg", ".jpeg", ".gif", ".ico",
         ".woff", ".woff2", ".map", ".webp")
    ):
        return True
    return False


# ---- 安全响应构造（含 no-store + CORS，与原 end_headers 一致）----
def _security_headers(headers):
    headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    headers["Pragma"] = "no-cache"
    headers["Access-Control-Allow-Origin"] = "*"
    return headers


def _fr0_response(status, message=""):
    headers = {}
    _security_headers(headers)
    return Response(status_code=status, content=message, headers=headers)


def _options_response():
    headers = {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
    }
    _security_headers(headers)
    return Response(status_code=200, content="", headers=headers)


def _send_json(status, data):
    return JSONResponse(status_code=status, content=data,
                        media_type="application/json; charset=utf-8")


# ----------------------------------------------------------------------
# FR2 账号体系：SQLite(WAL) 用户/会话 + 会话网关 + 登录限流
# 密码使用 bcrypt（绝不自写哈希）。会话用 DB 存储的随机 token（可立即踢下线）。
# ----------------------------------------------------------------------
# 认证库落盘点。Docker 部署时通过 STOCKINSIGHT_DB 指向持久化 volume（默认仍在 ROOT，
# 开发模式不变）。账号 / 会话 / 笔记等用户关键数据均存于此，必须随 volume 持久化。
DB_PATH = os.environ.get("STOCKINSIGHT_DB") or os.path.join(ROOT, "stockinsight.db")
SESSION_COOKIE = "si_session"
SESSION_TTL_DAYS = 30
_DEPLOY_PUBLIC = os.environ.get("DEPLOY_PUBLIC") == "1"
_PUBLIC_APIS = {"/api/health", "/api/auth/login", "/api/llm/ask"}


def _db_conn():
    conn = sqlite3.connect(DB_PATH, timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    return conn


def _init_auth_db():
    conn = _db_conn()
    try:
        conn.executescript("""
        CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY,
          username TEXT UNIQUE NOT NULL,
          email TEXT,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'user',
          status TEXT NOT NULL DEFAULT 'active',
          created_at TEXT NOT NULL,
          last_login_at TEXT
        );
        CREATE TABLE IF NOT EXISTS sessions (
          token TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL,
          created_at TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          user_agent TEXT,
          ip TEXT,
          FOREIGN KEY(user_id) REFERENCES users(id)
        );
        CREATE TABLE IF NOT EXISTS user_state (
          user_id INTEGER NOT NULL,
          key TEXT NOT NULL,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY(user_id, key),
          FOREIGN KEY(user_id) REFERENCES users(id)
        );
        CREATE TABLE IF NOT EXISTS market_cache (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS llm_quota (
          user_id INTEGER NOT NULL,
          day TEXT NOT NULL,
          used INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY(user_id, day),
          FOREIGN KEY(user_id) REFERENCES users(id)
        );
        """)
        conn.commit()
    finally:
        conn.close()


def _ensure_seed_admin():
    """首批：若 users 表为空，种子 Kandy 管理员账号（ID Kandy / 密码 kandy1221）。"""
    conn = _db_conn()
    try:
        if conn.execute("SELECT COUNT(*) AS c FROM users").fetchone()["c"] == 0:
            ph = bcrypt.hashpw(b"kandy1221", bcrypt.gensalt()).decode("utf-8")
            conn.execute(
                "INSERT INTO users(username,email,password_hash,role,status,created_at) "
                "VALUES(?,?,?,?,?,?)",
                ("Kandy", None, ph, "admin", "active", datetime.now(timezone.utc).isoformat()))
            conn.commit()
    finally:
        conn.close()


def _create_session(user_id, ua, ip):
    token = secrets.token_hex(32)
    now = datetime.now(timezone.utc)
    exp = now + timedelta(days=SESSION_TTL_DAYS)
    conn = _db_conn()
    try:
        conn.execute(
            "INSERT INTO sessions(token,user_id,created_at,expires_at,user_agent,ip) "
            "VALUES(?,?,?,?,?,?)",
            (token, user_id, now.isoformat(), exp.isoformat(), ua, ip))
        conn.commit()
    finally:
        conn.close()
    return token, exp


def _get_session_user(token):
    if not token:
        return None
    conn = _db_conn()
    try:
        row = conn.execute(
            "SELECT s.user_id,u.username,u.role,u.status,s.expires_at FROM sessions s "
            "JOIN users u ON u.id=s.user_id WHERE s.token=?", (token,)).fetchone()
        if not row:
            return None
        try:
            exp = datetime.fromisoformat(row["expires_at"]) if row["expires_at"] else None
        except Exception:
            exp = None
        if exp and exp < datetime.now(timezone.utc):
            conn.execute("DELETE FROM sessions WHERE token=?", (token,))
            conn.commit()
            return None
        return {"user_id": row["user_id"], "username": row["username"],
                "role": row["role"], "status": row["status"]}
    finally:
        conn.close()


def _get_union_universe():
    """并集所有用户在 user_state 中的 stockinsight_watchlist，按 symbol 去重。T4 共享管线。"""
    out = {}
    try:
        conn = _db_conn()
        try:
            rows = conn.execute(
                "SELECT value FROM user_state WHERE key=?",
                ("stockinsight_watchlist",)).fetchall()
            for r in rows:
                try:
                    arr = json.loads(r["value"])
                except Exception:
                    continue
                items = arr if isinstance(arr, list) else ([arr] if isinstance(arr, dict) else [])
                for it in items:
                    sym = it.get("symbol") if isinstance(it, dict) else (it if isinstance(it, str) else None)
                    if not sym:
                        continue
                    sym = str(sym)
                    if sym in out:
                        continue
                    name = it.get("name", "") if isinstance(it, dict) else ""
                    market = (it.get("market") if isinstance(it, dict) else None) or ("hk" if sym.endswith(".HK") else "a")
                    out[sym] = {"symbol": sym, "name": name, "market": market}
        finally:
            conn.close()
    except Exception:
        pass
    return list(out.values())


_RATE_LIMIT = {}
def _rate_limit(key, max_calls=1, window=60):
    now = time.time()
    hist = [t for t in _RATE_LIMIT.get(key, []) if now - t < window]
    if len(hist) >= max_calls:
        return False
    hist.append(now)
    _RATE_LIMIT[key] = hist
    return True


def _delete_session(token):
    if not token:
        return
    conn = _db_conn()
    try:
        conn.execute("DELETE FROM sessions WHERE token=?", (token,))
        conn.commit()
    finally:
        conn.close()


def _set_session_cookie(response, token, exp):
    max_age = max(1, int((exp - datetime.now(timezone.utc)).total_seconds()))
    attrs = "HttpOnly; SameSite=Lax; Path=/; Max-Age=%d" % max_age
    if _DEPLOY_PUBLIC:
        attrs += "; Secure"
    response.headers["Set-Cookie"] = "%s=%s; %s" % (SESSION_COOKIE, token, attrs)


def _clear_session_cookie(response):
    response.headers["Set-Cookie"] = "%s=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0" % SESSION_COOKIE


# 登录限流（同 ip+账号 5 次失败锁 15 分钟；内存级，LAN MVP 可接受，重启失效）
_login_lock = threading.Lock()
_login_fails = {}
MAX_FAILS = 5
LOCK_WINDOW = 900


def _check_lock(ip, username):
    key = (ip, username)
    with _login_lock:
        rec = _login_fails.get(key)
        if not rec:
            return False
        if (time.time() - rec[1]) >= LOCK_WINDOW:
            _login_fails.pop(key, None)
            return False
        return rec[0] >= MAX_FAILS


def _register_fail(ip, username):
    with _login_lock:
        rec = _login_fails.get((ip, username))
        if not rec:
            _login_fails[(ip, username)] = [1, time.time()]
        else:
            rec[0] += 1


def _clear_fail(ip, username):
    with _login_lock:
        _login_fails.pop((ip, username), None)


def _do_auth_login(raw, request):
    try:
        params = json.loads(raw.decode("utf-8", errors="replace")) if raw else {}
    except Exception:
        params = {}
    username = (params.get("username") or "").strip()
    password = params.get("password") or ""
    ip = (request.client.host if request.client else "")
    ua = request.headers.get("User-Agent", "")
    if not username or not password:
        return _send_json(400, {"ok": False, "error": "用户名与密码必填"})
    if _check_lock(ip, username):
        return _send_json(429, {"ok": False, "error": "尝试过于频繁，请 15 分钟后再试"})
    conn = _db_conn()
    try:
        row = conn.execute(
            "SELECT id,password_hash,role,status FROM users WHERE username=?",
            (username,)).fetchone()
    finally:
        conn.close()
    if not row or row["status"] != "active":
        _register_fail(ip, username)
        return _send_json(401, {"ok": False, "error": "用户名或密码错误"})
    try:
        ok = bcrypt.checkpw(password.encode("utf-8"), row["password_hash"].encode("utf-8"))
    except Exception:
        ok = False
    if not ok:
        _register_fail(ip, username)
        return _send_json(401, {"ok": False, "error": "用户名或密码错误"})
    _clear_fail(ip, username)
    token, exp = _create_session(row["id"], ua, ip)
    conn = _db_conn()
    try:
        conn.execute("UPDATE users SET last_login_at=? WHERE id=?",
                     (datetime.now(timezone.utc).isoformat(), row["id"]))
        conn.commit()
    finally:
        conn.close()
    resp = _send_json(200, {"ok": True, "username": username, "role": row["role"]})
    _set_session_cookie(resp, token, exp)
    return resp


def _do_auth_logout(raw, request):
    _delete_session(request.cookies.get(SESSION_COOKIE))
    resp = _send_json(200, {"ok": True})
    _clear_session_cookie(resp)
    return resp


def _do_auth_me(request):
    u = _get_session_user(request.cookies.get(SESSION_COOKIE))
    if not u:
        return _send_json(401, {"ok": False, "error": "unauthorized"})
    return _send_json(200, {"ok": True, "username": u["username"],
                            "role": u["role"], "user_id": u["user_id"]})


def _do_auth_admin_create(raw, request):
    u = _get_session_user(request.cookies.get(SESSION_COOKIE))
    if not u:
        return _send_json(401, {"ok": False, "error": "unauthorized"})
    if u["role"] != "admin":
        return _send_json(403, {"ok": False, "error": "仅管理员可开号"})
    try:
        params = json.loads(raw.decode("utf-8", errors="replace")) if raw else {}
    except Exception:
        params = {}
    username = (params.get("username") or "").strip()
    password = params.get("password") or ""
    email = (params.get("email") or "").strip() or None
    if not username or len(password) < 6:
        return _send_json(400, {"ok": False, "error": "用户名必填，密码至少6位"})
    conn = _db_conn()
    try:
        if conn.execute("SELECT 1 FROM users WHERE username=?", (username,)).fetchone():
            return _send_json(409, {"ok": False, "error": "用户名已存在"})
        ph = bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
        conn.execute(
            "INSERT INTO users(username,email,password_hash,role,status,created_at) "
            "VALUES(?,?,?,?,?,?)",
            (username, email, ph, "user", "active", datetime.now(timezone.utc).isoformat()))
        conn.commit()
    finally:
        conn.close()
    return _send_json(200, {"ok": True, "username": username})


def _do_auth_change_password(raw, request):
    u = _get_session_user(request.cookies.get(SESSION_COOKIE))
    if not u:
        return _send_json(401, {"ok": False, "error": "unauthorized"})
    try:
        params = json.loads(raw.decode("utf-8", errors="replace")) if raw else {}
    except Exception:
        params = {}
    old = params.get("old_password") or ""
    new = params.get("new_password") or ""
    if len(new) < 6:
        return _send_json(400, {"ok": False, "error": "新密码至少6位"})
    conn = _db_conn()
    try:
        row = conn.execute("SELECT password_hash FROM users WHERE id=?",
                           (u["user_id"],)).fetchone()
        if not row or not bcrypt.checkpw(old.encode("utf-8"), row["password_hash"].encode("utf-8")):
            return _send_json(401, {"ok": False, "error": "原密码错误"})
        ph = bcrypt.hashpw(new.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
        conn.execute("UPDATE users SET password_hash=? WHERE id=?", (ph, u["user_id"]))
        conn.execute("DELETE FROM sessions WHERE user_id=?", (u["user_id"],))
        conn.commit()
    finally:
        conn.close()
    return _send_json(200, {"ok": True})


def _auth_gate(norm, request):
    """会话网关：未登录访问受控资源时拦截。返回 None 表示放行。"""
    user = _get_session_user(request.cookies.get(SESSION_COOKIE))
    if norm.startswith("/api/"):
        if norm in _PUBLIC_APIS:
            return None
        if not user:
            return _send_json(401, {"ok": False, "error": "unauthorized"})
        return None
    if norm.endswith(".html"):
        if norm == "/login.html":
            return None
        if not user:
            return RedirectResponse(
                url="/login.html?next=" + urllib.parse.quote(norm),
                status_code=302,
                headers={"Cache-Control": "no-store"})
    return None


# ----------------------------------------------------------------------
# 归档仓只读接口（GET /api/archive/*）
# 原 _handle_archive 的逐行移植；self -> request，_send_json 同义。
# ----------------------------------------------------------------------
def _handle_archive(request):
    try:
        import archive_db as adb
    except Exception as e:
        return _send_json(200, {"ok": False, "error": "archive_db 不可用: %s" % e})

    db_file = getattr(adb, "DB_PATH", "")
    if not os.path.exists(db_file):
        return _send_json(200, {"ok": False, "error": "归档库尚未建立，请先运行 update_archive.py"})

    parsed = urllib.parse.urlparse(
        request.url.path + ("?" + request.url.query if request.url.query else ""))
    qs = urllib.parse.parse_qs(parsed.query)
    symbol = (qs.get("symbol", [""])[0] or "").strip()
    try:
        limit = max(1, min(int(qs.get("limit", ["200"])[0]), 2000))
    except Exception:
        limit = 200
    route = parsed.path[len("/api/archive/"):].strip("/")

    conn = None
    try:
        conn = adb.connect()
        if route == "stats":
            return _send_json(200, {"ok": True, "stats": adb.stats(conn)})

        if route in ("reports", "filings"):
            if route == "reports":
                sql = ("SELECT r.doc_id, r.symbol, r.publish_date, r.org_short, r.org_name,"
                       "       r.author, r.rating_raw, r.rating_norm, r.target_price,"
                       "       r.report_type, d.title, d.pdf_path, d.pdf_bytes,"
                       "       d.text_chars, d.text_status, d.source_url "
                       "FROM research_reports r JOIN documents d ON d.doc_id=r.doc_id ")
                order = " ORDER BY r.publish_date DESC LIMIT ?"
                where = "WHERE r.symbol=? " if symbol else ""
            else:
                sql = ("SELECT f.doc_id, f.symbol, f.ann_date, f.title, f.filing_type,"
                       "       f.period, f.market, d.pdf_path, d.pdf_bytes,"
                       "       d.text_chars, d.text_status, d.source_url "
                       "FROM filings f JOIN documents d ON d.doc_id=f.doc_id ")
                order = " ORDER BY f.ann_date DESC LIMIT ?"
                where = "WHERE f.symbol=? " if symbol else ""
            args = ([symbol, limit] if symbol else [limit])
            rows = [dict(r) for r in conn.execute(sql + where + order, args)]
            return _send_json(200, {"ok": True, "count": len(rows), "items": rows})

        if route == "doc":
            doc_id = (qs.get("id", [""])[0] or "").strip()
            if not doc_id:
                return _send_json(400, {"ok": False, "error": "缺少 id 参数"})
            row = conn.execute(
                "SELECT doc_id, doc_kind, symbol, title, publish_date, source,"
                "       source_url, pdf_path, pdf_bytes, text_content, text_chars,"
                "       text_status, note FROM documents WHERE doc_id=?",
                (doc_id,)).fetchone()
            if not row:
                return _send_json(404, {"ok": False, "error": "文档不存在"})
            return _send_json(200, {"ok": True, "doc": dict(row)})

        if route == "pdf":
            doc_id = (qs.get("id", [""])[0] or "").strip()
            row = conn.execute(
                "SELECT pdf_path FROM documents WHERE doc_id=?", (doc_id,)).fetchone()
            rel = (row["pdf_path"] if row else None)
            if not rel:
                return _send_json(404, {"ok": False, "error": "该文档尚未下载 PDF"})
            base = os.path.dirname(os.path.abspath(__file__))
            path = os.path.normpath(os.path.join(base, rel))
            pdf_root = os.path.normpath(os.path.join(base, "data", "pdf"))
            if not path.startswith(pdf_root) or not os.path.exists(path):
                return _send_json(404, {"ok": False, "error": "PDF 文件不存在"})
            data = open(path, "rb").read()
            # Content-Disposition 文件名按 RFC 5987 做 UTF-8 百分号编码，避免中文/非
            # latin-1 字符触发 Starlette header 编码异常（原 stdlib 版对中文文件名亦会在
            # send_header 处抛 UnicodeEncodeError，导致 PDF 下发出 500/连接重置）。
            # filename* 为浏览器首选，filename 兜底用 ASCII，保证 header 可 latin-1 编码。
            _fname = os.path.basename(path)
            _disp = 'inline; filename="download.pdf"; filename*=UTF-8\'\'%s' % urllib.parse.quote(_fname)
            return Response(
                content=data,
                media_type="application/pdf",
                headers={"Content-Disposition": _disp})

        return _send_json(404, {"ok": False, "error": "未知归档接口: %s" % route})
    except Exception as e:
        _tb.print_exc()
        return _send_json(200, {"ok": False, "error": str(e)})
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass


# ----------------------------------------------------------------------
# 数据清单/血缘（GET /api/data_inventory）
# 原 _handle_data_inventory 逐字移植。
# ----------------------------------------------------------------------
def _handle_data_inventory():
    import re
    base = ROOT

    def _extract_js_value(txt):
        txt = re.sub(r"/\*.*?\*/", "", txt, flags=re.S)
        txt = re.sub(r"//[^\n]*", "", txt)
        i = txt.find("=")
        while i != -1:
            j = i + 1
            while j < len(txt) and txt[j] in " \t\r\n":
                j += 1
            if j < len(txt) and txt[j] in "{[":
                depth, instr, start, k = 0, None, j, j
                while k < len(txt):
                    c = txt[k]
                    if instr:
                        if c == "\\":
                            k += 2
                            continue
                        if c == instr:
                            instr = None
                    else:
                        if c in "\"'":
                            instr = c
                        elif c in "{[":
                            depth += 1
                        elif c in "}]":
                            depth -= 1
                            if depth == 0:
                                return txt[start:k + 1]
                    k += 1
                return None
            i = txt.find("=", i + 1)
        return None

    # ---- 1) 全局刷新时间 ----
    generated_at, meta_src = "", ""
    meta_path = os.path.join(base, "js", "data_meta.js")
    if os.path.exists(meta_path):
        mt = open(meta_path, encoding="utf-8").read()
        m = re.search(r'"generatedAt"\s*:\s*"([^"]+)"', mt)
        if m:
            generated_at = m.group(1)
        m = re.search(r'"source"\s*:\s*"([^"]+)"', mt)
        if m:
            meta_src = m.group(1)

    # ---- 2) 静态数据模块（5 类 + 关键交叉源）----
    MODULES = [
        ("年报", "年报五类提要", "js/report_narrative.js", False),
        ("季报", "单季财报(QUARTERLY_FINANCIALS)", "js/quarterly_financials.js", False),
        ("研报", "分析师一致预期", "js/analyst_forecast.js", False),
        ("新闻", "新闻情绪计数", "js/news_count.js", False),
        ("交叉源", "北向持仓(NORTHBOUND_DATA)", "js/northbound_data.js", False),
        ("交叉源", "六关/年度(LIVE_FINANCIALS)", "js/live_financials.js", False),
        ("交叉源", "海外营收占比(REGION_SPLIT_REAL)", "js/region_split_real.js", False),
        ("行情", "实时行情(腾讯财经/akshare/westock)", "", True),
    ]
    modules = []
    for category, label, rel, live in MODULES:
        entry = {"category": category, "label": label, "file": rel,
                 "source": "", "asof": "", "symbols": None, "periods": None,
                 "gaps": None, "live": live, "note": ""}
        if live:
            entry["source"] = "腾讯财经 newfqkline / akshare / 腾讯自选股 westock（实时拉取）"
            entry["asof"] = "实时"
            entry["note"] = "行情为实时类，无离线落盘；更新时间=实时"
            modules.append(entry)
            continue
        fpath = os.path.join(base, rel)
        if not os.path.exists(fpath):
            entry["note"] = "文件不存在"
            modules.append(entry)
            continue
        txt = open(fpath, encoding="utf-8").read()
        for line in txt.splitlines()[:12]:
            if "来源" in line or "source" in line.lower():
                s = line.strip().lstrip("/").strip()
                if s.lower().startswith('"source":'):
                    s = s[len('"source":'):].strip().strip('"')
                entry["source"] = s
                break
        block = _extract_js_value(txt)
        obj = None
        if block:
            try:
                obj = json.loads(block)
            except Exception:
                obj = None
        if obj is None:
            top = re.findall(r'"\d{4,6}\.(?:SZ|SH|HK|BJ)"\s*:\s*\{', txt)
            if not top:
                top = re.findall(r'^\s*"[^"]+"\s*:\s*\{', txt, re.M)
            if top:
                entry["symbols"] = len(top)
                entry["note"] = "覆盖按顶层键估算（含 JS 构造未全解析）"
            else:
                entry["note"] = "未解析为 JSON（含函数/语法），仅统计文件存在"
        if not entry["asof"] and not live:
            entry["asof"] = generated_at or "—"
        if isinstance(obj, dict):
            sym_src = obj.get("bySymbol")
            if isinstance(sym_src, dict):
                entry["symbols"] = len(sym_src)
                lens = [len(v) for v in sym_src.values() if isinstance(v, list)]
                if lens:
                    entry["periods"] = max(lens)
                asofs = [v.get("asof") for v in sym_src.values()
                         if isinstance(v, dict) and v.get("asof")]
                if asofs:
                    entry["asof"] = max(asofs)
            else:
                entry["symbols"] = len(obj)
            for k in ("asof", "generatedAt", "updatedAt"):
                if isinstance(obj.get(k), str) and not entry["asof"]:
                    entry["asof"] = obj[k]
            if isinstance(obj.get("source"), str) and not entry["source"]:
                entry["source"] = obj["source"]
        elif isinstance(obj, list):
            entry["symbols"] = len(obj)
        elif obj is None and not entry["note"]:
            entry["note"] = "未解析为 JSON（含函数/语法），仅统计文件存在"
        modules.append(entry)

    # ---- 3) archive.db 覆盖（年报在 filings.filing_type，研报在 research_reports）----
    archive = {"ok": False, "note": ""}
    annual_c = annual_mx = interim_c = research_c = research_mx = filings_c = filings_mx = 0
    research_sym = research_hk = target_nonnull = 0
    try:
        import archive_db as adb
        db_file = getattr(adb, "DB_PATH", "")
        if os.path.exists(db_file):
            conn = adb.connect()
            try:
                a = conn.execute(
                    "SELECT COUNT(*) c, MAX(ann_date) mx FROM filings WHERE filing_type='annual'").fetchone()
                iq = conn.execute(
                    "SELECT COUNT(*) c FROM filings WHERE filing_type IN ('interim','q1','q3')").fetchone()
                r = conn.execute(
                    "SELECT COUNT(*) c, MAX(publish_date) mx FROM research_reports").fetchone()
                f = conn.execute(
                    "SELECT COUNT(*) c, MAX(ann_date) mx FROM filings").fetchone()
                rs_rows = conn.execute(
                    "SELECT DISTINCT symbol FROM research_reports ORDER BY symbol").fetchall()
                research_symbols_list = [row["symbol"] for row in rs_rows]
                rh = conn.execute(
                    "SELECT COUNT(DISTINCT symbol) c FROM research_reports WHERE symbol LIKE '%.HK'").fetchone()
                tp = conn.execute(
                    "SELECT COUNT(*) c FROM research_reports WHERE target_price IS NOT NULL").fetchone()
                ap_rows = conn.execute(
                    "SELECT symbol, substr(period,1,4) yr, title FROM filings WHERE filing_type='annual'").fetchall()
                annual_periods = {}
                for row in ap_rows:
                    yr = row["yr"]
                    if not yr and row["title"]:
                        m = re.search(r"(\d{4})", row["title"] or "")
                        yr = m.group(1) if m else None
                    if yr:
                        annual_periods.setdefault(row["symbol"], set()).add(yr)
                annual_periods = {k: sorted(v, reverse=True) for k, v in annual_periods.items()}

                # ---- 3b) 年报/季报「期次 → 原文入口」----
                FILING_COLS = ("SELECT f.doc_id,f.symbol,f.ann_date,f.title,f.filing_type,"
                               "f.period,d.pdf_path,d.text_status,d.source_url "
                               "FROM filings f JOIN documents d ON d.doc_id=f.doc_id ")

                def _pick_score(row):
                    t = row["title"] or ""
                    tl = t.lower()
                    sc = 0
                    if row["text_status"] == "ok":
                        sc += 8
                    if row["pdf_path"]:
                        sc += 4
                    if "摘要" in t or "summary" in tl:
                        sc -= 6
                    if "英文" in t or "english" in tl:
                        sc -= 5
                    return sc

                def _title_year(t):
                    m = re.search(r"(?:19|20)\d{2}", t or "")
                    return m.group(0) if m else None

                def _doc_dict(row):
                    return {"doc_id": row["doc_id"],
                            "ann_date": row["ann_date"] or "",
                            "title": row["title"] or "",
                            "source_url": row["source_url"] or "",
                            "has_pdf": bool(row["pdf_path"]),
                            "text_status": row["text_status"] or "",
                            "filing_type": row["filing_type"] or "",
                            "period": row["period"] or ""}

                def _group_filings(rows, key_fn):
                    buckets = {}
                    for row in rows:
                        info = key_fn(row)
                        if not info:
                            continue
                        label, sort_key, period_src = info
                        buckets.setdefault(row["symbol"], {}).setdefault(
                            (label, sort_key), []).append((row, period_src))
                    out = {}
                    for sym, groups in buckets.items():
                        items = []
                        for (label, sort_key), pairs in groups.items():
                            pairs.sort(key=lambda pr: (-_pick_score(pr[0]),
                                                       pr[0]["title"] or ""))
                            seen, uniq = set(), []
                            for r, psrc in pairs:
                                sig = ((r["title"] or "").strip(), r["source_url"] or "")
                                if sig in seen:
                                    continue
                                seen.add(sig)
                                uniq.append((r, psrc))
                            entry = _doc_dict(uniq[0][0])
                            entry["label"] = label
                            entry["yr"] = sort_key[:4]
                            entry["periodSrc"] = uniq[0][1]
                            entry["sortKey"] = sort_key
                            entry["alts"] = [_doc_dict(r) for r, _ in uniq[1:]]
                            items.append(entry)
                        items.sort(key=lambda e: e["sortKey"], reverse=True)
                        out[sym] = items
                    return out

                def _annual_key(row):
                    p = (row["period"] or "").strip()
                    if len(p) >= 4 and p[:4].isdigit():
                        return p[2:4], (p if len(p) == 8 else p[:4] + "1231"), "period"
                    yr = _title_year(row["title"])
                    if yr:
                        return yr[2:4], yr + "1231", "title"
                    return None

                _QMONTH = {"03": "Q1", "06": "H1", "09": "Q3"}
                _FT_MONTH = {"q1": ("Q1", "0331"), "interim": ("H1", "0630"),
                             "q3": ("Q3", "0930")}

                def _quarter_key(row):
                    p = (row["period"] or "").strip()
                    if len(p) == 8 and p.isdigit():
                        suf = _QMONTH.get(p[4:6])
                        if not suf:
                            return None
                        return p[2:4] + suf, p, "period"
                    yr = _title_year(row["title"])
                    ft = (row["filing_type"] or "").lower()
                    if yr and ft in _FT_MONTH:
                        suf, mmdd = _FT_MONTH[ft]
                        return yr[2:4] + suf, yr + mmdd, "title"
                    return None

                annual_filings = _group_filings(
                    conn.execute(FILING_COLS + "WHERE f.filing_type='annual'").fetchall(),
                    _annual_key)
                quarterly_filings = _group_filings(
                    conn.execute(FILING_COLS
                                 + "WHERE f.filing_type IN ('q1','q3','interim')").fetchall(),
                    _quarter_key)

                annual_c, annual_mx = a["c"], a["mx"]
                interim_c = iq["c"]
                research_c, research_mx = r["c"], r["mx"]
                filings_c, filings_mx = f["c"], f["mx"]
                research_sym = len(research_symbols_list)
                research_hk = rh["c"] if rh else 0
                target_nonnull = tp["c"] if tp else 0
                archive = {"ok": True, "annualDocs": dict(a), "interimQ": dict(iq),
                           "researchReports": dict(r), "filings": dict(f),
                           "researchSymbols": research_sym, "researchHk": research_hk,
                           "researchTargetNonNull": target_nonnull,
                           "researchSymbolsList": research_symbols_list,
                           "annualPeriodsBySymbol": annual_periods,
                           "annualFilingsBySymbol": annual_filings,
                           "quarterlyFilingsBySymbol": quarterly_filings}
            finally:
                conn.close()
        else:
            archive["note"] = "归档库尚未建立"
    except Exception as e:
        archive = {"ok": False, "note": "archive_db 不可用: %s" % e}

    # ---- 4) 五类数据架构 ----
    mod = {m["label"]: m for m in modules}
    qf = mod.get("单季财报(QUARTERLY_FINANCIALS)") or {}
    qf_sym, qf_periods = qf.get("symbols"), qf.get("periods")
    analyst_c = (mod.get("分析师一致预期") or {}).get("symbols") or 0
    research_sym_c = research_sym
    research_hk_c = research_hk
    target_pct = round(100.0 * target_nonnull / research_c) if research_c else 0
    UNIVERSE = 65
    categories = [
        {"name": "年报", "target": "近 5 个会计期年报全文 + 五类提要",
         "pipeline": "fetch_filings_archive.py（A股=巨潮 cninfo / 港股=港交所 hkexnews）→ archive.db；gen_report_narrative.py（五类提要）",
         "source": "巨潮 cninfo / 港交所 hkexnews",
         "current": "archive 年报 PDF %s 份；五类提要覆盖 %s 只" % (annual_c, (mod.get("年报五类提要") or {}).get("symbols")),
         "gap": "仅最近 1–2 期有全文，旧期多为元数据；5 年全覆盖未达 → 缺年诚实标 GAP"},
        {"name": "季报", "target": "近 4 个季度单季财报，持续累加不覆盖",
         "pipeline": "fetch_hk_quarterly.py（akshare 港股自然财年）+ fetch_westock.py（非自然财年港股单季）+ fetch_cash_flow.py（FCF）→ QUARTERLY_FINANCIALS",
         "source": "新浪单季 / akshare / 腾讯自选股 westock",
         "current": "QUARTERLY_FINANCIALS %s 只 × 最多 %s 期；archive 中报/季报 %s 份" % (qf_sym, qf_periods, interim_c),
         "gap": "近 4 季基本满足；历史期累加中，个别旧期可能缺失"},
        {"name": "研报", "target": "按 公司 × 时间 索引的研报全集 + 一致预期",
         "pipeline": "fetch_research_reports.py + fetch_research_archive.py + fetch_analyst_forecast.py（一致预期）",
         "source": "东方财富/同花顺研报 + 经济通（港股一致预期）",
         "current": "archive 研报 %s 条（覆盖 %s 只股票，其中港股 %s 篇）；分析师一致预期(analyst_forecast)覆盖 %s 股" % (research_c, research_sym_c, research_hk_c, analyst_c),
         "gap": "archive 研报仅覆盖 %s/%s 只股票（港股 0 篇），其余需补抓；target_price 仅 %s%% 有值 → 目标价空间多为 GAP" % (research_sym_c, UNIVERSE, target_pct)},
        {"name": "行情", "target": "实时价格 + 技术指标（MA/RSI/MACD 由分析层派生）",
         "pipeline": "腾讯财经 newfqkline（K线/换手率/成交额）+ akshare（行情）+ 腾讯自选股 westock（估值/北向/港股财务）",
         "source": "腾讯财经 newfqkline / akshare / 腾讯自选股 westock",
         "current": "实时拉取，无离线落盘",
         "gap": "行情为实时类，无离线快照；技术指标由分析层派生"},
        {"name": "新闻", "target": "新闻情绪按 极性(正/负/中) × 主题 × 来源 拆细",
         "pipeline": "fetch_news_count.py",
         "source": "东方财富/同花顺新闻",
         "current": "news_count 覆盖 %s 股（计数级）" % (mod.get("新闻情绪计数") or {}).get("symbols"),
         "gap": "当前为计数级，情绪拆细（正/负/中 + 主题）待增强"},
    ]

    return _send_json(200, {"ok": True, "generatedAt": generated_at,
                            "metaSource": meta_src, "modules": modules,
                            "categories": categories, "archive": archive})


# ----------------------------------------------------------------------
# POST 业务处理（从 request body 解析，复用上方 helper）
# ----------------------------------------------------------------------
# ===== 全局抓取并发闸门（Phase 2：保护 akshare 后端不被多用户同时抓取打爆）=====
# 设计：
#   - 同一标的（symbol）串行执行，避免重复请求 + 写竞争（live_financials/quarterly）。
#   - 不同标的并行，但全局最多 MAX_CONCURRENT_FETCH 个，防止 akshare 被并发打爆/触发限流。
#   - 闸门满（瞬时并发超过上限）立即返回 429，由前端提示用户稍后重试，而非无限排队卡死。
# 该闸门仅作用于 /api/fetch；admin 的 refresh_market 走独立限流，不受影响。
MAX_CONCURRENT_FETCH = 2
_FETCH_SEM = threading.Semaphore(MAX_CONCURRENT_FETCH)
_FETCH_SYM_LOCKS = {}
_FETCH_SYM_LOCKS_GUARD = threading.Lock()


def _acquire_symbol_lock(symbol):
    with _FETCH_SYM_LOCKS_GUARD:
        lk = _FETCH_SYM_LOCKS.get(symbol)
        if lk is None:
            lk = threading.Lock()
            _FETCH_SYM_LOCKS[symbol] = lk
    lk.acquire()
    return lk


def _release_symbol_lock(lk):
    lk.release()


def _do_fetch(raw):
    try:
        params = json.loads(raw.decode("utf-8", errors="replace"))
        code = params.get("code", "")
        market = params.get("market", "")
        name_hint = params.get("name", "")
        if not code or not market:
            return _send_json(400, {"error": "Missing code or market parameter"})
        symbol = f"{code}|{market}"
        # 全局并发闸门：保护 akshare 后端（瞬时并发超上限直接拒绝，避免卡死）
        if not _FETCH_SEM.acquire(timeout=0):
            return _send_json(429, {"ok": False,
                                    "error": "抓取服务繁忙，请稍后重试（其他用户正在抓取行情）"})
        sym_lk = _acquire_symbol_lock(symbol)
        try:
            print(f"\n[API] Fetch request: code={code}, market={market}")
            data = fetch_stock_full_data(code, market)
            data["name"] = name_hint
            try:
                persist_live_financials(data.get("symbol"), data.get("sixgate"),
                                        data.get("annual_financials"), data.get("industry"))
            except Exception as _pe:
                print(f"  [warn] persist_live_financials failed: {_pe}")
            try:
                persist_quarterly(data.get("symbol"), data.get("quarterly"))
            except Exception as _pe:
                print(f"  [warn] persist_quarterly failed: {_pe}")
            return _send_json(200, data)
        finally:
            _release_symbol_lock(sym_lk)
            _FETCH_SEM.release()
    except Exception as e:
        _tb.print_exc()
        return _send_json(500, {"error": str(e)})


def _do_llm(raw):
    try:
        params = json.loads(raw.decode("utf-8", errors="replace"))
        system = params.get("system", "").strip()
        prompt = params.get("prompt", "").strip()
        want_json = bool(params.get("json", False))
        temperature = float(params.get("temperature", 0.6))
        max_tokens = int(params.get("max_tokens", 1200))
        if not prompt:
            return _send_json(400, {"ok": False, "error": "Missing prompt parameter"})
        if not llm_configured():
            return _send_json(200, {
                "ok": False,
                "notConfigured": True,
                "error": "未配置任何 LLM 通道。请在 .env 中设置 LLM_API_KEY / LLM_BASE_URL / LLM_MODEL"
                         "（主通道，建议填免费额度模型）；可选再配 LLM_FALLBACK_API_KEY / "
                         "LLM_FALLBACK_BASE_URL / LLM_FALLBACK_MODEL 作为收费兜底通道。",
            })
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
            return _send_json(200, {"ok": True, "text": cached, "cached": True})
        chain = "→".join(p["name"] + ":" + p["model"] for p in _llm_providers())
        print(f"[LLM] Request received (json={want_json}, chain={chain})")
        text, meta = call_llm_ex(messages, temperature=temperature, max_tokens=max_tokens)
        _llm_cache_set(cache_key, text)
        if meta.get("fellBack"):
            print(f"[LLM] 主通道不可用，已由备用通道 '{meta.get('provider')}' 完成本次请求")
        return _send_json(200, {
            "ok": True, "text": text,
            "provider": meta.get("provider"),
            "model": meta.get("model"),
            "fellBack": bool(meta.get("fellBack")),
        })
    except Exception as e:
        _tb.print_exc()
        return _send_json(200, {"ok": False, "error": str(e)})


# ============== FR5 「问这个卡」后端端点 ==============
# 后端不持有前端数据：数据上下文由前端随请求带来（context 字段）。
# 后端只负责拼 system+user prompt → 调既有 call_llm_ex() 双通道 → 返回文本。

_LLM_ASK_DEFAULT_SYSTEM = (
    "你是 StockInsight 投研助手。只能基于用户提供的【数据上下文】作答，"
    "禁止编造上下文未出现的数字或事实；若上下文不足以回答，"
    "明确说明\"数据不足，无法回答\"，不要猜测。"
    "用简体中文、分点、带具体数字作答。"
)


def _do_llm_ask(raw, request=None):
    """FR5「问这个卡」：基于前端带来的该卡数据上下文回答问题。

    仅做 prompt 拼装 + 双通道 LLM 调用，不持有/不存储任何前端数据。
    与 _do_llm 保持一致的错误处理与返回结构（notConfigured / 异常均返回 200）。
    """
    try:
        # FR2 内部再鉴权：网关对 /api/llm/ask 豁免，但自身须校验会话
        _tok = request.cookies.get(SESSION_COOKIE) if request is not None else None
        if not _get_session_user(_tok):
            return _send_json(401, {"ok": False, "error": "unauthorized", "notAuthenticated": True})
        try:
            params = json.loads(raw.decode("utf-8", errors="replace")) if raw else {}
        except Exception:
            params = {}
        question = (params.get("question") or "").strip()
        # 1) 必填校验
        if not question:
            return _send_json(400, {"ok": False, "error": "Missing question"})
        # 2) 通道配置校验（与 /api/llm 一致，返回 200 + notConfigured，非 500）
        if not llm_configured():
            return _send_json(200, {
                "ok": False,
                "notConfigured": True,
                "error": "未配置 LLM 通道（请在 .env 设置 LLM_API_KEY / LLM_FALLBACK_API_KEY）",
            })
        # 可选字段
        context = (params.get("context") or "").strip()
        card = (params.get("card") or "").strip()
        symbol = (params.get("symbol") or "").strip()
        system_override = (params.get("system") or "").strip()
        system = system_override if system_override else _LLM_ASK_DEFAULT_SYSTEM
        # 3) 拼 user：question + 数据上下文（无 context 时给兜底说明）
        ctx_block = context if context else (
            "(无额外上下文，请基于你的通用知识谨慎回答，并注明非基于本页卡数据)"
        )
        user = f"{question}\n\n【数据上下文】\n{ctx_block}"
        messages = [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ]
        # 4) 复用既有缓存，避免重复烧 key（temperature/max_tokens 与调用保持一致）
        cache_key = _llm_cache_key(system, user, 0.3, 1200)
        cached = _llm_cache_get(cache_key)
        if cached is not None:
            return _send_json(200, {
                "ok": True, "text": cached, "cached": True,
                "provider": None, "model": None, "fellBack": False,
            })
        if card or symbol:
            print(f"[LLM/ask] card={card or '-'} symbol={symbol or '-'} q={question[:50]!r}")
        else:
            print(f"[LLM/ask] q={question[:50]!r}")
        # 5) 双通道调用
        text, meta = call_llm_ex(messages, temperature=0.3, max_tokens=1200)
        _llm_cache_set(cache_key, text)
        if meta.get("fellBack"):
            print(f"[LLM/ask] 主通道不可用，已由备用通道 '{meta.get('provider')}' 完成本次请求")
        # 6) 成功返回
        return _send_json(200, {
            "ok": True,
            "text": text,
            "provider": meta.get("provider"),
            "model": meta.get("model"),
            "fellBack": bool(meta.get("fellBack")),
        })
    except Exception as e:
        # 7) 异常兜底（与 /api/llm 一致，返回 200 + error）
        _tb.print_exc()
        return _send_json(200, {"ok": False, "error": str(e)})


def _do_static_source(kind, raw):
    if kind == "macro":
        try:
            indicators = fetch_macro_indicators()
            return _send_json(200, {
                "static": False, "kind": "macro", "indicators": indicators,
                "fetchedAt": int(time.time() * 1000), "source": "akshare",
                "coverage": f"{len(indicators)}/{len(_MACRO_MAP)}",
            })
        except Exception as e:
            _tb.print_exc()
            return _send_json(200, {"static": False, "kind": "macro",
                                    "indicators": {}, "error": str(e)})
    label = "财经名人言论"
    return _send_json(200, {
        "static": True, "kind": kind,
        "message": label + "为静态快照，尚未接入实时源；重新生成数据文件后刷新本页即可更新。",
    })


def _do_fetch_observe(raw):
    try:
        data = fetch_observe_data()
        return _send_json(200, data)
    except Exception as e:
        _tb.print_exc()
        return _send_json(200, {"ok": False, "error": str(e)})


def _do_fetch_research(raw):
    try:
        params = json.loads(raw.decode("utf-8", errors="replace")) if raw else {}
        symbol = (params.get("symbol") or "").strip()
        name = (params.get("name") or "").strip()
        if not symbol:
            return _send_json(400, {"ok": False, "error": "Missing symbol parameter"})
        script = os.path.join(ROOT, "fetch_research_reports.py")
        if not os.path.exists(script):
            return _send_json(200, {"ok": False, "error": "fetch_research_reports.py 不存在"})
        py = sys.executable or "python"
        cmd = [py, script, symbol, name] if name else [py, script, symbol, symbol]
        proc = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, timeout=300)
        out = (proc.stdout or "").strip()
        err = (proc.stderr or "").strip()
        if proc.returncode != 0 and ("TOKEN_EXPIRED" in err or "TOKEN_EXPIRED" in out):
            return _send_json(200, {"ok": False, "tokenExpired": True,
                                    "error": "NeoData 令牌已过期，请重新授权后重试。"})
        data = None
        try:
            payload = json.loads(out)
            data = payload.get("data")
        except Exception:
            data = None
        if data is not None:
            return _send_json(200, {"ok": True, "data": data})
        if proc.returncode != 0:
            return _send_json(200, {"ok": False,
                                    "error": "抓取失败：%s" % (err or ("exit %d" % proc.returncode))})
        return _send_json(200, {"ok": False,
                                "error": "抓取未返回有效数据（可能该股票暂无真实研报）。"})
    except subprocess.TimeoutExpired:
        return _send_json(200, {"ok": False, "error": "抓取超时（>300s）。"})
    except Exception as e:
        _tb.print_exc()
        return _send_json(200, {"ok": False, "error": str(e)})


def _do_fetch_news_count(raw):
    try:
        params = json.loads(raw.decode("utf-8", errors="replace")) if raw else {}
        symbol = (params.get("symbol") or "").strip()
        name = (params.get("name") or "").strip()
        all_mode = bool(params.get("all"))
        if not symbol and not all_mode:
            return _send_json(400, {"ok": False, "error": "Missing symbol parameter"})
        script = os.path.join(ROOT, "fetch_news_count.py")
        if not os.path.exists(script):
            return _send_json(200, {"ok": False, "error": "fetch_news_count.py 不存在"})
        py = _akshare_python()
        if all_mode:
            cmd = [py, script, "--all"]
        else:
            cmd = [py, script, symbol, name] if name else [py, script, symbol, symbol]
        proc = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, timeout=300)
        out = (proc.stdout or "").strip()
        err = (proc.stderr or "").strip()
        if proc.returncode != 0:
            return _send_json(200, {"ok": False,
                                    "error": "抓取失败：%s" % (err or ("exit %d" % proc.returncode))})
        if all_mode:
            return _send_json(200, {"ok": True, "mode": "all"})
        data = None
        try:
            payload = json.loads(out)
            data = payload.get("data")
        except Exception:
            data = None
        if data is None:
            return _send_json(200, {"ok": False,
                                    "error": "抓取未返回有效数据（该股票可能无 EastMoney 新闻覆盖）。"})
        return _send_json(200, {"ok": True, "symbol": symbol, "data": data})
    except subprocess.TimeoutExpired:
        return _send_json(200, {"ok": False, "error": "抓取超时（>300s）。"})
    except Exception as e:
        _tb.print_exc()
        return _send_json(200, {"ok": False, "error": str(e)})


def _do_fetch_margin(raw):
    try:
        params = json.loads(raw.decode("utf-8", errors="replace")) if raw else {}
        symbol = (params.get("symbol") or "").strip()
        name = (params.get("name") or "").strip()
        all_mode = bool(params.get("all"))
        if not symbol and not all_mode:
            return _send_json(400, {"ok": False, "error": "Missing symbol parameter"})
        script = os.path.join(ROOT, "fetch_margin.py")
        if not os.path.exists(script):
            return _send_json(200, {"ok": False, "error": "fetch_margin.py 不存在"})
        py = _akshare_python()
        if all_mode:
            cmd = [py, script, "--all"]
        else:
            cmd = [py, script, symbol, name] if name else [py, script, symbol, symbol]
        proc = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, timeout=240)
        out = (proc.stdout or "").strip()
        err = (proc.stderr or "").strip()
        if proc.returncode != 0:
            return _send_json(200, {"ok": False,
                                    "error": "抓取失败：%s" % (err or ("exit %d" % proc.returncode))})
        if all_mode:
            return _send_json(200, {"ok": True, "mode": "all"})
        data = None
        try:
            payload = json.loads(out)
            data = payload.get("data")
        except Exception:
            data = None
        if data is None:
            return _send_json(200, {"ok": True, "symbol": symbol, "data": None,
                                    "empty": True,
                                    "error": "该股票暂无融资融券数据（外部数据源不可达或无覆盖）。"})
        return _send_json(200, {"ok": True, "symbol": symbol, "data": data})
    except subprocess.TimeoutExpired:
        return _send_json(200, {"ok": False, "error": "抓取超时（>30s）。"})
    except Exception as e:
        _tb.print_exc()
        return _send_json(200, {"ok": False, "error": str(e)})


def _do_extract_url(raw):
    try:
        params = json.loads(raw.decode("utf-8", errors="replace")) if raw else {}
        url = (params.get("url") or "").strip()
        manual_text = params.get("manualText") or ""
        if not url and not manual_text.strip():
            return _send_json(400, {"ok": False, "error": "缺少 url 参数"})
        script = os.path.join(ROOT, "url_extract.py")
        if not os.path.exists(script):
            return _send_json(200, {"ok": False, "needManual": True,
                                    "error": "url_extract.py 不存在"})
        payload = json.dumps({"url": url, "manualText": manual_text},
                             ensure_ascii=False).encode("utf-8")
        proc = subprocess.run([_akshare_python(), script], cwd=ROOT,
                              input=payload, capture_output=True, timeout=90)
        out = (proc.stdout or b"").decode("utf-8", errors="replace").strip()
        err = (proc.stderr or b"").decode("utf-8", errors="replace").strip()
        if proc.returncode != 0 or not out:
            return _send_json(200, {"ok": False, "needManual": True,
                                    "error": "抓取失败：%s" % (err[-300:] or ("exit %d" % proc.returncode))})
        try:
            result = json.loads(out)
        except Exception:
            return _send_json(200, {"ok": False, "needManual": True,
                                    "error": "抓取结果解析失败"})
        return _send_json(200, result)
    except subprocess.TimeoutExpired:
        return _send_json(200, {"ok": False, "needManual": True,
                                "error": "抓取超时（>90s），请改用手动粘贴。"})
    except Exception as e:
        _tb.print_exc()
        return _send_json(200, {"ok": False, "needManual": True, "error": str(e)})


def _do_archive_store(raw):
    try:
        import archive_db as adb
        import re as _re
        params = json.loads(raw.decode("utf-8", errors="replace")) if raw else {}
        symbol = (params.get("symbol") or "").strip()
        title = (params.get("title") or "").strip() or None
        source = (params.get("source") or "").strip() or None
        source_url = (params.get("sourceUrl") or "").strip() or None
        text = params.get("text") or ""
        doc_id_in = (params.get("docId") or "").strip() or None
        if not symbol or not _re.match(r"^\d{4,6}\.(SZ|SH|HK)$", symbol):
            return _send_json(200, {"ok": False, "error": "symbol 非法（须为 6 位代码.SZ/SH/HK）"})
        if not isinstance(text, str) or not text.strip():
            return _send_json(200, {"ok": False, "error": "text 为空"})
        MAX = 200 * 1024
        note = None
        if len(text.encode("utf-8")) > MAX:
            text = text[:MAX]
            note = "truncated"
        conn = adb.connect()
        adb.init_db(conn)
        doc_id, is_new = adb.upsert_external(
            conn, doc_id=doc_id_in, symbol=symbol, title=title,
            source=source, source_url=source_url, text_content=text, note=note)
        conn.close()
        return _send_json(200, {"ok": True, "docId": doc_id, "isNew": bool(is_new),
                                "truncated": bool(note)})
    except Exception as e:
        _tb.print_exc()
        return _send_json(200, {"ok": False, "error": str(e)})


def _do_fetch_key_persons(raw):
    try:
        params = json.loads(raw.decode("utf-8", errors="replace")) if raw else {}
        symbol = (params.get("symbol") or "").strip()
        all_mode = bool(params.get("all"))
        if not symbol and not all_mode:
            return _send_json(400, {"ok": False, "error": "Missing symbol parameter"})
        script = os.path.join(ROOT, "fetch_key_persons.py")
        if not os.path.exists(script):
            return _send_json(200, {"ok": False, "error": "fetch_key_persons.py 不存在"})
        py = _akshare_python()
        cmd = [py, script, "--all"] if all_mode else [py, script, symbol]
        proc = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True,
                              encoding="utf-8", errors="replace", timeout=180)
        out = (proc.stdout or "").strip()
        err = (proc.stderr or "").strip()
        if proc.returncode != 0:
            return _send_json(200, {"ok": False,
                                    "error": "抓取失败：%s" % (err or ("exit %d" % proc.returncode))})
        try:
            payload = json.loads(out)
        except Exception:
            return _send_json(200, {"ok": False, "error": "抓取未返回有效 JSON（源可能不可达）"})
        return _send_json(200, payload)
    except subprocess.TimeoutExpired:
        return _send_json(200, {"ok": False, "error": "抓取超时（>180s）。"})
    except Exception as e:
        _tb.print_exc()
        return _send_json(200, {"ok": False, "error": str(e)})


def _do_fetch_exec_remarks(raw):
    try:
        params = json.loads(raw.decode("utf-8", errors="replace")) if raw else {}
        symbol = (params.get("symbol") or "").strip()
        company = (params.get("company") or "").strip()
        persons = params.get("persons") or []
        if not symbol:
            return _send_json(400, {"ok": False, "error": "Missing symbol parameter"})
        if not isinstance(persons, list) or not persons:
            return _send_json(200, {"ok": False, "error": "无关键人物名单，无法检索言论"})
        persons = [str(p).strip() for p in persons if str(p).strip()][:8]
        script = os.path.join(ROOT, "fetch_exec_remarks.py")
        if not os.path.exists(script):
            return _send_json(200, {"ok": False, "error": "fetch_exec_remarks.py 不存在"})
        payload_in = json.dumps({"symbol": symbol, "company": company, "persons": persons},
                                ensure_ascii=False)
        proc = subprocess.run([_akshare_python(), script, "--json", payload_in],
                              cwd=ROOT, capture_output=True, text=True,
                              encoding="utf-8", errors="replace", timeout=300)
        out = (proc.stdout or "").strip()
        err = (proc.stderr or "").strip()
        if proc.returncode != 0:
            return _send_json(200, {"ok": False,
                                    "error": "抓取失败：%s" % (err or ("exit %d" % proc.returncode))})
        try:
            payload = json.loads(out)
        except Exception:
            return _send_json(200, {"ok": False, "error": "抓取未返回有效 JSON（源可能不可达）"})
        try:
            remarks = payload.get('remarks') if isinstance(payload, dict) else None
            if isinstance(remarks, dict):
                enrich_remarks_with_quotes(remarks)
        except Exception:
            pass
        return _send_json(200, payload)
    except subprocess.TimeoutExpired:
        return _send_json(200, {"ok": False, "error": "抓取超时（>300s）。"})
    except Exception as e:
        _tb.print_exc()
        return _send_json(200, {"ok": False, "error": str(e)})


def _do_fetch_analyst_forecast(raw):
    try:
        params = json.loads(raw.decode("utf-8", errors="replace")) if raw else {}
        force = bool(params.get("force"))
        script = os.path.join(ROOT, "fetch_analyst_forecast.py")
        if not os.path.exists(script):
            return _send_json(200, {"ok": False, "error": "fetch_analyst_forecast.py 不存在"})
        py = _akshare_python()
        cmd = [py, script, "--force"] if force else [py, script]
        proc = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True,
                              encoding="utf-8", errors="replace", timeout=240)
        out = (proc.stdout or "").strip()
        err = (proc.stderr or "").strip()
        if proc.returncode != 0:
            return _send_json(200, {"ok": False,
                                    "error": "抓取失败：%s" % (err or ("exit %d" % proc.returncode))})
        last = out.splitlines()[-1].strip() if out else ""
        try:
            payload = json.loads(last)
        except Exception:
            return _send_json(200, {"ok": False, "error": "抓取未返回有效 JSON（源可能不可达）"})
        return _send_json(200, payload)
    except subprocess.TimeoutExpired:
        return _send_json(200, {"ok": False, "error": "抓取超时（>240s）。"})
    except Exception as e:
        _tb.print_exc()
        return _send_json(200, {"ok": False, "error": str(e)})


def _do_save_user_data(raw):
    try:
        data = json.loads(raw.decode("utf-8", errors="replace")) if raw else {}
        data = _merge_full_data_protected(data)
        tmp = f"{USER_DATA_FILE}.{os.getpid()}.{threading.get_ident()}.tmp"
        try:
            with _SAVE_LOCK:
                with open(tmp, "w", encoding="utf-8") as f:
                    json.dump(data, f, ensure_ascii=False)
                os.replace(tmp, USER_DATA_FILE)
        except Exception:
            try:
                if os.path.exists(tmp):
                    os.remove(tmp)
            except Exception:
                pass
            raise
        persist_runtime_watchlist(data)
        return _send_json(200, {"ok": True, "savedAt": datetime.now().isoformat(),
                                "bytes": os.path.getsize(USER_DATA_FILE)})
    except Exception as e:
        _tb.print_exc()
        return _send_json(500, {"ok": False, "error": str(e)})


# ----------------------------------------------------------------------
# GET 业务处理
# ----------------------------------------------------------------------
def api_health():
    return _send_json(200, {"status": "ok", "message": "StockInsightNote data server running"})


def api_load_user_data():
    if os.path.exists(USER_DATA_FILE):
        try:
            with open(USER_DATA_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
            return _send_json(200, {"ok": True, "data": data})
        except Exception as e:
            return _send_json(500, {"ok": False, "error": str(e)})
    return _send_json(200, {"ok": False, "data": None})


def api_fetch_holders(request: Request):
    symbol = request.query_params.get("symbol", "")
    market = request.query_params.get("market", "")
    try:
        data = fetch_holders(symbol, market)
        if data is None:
            return _send_json(200, {"ok": False, "real": False})
        return _send_json(200, {"ok": True, "real": True, **data})
    except Exception as e:
        _tb.print_exc()
        return _send_json(200, {"ok": False, "real": False, "error": str(e)})


# ----------------------------------------------------------------------
# 路由注册（GET 显式路由优先；catch-all 静态放最后）
# ----------------------------------------------------------------------
@app.get("/api/health")
def route_health():
    return api_health()


@app.get("/api/load_user_data")
def route_load_user_data(request: Request):
    return _do_user_state_load(request)


@app.get("/api/data_inventory")
def route_data_inventory():
    return _handle_data_inventory()


@app.get("/api/fetch_holders")
def route_fetch_holders(request: Request):
    return api_fetch_holders(request)


@app.get("/api/archive/{rest:path}")
def route_archive(rest: str, request: Request):
    return _handle_archive(request)


@app.post("/api/fetch")
async def route_fetch(request: Request):
    raw = await request.body()
    return await asyncio.to_thread(_do_fetch, raw)


@app.post("/api/llm")
async def route_llm(request: Request):
    raw = await request.body()
    return await asyncio.to_thread(_do_llm, raw)


# FR5 「问这个卡」：基于前端带来的该卡数据上下文回答问题。与 /api/llm 互不冲突。
@app.post("/api/llm/ask")
async def route_llm_ask(request: Request):
    raw = await request.body()
    return await asyncio.to_thread(_do_llm_ask, raw, request)


@app.post("/api/auth/login")
async def route_auth_login(request: Request):
    raw = await request.body()
    return await asyncio.to_thread(_do_auth_login, raw, request)


@app.post("/api/auth/logout")
async def route_auth_logout(request: Request):
    raw = await request.body()
    return await asyncio.to_thread(_do_auth_logout, raw, request)


@app.post("/api/auth/admin_create")
async def route_auth_admin_create(request: Request):
    raw = await request.body()
    return await asyncio.to_thread(_do_auth_admin_create, raw, request)


@app.post("/api/auth/change_password")
async def route_auth_change_password(request: Request):
    raw = await request.body()
    return await asyncio.to_thread(_do_auth_change_password, raw, request)


@app.get("/api/auth/me")
def route_auth_me(request: Request):
    return _do_auth_me(request)


# ----------------------------------------------------------------------
# FR3 用户数据隔离：user_state 按会话用户隔离（user_id 只从会话取）
# ----------------------------------------------------------------------
def _is_app_state_key(k):
    return isinstance(k, str) and (k.startswith("stockinsight_") or k.startswith("macro_"))


def _count_full_data_stocks(s):
    """把 full_data 任意历史形态（单/多重 JSON 编码）归一成 symbol->数据 字典，返回股票数。"""
    if not s:
        return 0
    v = s
    for _ in range(4):
        if isinstance(v, dict):
            return len(v)
        if isinstance(v, str):
            s2 = v.strip()
            if not s2:
                return 0
            try:
                v = json.loads(s2)
            except Exception:
                return 0
        else:
            return 0
    return 0


def _allow_full_data_write(val, user_id, conn):
    """仅当传入 full_data 股票数 >= 服务端现有值时放行覆盖（首次/现有为空则放行）。

    防止客户端把残缺/空快照回写覆盖服务端已存的更完整数据（K线/分红/财报/六关），
    这是此前历史数据被反复冲掉的根因。无论客户端代码新旧版本，服务端权威保护始终生效。
    """
    try:
        existing = conn.execute(
            "SELECT value FROM user_state WHERE user_id=? AND key='stockinsight_full_data'",
            (user_id,)).fetchone()
        if not existing or not existing[0]:
            return True
        ext_n = _count_full_data_stocks(existing[0])
        inc_n = _count_full_data_stocks(val)
        if ext_n > 0 and inc_n < ext_n:
            print("WARN _allow_full_data_write: 拒收退化 full_data 写入 (incoming=%d < existing=%d stocks)，保留服务端数据" % (inc_n, ext_n))
            return False
        return True
    except Exception as e:
        print("WARN _allow_full_data_write: 校验异常，放行: %r" % (e,))
        return True


def _do_user_state_save(raw, request):
    u = _get_session_user(request.cookies.get(SESSION_COOKIE))
    if not u:
        return _send_json(401, {"ok": False, "error": "unauthorized"})
    try:
        data = json.loads(raw.decode("utf-8", errors="replace")) if raw else {}
    except Exception:
        data = {}
    state = data.get("state")
    deleted = data.get("deleted") or []
    if not isinstance(state, dict):
        state = {}
    if not isinstance(deleted, list):
        deleted = []
    now = datetime.now(timezone.utc).isoformat()
    conn = _db_conn()
    try:
        with _SAVE_LOCK:
            for k, v in state.items():
                if not _is_app_state_key(k):
                    continue
                val = v if isinstance(v, str) else json.dumps(v, ensure_ascii=False)
                # 服务端权威保护：full_data（K线/分红/财报/六关完整缓存）只允许「不退化」的写入。
                # 若客户端传入股票数 < 服务端现有值（如拉取失败期间回写残缺/空快照），拒绝覆盖。
                if k == "stockinsight_full_data" and not _allow_full_data_write(val, u["user_id"], conn):
                    continue
                conn.execute(
                    "INSERT INTO user_state(user_id,key,value,updated_at) VALUES(?,?,?,?) "
                    "ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
                    (u["user_id"], k, val, now))
            for k in deleted:
                if _is_app_state_key(k):
                    conn.execute("DELETE FROM user_state WHERE user_id=? AND key=?", (u["user_id"], k))
        conn.commit()
    finally:
        conn.close()
    # 仅 admin(Kandy) 保留单用户时代「自选固化 git」能力；其余用户不污染共享 git 文件
    if u["role"] == "admin":
        try:
            persist_runtime_watchlist({"state": state, "savedAt": int(time.time() * 1000)})
        except Exception:
            pass
    return _send_json(200, {"ok": True, "savedAt": now})


def _do_user_state_load(request):
    u = _get_session_user(request.cookies.get(SESSION_COOKIE))
    if not u:
        return _send_json(401, {"ok": False, "error": "unauthorized"})
    conn = _db_conn()
    try:
        rows = conn.execute(
            "SELECT key,value,updated_at FROM user_state WHERE user_id=?", (u["user_id"],)).fetchall()
    finally:
        conn.close()
    state = {}
    saved_at = None
    for r in rows:
        state[r["key"]] = r["value"]
        if saved_at is None or (r["updated_at"] or "") > saved_at:
            saved_at = r["updated_at"]
    # 分块传输（不声明 Content-Length）：/api/user_state 整包可达数 MB（full_data +
    # custom_stocks），Chrome 对声明 Content-Length 的大响应偶发校验不一致
    # （net::ERR_CONTENT_LENGTH_MISMATCH），导致首屏状态同步 fetch 失败、依赖 full_data
    # 的面板（如财报估值）空白。改用 chunked 编码后浏览器按分块终止符读取，不再做长度
    # 校验，彻底消除该控制台报错并保障拉取稳定成功。
    body = json.dumps(
        {"ok": True, "data": {"state": state, "savedAt": saved_at or ""}},
        ensure_ascii=False,
    ).encode("utf-8")
    return StreamingResponse([body], media_type="application/json; charset=utf-8", status_code=200)


@app.post("/api/user_state")
async def route_user_state_post(request: Request):
    raw = await request.body()
    return await asyncio.to_thread(_do_user_state_save, raw, request)


@app.get("/api/user_state")
def route_user_state_get(request: Request):
    return _do_user_state_load(request)


@app.get("/api/admin/universe")
def route_admin_universe(request: Request):
    u = _get_session_user(request.cookies.get(SESSION_COOKIE))
    if not u or u.get("role") != "admin":
        return _send_json(403, {"ok": False, "error": "forbidden"})
    uv = _get_union_universe()
    return _send_json(200, {"ok": True, "count": len(uv), "universe": uv})


@app.post("/api/admin/refresh_market")
def route_admin_refresh_market(request: Request):
    u = _get_session_user(request.cookies.get(SESSION_COOKIE))
    if not u or u.get("role") != "admin":
        return _send_json(403, {"ok": False, "error": "forbidden"})
    if not _rate_limit("refresh_market", 1, 60):
        return _send_json(429, {"ok": False, "error": "rate limited, retry after 60s"})
    uv = _get_union_universe()
    now = datetime.now(timezone.utc).isoformat()
    try:
        conn = _db_conn()
        try:
            conn.execute(
                "INSERT OR REPLACE INTO market_cache(key,value,updated_at) VALUES(?,?,?)",
                ("refresh:last",
                 json.dumps({"requested_at": now, "count": len(uv), "universe": uv}, ensure_ascii=False), now))
            conn.execute(
                "INSERT OR REPLACE INTO market_cache(key,value,updated_at) VALUES(?,?,?)",
                ("universe:union", json.dumps(uv, ensure_ascii=False), now))
            conn.commit()
        finally:
            conn.close()
    except Exception:
        pass
    return _send_json(200, {"ok": True, "requested_at": now, "count": len(uv), "universe": uv})


@app.post("/api/fetch_macro")
async def route_macro(request: Request):
    raw = await request.body()
    return await asyncio.to_thread(_do_static_source, "macro", raw)


@app.post("/api/fetch_celebrity")
async def route_celebrity(request: Request):
    raw = await request.body()
    return await asyncio.to_thread(_do_static_source, "celebrity", raw)


@app.post("/api/fetch_observe")
async def route_observe(request: Request):
    raw = await request.body()
    return await asyncio.to_thread(_do_fetch_observe, raw)


@app.post("/api/save_user_data")
async def route_save(request: Request):
    raw = await request.body()
    return await asyncio.to_thread(_do_user_state_save, raw, request)


@app.post("/api/fetch_research")
async def route_research(request: Request):
    raw = await request.body()
    return await asyncio.to_thread(_do_fetch_research, raw)


@app.post("/api/fetch_news_count")
async def route_news_count(request: Request):
    raw = await request.body()
    return await asyncio.to_thread(_do_fetch_news_count, raw)


@app.post("/api/fetch_margin")
async def route_margin(request: Request):
    raw = await request.body()
    return await asyncio.to_thread(_do_fetch_margin, raw)


@app.post("/api/extract_url")
async def route_extract(request: Request):
    raw = await request.body()
    return await asyncio.to_thread(_do_extract_url, raw)


@app.post("/api/archive/store")
async def route_archive_store(request: Request):
    raw = await request.body()
    return await asyncio.to_thread(_do_archive_store, raw)


@app.post("/api/fetch_key_persons")
async def route_key_persons(request: Request):
    raw = await request.body()
    return await asyncio.to_thread(_do_fetch_key_persons, raw)


@app.post("/api/fetch_exec_remarks")
async def route_exec_remarks(request: Request):
    raw = await request.body()
    return await asyncio.to_thread(_do_fetch_exec_remarks, raw)


@app.post("/api/fetch_analyst_forecast")
async def route_analyst_forecast(request: Request):
    raw = await request.body()
    return await asyncio.to_thread(_do_fetch_analyst_forecast, raw)


@app.get("/{path:path}")
def static_catchall(path: str, request: Request):
    # 纵深防御：middleware 已统一 FR0，这里再做一次白名单/穿越判定
    norm = _normalize_path(request.url.path)
    if _is_sensitive_path(norm) or (not norm.startswith("/api/") and not _is_static_whitelisted(norm)):
        return _fr0_response(404, "Not Found")
    rel = norm.lstrip("/")
    filepath = os.path.normpath(os.path.join(ROOT, rel))
    root_norm = os.path.normpath(ROOT)
    if not filepath.startswith(root_norm) or not os.path.isfile(filepath):
        return _fr0_response(404, "Not Found")
    return FileResponse(filepath)


# ----------------------------------------------------------------------
# FR0 安全止血中间件：敏感路径 404 / POST 防护 / 静态白名单 / OPTIONS / 全响应 no-store + CORS
# ----------------------------------------------------------------------
@app.middleware("http")
async def fr0_middleware(request: Request, call_next):
    norm = _normalize_path(request.url.path)
    # 1) 敏感路径强制 404（最高优先级，覆盖 /api/ 下伪装请求）
    if _is_sensitive_path(norm):
        return _fr0_response(404, "Not Found")
    # 2) OPTIONS 预检
    if request.method == "OPTIONS":
        return _options_response()
    # 3) POST 防护：仅 /api/* 允许；超 1MB 直接 413
    if request.method == "POST":
        if not norm.startswith("/api/"):
            return _fr0_response(404, "Not Found")
        cl = request.headers.get("Content-Length", "0") or "0"
        try:
            length = int(cl)
        except (TypeError, ValueError):
            length = 0
        # /api/user_state 是应用自身状态同步通道，放宽至专用上限（其余端点仍守 1MB 止血线）
        limit = MAX_POST_BODY_BYTES_STATE if norm == "/api/user_state" else MAX_POST_BODY_BYTES
        if length > limit:
            return _fr0_response(413, "Payload Too Large")
    else:
        # 4) GET/HEAD 静态白名单（/api/* 由路由处理，不受此限）
        if not norm.startswith("/api/") and not _is_static_whitelisted(norm):
            return _fr0_response(404, "Not Found")
    # FR2 会话网关：FR0 之后、路由之前鉴权（详见 _auth_gate）
    _gate = _auth_gate(norm, request)
    if _gate is not None:
        return _gate
    response = await call_next(request)
    _security_headers(response.headers)
    return response


def main():
    print("=" * 50)
    print("  StockInsightNote Data Server (FastAPI)")
    print("  Data Fetch + Static Files")
    print("=" * 50)
    print(f"  Root: {ROOT}")
    print(f"  Host: {HOST}")
    print(f"  Port: {PORT}")
    print(f"  API:  http://localhost:{PORT}/api/fetch")
    print(f"  Home: http://localhost:{PORT}/prototype.html")
    print("\n  Press Ctrl+C to stop\n")

    os.chdir(ROOT)  # 与 stdlib 版一致：静态根目录 = ROOT
    _init_auth_db()
    _ensure_seed_admin()
    uvicorn.run(app, host=HOST, port=PORT)


if __name__ == "__main__":
    main()
