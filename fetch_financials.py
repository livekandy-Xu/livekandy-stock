#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fetch annual financial data (revenue/profit) from Sina + validate dividends via EastMoney.
Updates real_data.js with annual_financials field."""

import sys, os, json, time, urllib.request, re
from datetime import datetime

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
    params = f"paperCode={paper_code}&source=lrb&type=0&page=1&num=10"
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
    
    # Write updated real_data.js
    js_content = "// Auto-generated real stock data - " + time.strftime("%Y-%m-%d %H:%M") + "\n"
    js_content += "const REAL_STOCK_DATA = " + json.dumps(stocks, ensure_ascii=False, indent=2) + ";\n"
    
    with open(real_data_path, 'w', encoding='utf-8') as f:
        f.write(js_content)
    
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
