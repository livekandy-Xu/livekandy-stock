#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fetch HK stock financials + dividends via westock-data and update real_data.js"""
import sys, os, json, re, subprocess
from datetime import datetime

# 去代理：本机 HTTP_PROXY/HTTPS_PROXY=127.0.0.1:7897 会让出站请求全部失败
os.environ.pop("HTTP_PROXY", None)
os.environ.pop("HTTPS_PROXY", None)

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
                "report_date": date_str,  # 财年报告期（YYYY-MM-DD）
                "fy": year,               # 财年（Ali FY2025 结束于 2026-03-31 → fy=2025）
            }
    
    return yearly

# ===== QUARTERLY_FINANCIALS 写回（港股 best-effort，与 fetch_financials.py 同契约） =====
def _yoy(cur, prev):
    if prev is None or prev == 0:
        return None
    return round((cur - prev) / prev * 100, 2)


def build_hk_quarterly(yearly):
    """把港股财年年度数据转为单季列表（按财年报告期填充，标注 unconfirmed）。

    港股单季利润表可靠性待确认，故以财年报告期填充并标记 unconfirmed=True，
    前端卡片会据此提示「港股单季口径待确认」。
    """
    rows = []
    fy_map = {v.get("fy"): v for v in yearly.values() if v.get("fy") is not None}
    for fy in sorted(yearly.keys(), reverse=True):
        v = yearly[fy]
        prev = fy_map.get(fy - 1)
        rows.append({
            "period": v.get("report_date") or str(fy),
            "label": "FY" + str(fy)[2:],
            "revenue_yi": v.get("revenue"),
            "net_profit_yi": v.get("profit"),
            "yoy_revenue": _yoy(v.get("revenue"), prev.get("revenue") if prev else None),
            "yoy_profit": _yoy(v.get("profit"), prev.get("profit") if prev else None),
            # 港股现金流/负债率：westock / akshare 港股源未稳定提供，留 None 由前端诚实降级
            "net_cash_flow_operate_yi": None,
            "net_cash_flow_invest_yi": None,
            "net_cash_flow_finance_yi": None,
            "asset_liab_ratio": None,
            "report_date": v.get("report_date") or str(fy),
            "unconfirmed": True,  # 港股单季口径待确认
        })
    return rows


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
        print(f"  [warn] 解析现有 {path} 失败: {e}")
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
    
    hk_quarterly_by_symbol = {}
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
                    hk_quarterly_by_symbol[s["symbol"]] = build_hk_quarterly(yearly)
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

    # 写 QUARTERLY_FINANCIALS（保留 A股/其它 symbol，由 fetch_financials.py 维护）
    qf_path = os.path.join(PROJECT_DIR, "js", "quarterly_financials.js")
    qf_data = load_existing_quarterly(qf_path)
    qf_data.setdefault("bySymbol", {})
    for sym, rows in hk_quarterly_by_symbol.items():
        qf_data["bySymbol"][sym] = rows
    write_quarterly(qf_data, qf_path)

    # T05：JS 落盘后并网写入 market.db（best-effort，失败不影响抓取）
    try:
        import db_write_market
        db_write_market.sync_quarterly_financials()
    except Exception as _e:
        print(f"  [warn] market.db 同步失败（不影响 JS 落盘）: {_e}")
    print(f"HK quarterly financials written for {len(hk_quarterly_by_symbol)} symbols -> js/quarterly_financials.js")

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
