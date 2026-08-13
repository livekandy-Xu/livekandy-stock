#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fetch annual financial data (revenue/profit) from Sina + validate dividends via EastMoney.
Updates real_data.js with annual_financials field."""

import sys, os, json, time, urllib.request, re
from datetime import datetime

# 去代理：本机 HTTP_PROXY/HTTPS_PROXY=127.0.0.1:7897 会让出站请求全部失败
os.environ.pop("HTTP_PROXY", None)
os.environ.pop("HTTPS_PROXY", None)

if sys.platform == 'win32':
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
PROJECT_DIR = os.path.dirname(os.path.abspath(__file__))

def get_prefix(code):
    if code.startswith(('6', '9')): return 'sh'
    if code.startswith('8'): return 'bj'
    return 'sz'

# ===== Sina Financial Report (利润表 for revenue/profit) =====
def sina_profit_report(code):
    """Fetch 利润表 from Sina, return list of {year, revenue_yi, profit_yi}"""
    prefix = get_prefix(code)
    paper_code = f"{prefix}{code}"
    url = "https://quotes.sina.cn/cn/api/openapi.php/CompanyFinanceService.getFinanceReport2022"
    params = f"paperCode={paper_code}&source=lrb&type=0&page=1&num=20"
    req = urllib.request.Request(f"{url}?{params}", headers={"User-Agent": UA})
    
    try:
        resp = urllib.request.urlopen(req, timeout=15)
        data = json.loads(resp.read().decode('utf-8'))
    except Exception as e:
        print(f"  Sina API error: {e}")
        return {}
    
    report_list = data.get("result", {}).get("data", {}).get("report_list", {}) or {}
    
    yearly = {}
    for period in sorted(report_list.keys(), reverse=True):
        obj = report_list[period]
        year = int(period[:4])
        items = obj.get("data", []) or []
        
        revenue = 0
        profit = 0
        for it in items:
            title = it.get("item_title", "")
            val_str = it.get("item_value", "")
            if not val_str or val_str == 'None':
                continue
            try:
                val = float(val_str)
            except ValueError:
                continue
            
            if '营业收入' in title and '其中' not in title and '其他' not in title:
                if val > revenue: revenue = val
            if title == '净利润' or title == '归属于母公司所有者的净利润':
                if val > profit: profit = val
        
        # Only keep annual reports (Q4, Dec 31)
        period_month = int(period[4:6])
        period_day = int(period[6:8])
        if period_month == 12 and period_day == 31:
            yearly[year] = {
                "revenue": round(revenue / 1e8, 2),  # Convert to 亿
                "profit": round(profit / 1e8, 2),
            }
    
    return yearly


# ===== Sina 单季（利润表/现金流量表/资产负债表，T4 扩展） =====
def _sina_report_list(code, source):
    """Fetch 新浪某类报表（lrb 利润表 / xjllb 现金流量表 / zcfzb 资产负债表）的 report_list。
    返回 dict[period] = report_obj（或 {} 失败时）。
    注意：新浪对 xjllb / zcfzb 常返回 result.data = null，逐级防御避免 None.get 崩溃。"""
    prefix = get_prefix(code)
    paper_code = f"{prefix}{code}"
    url = "https://quotes.sina.cn/cn/api/openapi.php/CompanyFinanceService.getFinanceReport2022"
    params = f"paperCode={paper_code}&source={source}&type=0&page=1&num=20"
    req = urllib.request.Request(f"{url}?{params}", headers={"User-Agent": UA})
    try:
        resp = urllib.request.urlopen(req, timeout=15)
        data = json.loads(resp.read().decode('utf-8'))
    except Exception as e:
        print(f"  Sina {source} API error: {e}")
        return {}
    if not isinstance(data, dict):
        return {}
    result = data.get("result")
    if not isinstance(result, dict):
        return {}
    d = result.get("data")
    if not isinstance(d, dict):
        return {}
    rl = d.get("report_list")
    return rl if isinstance(rl, dict) else {}


def sina_quarterly_report(code):
    """解析新浪 利润表/现金流量表/资产负债表 全部报告期（T4 扩展：三类现金流 + capex + 自由现金流 + 资产负债率）。

    返回降序单季列表：
      [{period, label, revenue_yi, net_profit_yi, yoy_revenue, yoy_profit,
        net_cash_flow_operate_yi, net_cash_flow_invest_yi, net_cash_flow_finance_yi,
        capex_yi, free_cash_flow_yi,
        asset_liab_ratio, report_date, unconfirmed}]。
    capex_yi: 购建固定资产、无形资产和其他长期资产支付的现金（亿元，None 表示无）。
    free_cash_flow_yi: 自由现金流 = 经营活动现金流量净额 − 资本开支（仅当两者均非 None 时计算）。
    yoy 由"同季上一年"配对计算（如 26Q1 对比 25Q1）；无法配对为 None。
    现金流/负债率缺失时对应字段为 None（前端诚实降级，绝不编造）。
    注：新浪各表每个报告期为截至该日的累计值，yoy 在"相同累计窗口"间比较，口径自洽。
    """
    lrb = _sina_report_list(code, 'lrb')
    xjllb = _sina_report_list(code, 'xjllb')
    zcfzb = _sina_report_list(code, 'zcfzb')
    if not lrb:
        return []

    # —— 利润表：period -> (营收亿, 净利亿) ——
    lrb_vals = {}
    for period in lrb:
        obj = lrb.get(period)
        if not isinstance(obj, dict):
            continue
        rev, prof = 0.0, 0.0
        for it in (obj.get("data") or []):
            t = it.get("item_title", "")
            vs = it.get("item_value", "")
            if not vs or vs == 'None':
                continue
            try:
                v = float(vs)
            except ValueError:
                continue
            if '营业收入' in t and '其中' not in t and '其他' not in t and v > rev:
                rev = v
            if t in ('净利润', '归属于母公司所有者的净利润') and v > prof:
                prof = v
        if rev > 0 or prof > 0:
            lrb_vals[period] = (round(rev / 1e8, 2), round(prof / 1e8, 2))

    # —— 现金流量表：period -> (经营, 投资, 筹资, 资本开支) 净额亿 ——
    cf_vals = {}
    for period in xjllb:
        obj = xjllb.get(period)
        if not isinstance(obj, dict):
            continue
        op = inv = fn = capex = None
        for it in (obj.get("data") or []):
            t = it.get("item_title", "")
            vs = it.get("item_value", "")
            if not vs or vs == 'None':
                continue
            try:
                v = float(vs)
            except ValueError:
                continue
            if '经营活动产生的现金流量净额' in t:
                op = v
            elif '投资活动产生的现金流量净额' in t:
                inv = v
            elif '筹资活动产生的现金流量净额' in t:
                fn = v
            # 资本开支：购建固定资产、无形资产和其他长期资产支付的现金（含历史命名差异）
            elif '购建固定资产' in t or '购建固定无形' in t:
                capex = v
        if op is not None or inv is not None or fn is not None or capex is not None:
            cf_vals[period] = (
                round(op / 1e8, 2) if op is not None else None,
                round(inv / 1e8, 2) if inv is not None else None,
                round(fn / 1e8, 2) if fn is not None else None,
                round(capex / 1e8, 2) if capex is not None else None,
            )

    # —— 资产负债表：资产负债率 = 负债合计 / 资产总计 * 100（%） ——
    bs_vals = {}
    for period in zcfzb:
        obj = zcfzb.get(period)
        if not isinstance(obj, dict):
            continue
        debt = asset = None
        for it in (obj.get("data") or []):
            t = it.get("item_title", "")
            vs = it.get("item_value", "")
            if not vs or vs == 'None':
                continue
            try:
                v = float(vs)
            except ValueError:
                continue
            if t == '负债合计':
                debt = v
            elif t == '资产总计':
                asset = v
        if debt is not None and asset not in (None, 0):
            bs_vals[period] = round(debt / asset * 100, 2)

    def _label(p):
        y = p[:4]
        md = p[4:8]
        q = {"0331": "Q1", "0630": "Q2", "0930": "Q3", "1231": "Q4"}.get(md, md)
        return f"{y[2:]}{q}"

    def _yoy(cur, prev):
        if prev is None or prev == 0:
            return None
        return round((cur - prev) / prev * 100, 2)

    rows = []
    for period in sorted(lrb_vals.keys(), reverse=True):
        rev, prof = lrb_vals[period]
        md = period[4:8]
        prev_period = f"{int(period[:4]) - 1}{md}"
        pv = lrb_vals.get(prev_period)
        cf = cf_vals.get(period)
        alr = bs_vals.get(period)
        rows.append({
            "period": period,
            "label": _label(period),
            "revenue_yi": rev,
            "net_profit_yi": prof,
            "yoy_revenue": _yoy(rev, pv[0] if pv else None),
            "yoy_profit": _yoy(prof, pv[1] if pv else None),
            "net_cash_flow_operate_yi": cf[0] if cf else None,
            "net_cash_flow_invest_yi": cf[1] if cf else None,
            "net_cash_flow_finance_yi": cf[2] if cf else None,
            "capex_yi": cf[3] if cf else None,
            # 自由现金流 FCF = 经营活动现金流量净额 − 资本开支（亿元）；仅两者均非 None 时计算，否则 None
            "free_cash_flow_yi": (
                round(cf[0] - cf[3], 2)
                if (cf and cf[0] is not None and cf[3] is not None) else None
            ),
            "asset_liab_ratio": alr,
            "report_date": f"{period[:4]}-{period[4:6]}-{period[6:8]}",
            "unconfirmed": False,
        })
    return rows


# ===== EastMoney Dividend History (东财 datacenter) =====
def eastmoney_dividends(code):
    """Fetch dividends from 东财 datacenter API"""
    url = "https://datacenter-web.eastmoney.com/api/data/v1/get"
    params = {
        "reportName": "RPT_SHAREBONUS_DET",
        "columns": "ALL",
        "filter": f'(SECURITY_CODE="{code}")',
        "pageNumber": "1",
        "pageSize": "20",
        "sortColumns": "EX_DIVIDEND_DATE",
        "sortTypes": "-1",
        "source": "WEB",
        "client": "WEB",
    }
    req = urllib.request.Request(
        url + "?" + "&".join(f"{k}={v}" for k, v in params.items()),
        headers={"User-Agent": UA, "Referer": "https://data.eastmoney.com/"}
    )
    try:
        resp = urllib.request.urlopen(req, timeout=15)
        data = json.loads(resp.read().decode('utf-8'))
        rows = data.get("result", {}).get("data", []) or []
        
        dividends = []
        for row in rows:
            ex_date = str(row.get("EX_DIVIDEND_DATE", ""))[:10]
            if not ex_date or len(ex_date) < 10:
                continue
            try:
                year = int(ex_date[:4])
            except:
                continue
            dps_raw = row.get("PRETAX_BONUS_RMB", 0)
            try:
                dps = round(float(dps_raw), 4)
            except:
                dps = 0
            
            if ex_date and dps > 0:
                dividends.append({
                    "date": ex_date,
                    "dps": dps,
                    "year": year,
                })
        
        dividends.sort(key=lambda x: x["date"], reverse=True)
        return dividends
    except Exception as e:
        print(f"  EastMoney dividend error: {e}")
        return []

# ===== QUARTERLY_FINANCIALS 写回（原子写 + 保留其它 symbol） =====
def load_existing_quarterly(path):
    if not os.path.exists(path):
        return {"meta": {}, "bySymbol": {}}
    try:
        with open(path, "r", encoding="utf-8") as f:
            text = f.read()
        i = text.find("const QUARTERLY_FINANCIALS")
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
        print(f"  [warn] 解析现有 {path} 失败，将重建: {e}")
        return {"meta": {}, "bySymbol": {}}


def render_quarterly_js(data):
    meta = data.setdefault("meta", {})
    meta["generatedAt"] = datetime.now().isoformat(timespec="seconds")
    meta.setdefault("source", "新浪单季利润表 / 港股财报")
    return ("// ============= 财报跟踪数据层（由 fetch_financials.py / fetch_hk_financials.py 自动生成，前端只读） =============\n"
            "// 数据来源：新浪单季利润表（A股）/ 港股财报（best-effort）。bySymbol[sym] 为降序单季列表。\n"
            "const QUARTERLY_FINANCIALS = " + json.dumps(data, ensure_ascii=False, indent=2) + ";\n")


def write_quarterly(data, path):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(render_quarterly_js(data))
    os.replace(tmp, path)


# ===== Main =====
def main():
    # Read existing real_data.js
    real_data_path = os.path.join(PROJECT_DIR, "real_data.js")
    with open(real_data_path, 'r', encoding='utf-8') as f:
        content = f.read()
    
    json_str = re.sub(r'^//.+\n', '', content)
    json_str = json_str.replace('const REAL_STOCK_DATA = ', '', 1).rstrip().rstrip(';')
    stocks = json.loads(json_str)
    
    print(f"=" * 60)
    print(f"Fetching financial data for {len(stocks)} stocks")
    print(f"=" * 60)
    
    # 单季财报累积（A股由本脚本产出；港股由 fetch_hk_financials.py 维护，此处保留不覆盖）
    quarterly_by_symbol = {}
    
    for i, s in enumerate(stocks):
        code_raw = s["symbol"].split(".")[0]
        name = s["name"]
        market = s.get("market", "")
        
        print(f"\n[{i+1}/{len(stocks)}] {name} ({s['symbol']})")
        
        if market == "hk":
            print(f"  SKIP: HK stock - financial API not available")
            s["annual_financials"] = {}
            continue
        
        # 1. Fetch Sina financial data
        print(f"  [1/2] Fetching Sina financials...")
        yearly = sina_profit_report(code_raw)
        if yearly:
            print(f"  Financial years: {sorted(yearly.keys(), reverse=True)[:5]}")
            for yr in sorted(yearly.keys(), reverse=True)[:3]:
                fin = yearly[yr]
                print(f"    {yr}: 营收={fin['revenue']}亿, 净利润={fin['profit']}亿")
        else:
            print(f"  No financial data from Sina")
        
        s["annual_financials"] = yearly

        # 1b. 单季利润表（财报跟踪卡）：新浪单季，解析全部报告期
        print(f"  [1b] Fetching Sina quarterly report...")
        try:
            qrt = sina_quarterly_report(code_raw)
            if qrt:
                quarterly_by_symbol[s["symbol"]] = qrt
                print(f"    quarterly: {len(qrt)} periods")
            else:
                quarterly_by_symbol[s["symbol"]] = []
                print(f"    no quarterly data")
        except Exception as e:
            print(f"  quarterly error: {e}")
            quarterly_by_symbol[s["symbol"]] = []

        # 2. Validate/cross-check dividends via 东财
        print(f"  [2/2] Validating dividends via EastMoney...")
        em_divs = eastmoney_dividends(code_raw)
        if em_divs and len(em_divs) > 0:
            # Compare with existing data
            existing_dates = {(d["date"], d["dps"]) for d in s.get("dividends", [])}
            new_dates = {(d["date"], d["dps"]) for d in em_divs if d["year"] >= 2021}
            
            if new_dates != existing_dates:
                # Check if EastMoney has more/better data
                if len(em_divs) >= len(s.get("dividends", [])):
                    print(f"  Updating dividends: {len(s.get('dividends',[]))} -> {len([d for d in em_divs if d['year'] >= 2021])} records")
                    s["dividends"] = [d for d in em_divs if d["year"] >= 2021]
                    
                    # Recalculate TTM
                    cutoff = datetime.now()
                    from datetime import timedelta
                    cutoff = cutoff - timedelta(days=365)
                    ttm_dps = sum(d["dps"] for d in em_divs if datetime.strptime(d["date"], "%Y-%m-%d") > cutoff)
                    s["dps_ttm"] = round(ttm_dps, 4)
                    if s["current_price"] > 0:
                        s["dividend_yield"] = round(ttm_dps / s["current_price"] * 100, 2)
                    print(f"  New: TTM DPS={ttm_dps}, Yield={s['dividend_yield']}%")
                else:
                    print(f"  Keeping existing dividends ({len(s.get('dividends',[]))} records)")
            else:
                print(f"  Dividend data matches - no update needed")
        else:
            print(f"  No EastMoney dividend data available")
        
        # Update annual_dividends
        annual = {}
        for d in s.get("dividends", []):
            yr = d.get("year", 0)
            if yr > 0:
                annual[yr] = round(annual.get(yr, 0) + d["dps"], 4)
        s["annual_dividends"] = {k: v for k, v in sorted(annual.items(), reverse=True)}
        
        time.sleep(0.8)  # Rate limit
    
    # 补充：extra_stocks.js 中的 A 股标的（如 600036.SH / 600585.SH）同样抓取单季财报，
    # 使财报跟踪卡在样本外股票上也有真实数据。仅合入 QUARTERLY_FINANCIALS.bySymbol，
    # 不改动 real_data.js 中其它股票的内容。港股（.HK）在此跳过，由 fetch_hk_financials.py 维护。
    extra_path = os.path.join(PROJECT_DIR, "extra_stocks.js")
    if os.path.exists(extra_path):
        try:
            etext = open(extra_path, 'r', encoding='utf-8').read()
            for m in re.finditer(r'"symbol"\s*:\s*"([^"]+\.(?:SH|SZ))"', etext):
                esym = m.group(1)
                if esym in quarterly_by_symbol:
                    continue
                code_raw = esym.split(".")[0]
                try:
                    eq = sina_quarterly_report(code_raw)
                    if eq:
                        quarterly_by_symbol[esym] = eq
                        print(f"[extra] quarterly for {esym}: {len(eq)} periods")
                except Exception as e:
                    print(f"[extra] quarterly error {esym}: {e}")
        except Exception as e:
            print(f"[extra] 读取 extra_stocks.js 失败: {e}")

    # 全量宇宙：补抓自选股 / 自定义股的季报考（写入 QUARTERLY_FINANCIALS，不回写 real_data.js）
    try:
        from universe import load_full_universe
        for u in load_full_universe():
            sym = u["symbol"]
            if sym in quarterly_by_symbol or sym.endswith(".HK"):
                continue
            try:
                q = sina_quarterly_report(u["code"])
                if q:
                    quarterly_by_symbol[sym] = q
                    print(f"[universe] quarterly for {sym} ({u['name']}): {len(q)} periods")
                else:
                    quarterly_by_symbol[sym] = []
            except Exception as e:
                print(f"[universe] quarterly error {sym}: {e}")
                quarterly_by_symbol[sym] = []
    except Exception as e:
        print(f"[universe] 全量宇宙季报考补抓失败: {e}")

    # Write updated real_data.js
    js_content = "// Auto-generated real stock data - " + time.strftime("%Y-%m-%d %H:%M") + "\n"
    js_content += "const REAL_STOCK_DATA = " + json.dumps(stocks, ensure_ascii=False, indent=2) + ";\n"
    
    with open(real_data_path, 'w', encoding='utf-8') as f:
        f.write(js_content)

    # 写 QUARTERLY_FINANCIALS（保留 HK / 其它 symbol，由 fetch_hk_financials.py 维护）
    qf_path = os.path.join(PROJECT_DIR, "js", "quarterly_financials.js")
    qf_data = load_existing_quarterly(qf_path)
    qf_data.setdefault("bySymbol", {})
    for sym, rows in quarterly_by_symbol.items():
        qf_data["bySymbol"][sym] = rows
    write_quarterly(qf_data, qf_path)

    # T05：JS 落盘后并网写入 market.db（best-effort，失败不影响抓取）
    try:
        import db_write_market
        db_write_market.sync_quarterly_financials()
    except Exception as _e:
        print(f"  [warn] market.db 同步失败（不影响 JS 落盘）: {_e}")
    print(f"Quarterly financials written for {len(quarterly_by_symbol)} A-share symbols -> js/quarterly_financials.js")

    size_kb = os.path.getsize(real_data_path) / 1024
    print(f"\n{'='*60}")
    print(f"Saved {len(stocks)} stocks to real_data.js ({size_kb:.0f} KB)")
    print(f"Financial data summary:")
    for s in stocks:
        years = s.get("annual_financials", {})
        if years:
            latest_yr = max(years.keys())
            print(f"  {s['name']}: {len(years)} years financial, {s['dividend_yield']}% yield")
        else:
            print(f"  {s['name']}: no financial data, {s['dividend_yield']}% yield")

if __name__ == "__main__":
    main()
