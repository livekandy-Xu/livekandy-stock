#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fetch HK stock financials + dividends via westock-data and update real_data.js"""
import sys, os, json, re, subprocess

if sys.platform == 'win32':
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

WESTOCK = "C:/Users/honor/AppData/Local/Programs/WorkBuddy/resources/app.asar.unpacked/resources/builtin-skills/westock-data/scripts/index.js"
NODE = "C:/Users/honor/.workbuddy/binaries/node/versions/22.22.2/node.exe"
PROJECT_DIR = "d:/WorkBuddy/StockInsight"

def wstock(cmd, *args, raw=False):
    """Run westock-data command and return output"""
    cmdline = [NODE, WESTOCK, cmd] + list(args)
    if raw:
        cmdline.append("--raw")
    try:
        env = os.environ.copy()
        env['PYTHONIOENCODING'] = 'utf-8'
        result = subprocess.run(cmdline, capture_output=True, text=True, timeout=30, 
                               cwd=PROJECT_DIR, encoding='utf-8', errors='replace', env=env)
        return result.stdout
    except Exception as e:
        print(f"  Command error: {e}")
        return ""

def parse_finance_json(finance_output):
    """Parse zhsy finance JSON output into annual financial dict"""
    try:
        data = json.loads(finance_output)
    except:
        return {}
    
    yearly = {}
    for item in data:
        date_str = item.get("_date", "")
        if not date_str or not date_str.endswith("-03-31"):
            continue  # Only annual reports (fiscal year end Mar 31 for Alibaba)
        
        year = int(date_str[:4]) - 1  # FY ending Mar 2026 = FY2025
        if year < 2020:
            continue
        
        op_income = float(item.get("OperatingIncome", 0))
        if op_income == 0:
            # Try OperatingRevenue
            op_income = float(item.get("OperatingRevenue", 0))
        
        profit = float(item.get("EarningAfterTax", 0))
        if profit == 0:
            profit = float(item.get("ProfitToShareholders", 0))
        
        # Convert to 亿 (for HKD, divide by 1e8)
        yearly[year] = {
            "revenue": round(op_income / 1e8, 2),
            "profit": round(profit / 1e8, 2),
        }
    return yearly

def parse_finance_hk(code, name):
    """Get HK stock financials using zhsy (summary) report"""
    
    print(f"  Getting financial summary (zhsy)...")
    
    # Try with 12 periods to get more years
    output = wstock("finance", f"hk{code}", "--type", "zhsy", "--num", "12", raw=True)
    if not output:
        return {}
    
    try:
        data = json.loads(output)
    except:
        return {}
    
    yearly = {}
    for item in data:
        date_str = item.get("_date", "")
        if not date_str:
            continue
        
        # Determine fiscal year from date
        year = None
        if name == "阿里巴巴":
            # Alibaba FY ends Mar 31: FY2025 report = 2026-03-31
            if date_str.endswith("-03-31"):
                year = int(date_str[:4]) - 1
        else:
            # Xiaomi: try Dec 31 first
            if date_str.endswith("-12-31"):
                year = int(date_str[:4])
            elif date_str.endswith("-03-31"):
                year = int(date_str[:4]) - 1
        
        if not year or year < 2021:
            continue
        
        # Skip if already have this year
        if year in yearly:
            continue
        
        # Get revenue
        op_rev = 0
        for key in ["OperatingIncome", "OperatingRevenue", "MainOperIncome"]:
            val = item.get(key, "")
            if val:
                try:
                    op_rev = abs(float(val))
                    break
                except:
                    pass
        
        # Get profit
        profit = 0
        for key in ["EarningAfterTax", "ProfitToShareholders", "NetProfit"]:
            val = item.get(key, "")
            if val:
                try:
                    profit = abs(float(val))
                    break
                except:
                    pass
        
        if op_rev > 0 and profit > 0:
            yearly[year] = {
                "revenue": round(op_rev / 1e8, 2),
                "profit": round(profit / 1e8, 2),
            }
    
    return yearly

def main():
    # Read existing data
    real_data_path = os.path.join(PROJECT_DIR, "real_data.js")
    with open(real_data_path, 'r', encoding='utf-8') as f:
        content = f.read()
    
    json_str = re.sub(r'^//.+\n', '', content)
    json_str = json_str.replace('const REAL_STOCK_DATA = ', '', 1).rstrip().rstrip(';')
    stocks = json.loads(json_str)
    
    hk_stocks = [
        ("09988", "阿里巴巴"),
        ("01810", "小米集团-W"),
    ]
    
    import time
    
    for code, name in hk_stocks:
        print(f"\n=== {name} (hk{code}) ===")
        
        # 1. Get financial data
        print(f"[1/2] Fetching financial data...")
        yearly = parse_finance_hk(code, name)
        
        if yearly:
            # Find the stock and update
            for s in stocks:
                if s["symbol"] == f"{code}.HK":
                    s["annual_financials"] = yearly
                    print(f"  Financial years: {sorted(yearly.keys(), reverse=True)}")
                    for yr in sorted(yearly.keys(), reverse=True)[:3]:
                        fin = yearly[yr]
                        print(f"    {yr}: 营收={fin['revenue']}亿, 利润={fin['profit']}亿")
                    break
        else:
            print(f"  No financial data available")
        
        time.sleep(0.5)
    
    # Write updated real_data.js
    js_content = "// Auto-generated real stock data - " + time.strftime("%Y-%m-%d %H:%M") + "\n"
    js_content += "const REAL_STOCK_DATA = " + json.dumps(stocks, ensure_ascii=False, indent=2) + ";\n"
    
    with open(real_data_path, 'w', encoding='utf-8') as f:
        f.write(js_content)
    
    size_kb = os.path.getsize(real_data_path) / 1024
    print(f"\n{'='*60}")
    print(f"Saved {len(stocks)} stocks to real_data.js ({size_kb:.0f} KB)")
    for s in stocks:
        mark = s.get("market", "")
        fin = s.get("annual_financials", {})
        if fin:
            latest = max(fin.keys()) if fin else "N/A"
            print(f"  {s['name']} ({mark}): {len(fin)}yrs fin data, latest={latest}, yield={s['dividend_yield']}%")
        else:
            print(f"  {s['name']} ({mark}): no fin data, yield={s['dividend_yield']}%")

if __name__ == "__main__":
    main()
