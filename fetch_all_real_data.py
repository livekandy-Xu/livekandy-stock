# -*- coding: utf-8 -*-
"""Fetch ALL real data for 5 stocks: price, shares, PE, dividends, history"""
import requests
import json
import time

STOCKS = [
    {"symbol": "002594.SZ", "name": "比亚迪",   "market": "sz", "code": "002594", "currency": "¥"},
    {"symbol": "601318.SH", "name": "中国平安", "market": "sh", "code": "601318", "currency": "¥"},
    {"symbol": "600887.SH", "name": "伊利股份", "market": "sh", "code": "600887", "currency": "¥"},
    {"symbol": "002027.SZ", "name": "分众传媒", "market": "sz", "code": "002027", "currency": "¥"},
    {"symbol": "09988.HK", "name": "阿里巴巴", "market": "hk", "code": "09988", "currency": "HK$"},
]

def fetch_realtime_quote(stock):
    """Fetch real-time quote from Tencent API (qt.gtimg.cn)"""
    market = stock["market"]
    code = stock["code"]
    url = f"https://qt.gtimg.cn/q={market}{code}"
    resp = requests.get(url, timeout=10)
    resp.encoding = "gbk"
    data = resp.text.strip()
    values = data.split('="')[1].strip('";').split("~")
    
    result = {}
    if stock["market"] == "hk":
        # HK stock format
        result["name"] = values[1] if len(values) > 1 else ""
        result["current_price"] = float(values[3]) if len(values) > 3 and values[3] else 0
        result["prev_close"] = float(values[4]) if len(values) > 4 and values[4] else 0
        # HK: field indices differ
        # Try to find market cap and shares
        for i, v in enumerate(values):
            print(f"  HK field[{i}]: {v}")
        result["total_market_cap"] = 0  # Will calculate from shares
        result["total_shares"] = 0  # Will fetch separately
        result["pe_ttm"] = 0  # Will fetch separately
    else:
        # A-share format
        result["name"] = values[1] if len(values) > 1 else ""
        result["current_price"] = float(values[3]) if len(values) > 3 and values[3] else 0
        result["prev_close"] = float(values[4]) if len(values) > 4 and values[4] else 0
        # Total market cap (万元) - field index 45
        result["total_market_cap"] = float(values[45]) if len(values) > 45 and values[45] else 0
        # Total shares (万股) - field index 40 or 48
        result["total_shares"] = float(values[40]) if len(values) > 40 and values[40] else 0
        # PE dynamic - field index 39
        result["pe_ttm"] = float(values[39]) if len(values) > 39 and values[39] else 0
        # Print all fields for debugging
        for i, v in enumerate(values):
            if v and i < 80:
                pass  # Comment out to reduce noise
    
    return result

def fetch_a_share_details(code):
    """Fetch detailed A-share info from Tencent (stock info page)"""
    url = f"https://web.ifzq.gtimg.cn/appstock/app/kline/mkline?param=sz{code},day,,,1"
    # Actually use a different endpoint for basic info
    url = f"https://qt.gtimg.cn/q=sz{code}"
    return None

def fetch_hk_details(code):
    """Fetch HK stock details"""
    url = f"https://qt.gtimg.cn/q=hk{code}"
    resp = requests.get(url, timeout=10)
    resp.encoding = "gbk"
    data = resp.text.strip()
    values = data.split('="')[1].strip('";').split("~")
    
    result = {}
    for i, v in enumerate(values):
        print(f"  HK field[{i}]: {v}")
    return values

def fetch_dividends_a(code):
    """Fetch A-share dividend history from Tencent Finance"""
    # Tencent dividend API
    url = f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=sz{code},day,2020-01-01,2026-07-01,2000,qfq"
    # This gives price data, not dividends. Let me try another endpoint.
    # Use East Money dividend API
    url = f"https://datacenter-web.eastmoney.com/api/data/v1/get?sortColumns=REPORT_DATE&sortTypes=-1&pageSize=100&pageNumber=1&reportName=RPT_SHAREBONUS_DET&columns=ALL&filter=(SECURITY_CODE%3D%22{code}%22)"
    
    try:
        resp = requests.get(url, timeout=15)
        data = resp.json()
        if data.get("result") and data["result"].get("data"):
            dividends = []
            for item in data["result"]["data"]:
                # Each item has: REPORT_DATE, EX_DATE, BONUS_RATIO_RMB (每10股派息税前)
                ex_date = item.get("EX_DATE", "") or item.get("EQUITY_RECORD_DATE", "")
                bonus = item.get("BONUS_RATIO_RMB", 0) or item.get("CASH_BONUS_RATIO_RMB", 0)
                if bonus and float(bonus) > 0:
                    dps = float(bonus) / 10  # Convert from per-10-shares to per-share
                    dividends.append({
                        "date": ex_date[:10] if ex_date else "",
                        "dps": round(dps, 4),
                        "year": int(ex_date[:4]) if ex_date and len(ex_date) >= 4 else 0
                    })
            # Sort by date descending
            dividends.sort(key=lambda x: x["date"], reverse=True)
            return dividends
    except Exception as e:
        print(f"  Error fetching dividends for {code}: {e}")
    return []

def fetch_dividends_hk(code):
    """Fetch HK stock dividend history"""
    # Try Tencent HK dividend data
    # Use a different approach - get from financial data
    code_num = code.replace("0", "", 1) if code.startswith("0") else code
    url = f"https://web.ifzq.gtimg.cn/appstock/app/kline/mkline?param=hk{code},day,,,1"
    
    # Try East Money HK dividend
    url = f"https://datacenter-web.eastmoney.com/api/data/v1/get?sortColumns=REPORT_DATE&sortTypes=-1&pageSize=100&pageNumber=1&reportName=RPT_SHAREBONUS_DET&columns=ALL&filter=(SECURITY_CODE%3D%22{code_num}%22)(SECURITY_TYPE_CODE%3D%22074001%22)"
    
    try:
        resp = requests.get(url, timeout=15)
        data = resp.json()
        if data.get("result") and data["result"].get("data"):
            dividends = []
            for item in data["result"]["data"]:
                ex_date = item.get("EX_DATE", "") or item.get("EQUITY_RECORD_DATE", "")
                bonus = item.get("BONUS_RATIO_RMB", 0) or item.get("CASH_BONUS_RATIO_RMB", 0)
                if bonus and float(bonus) > 0:
                    dps = float(bonus) / 10
                    dividends.append({
                        "date": ex_date[:10] if ex_date else "",
                        "dps": round(dps, 4),
                        "year": int(ex_date[:4]) if ex_date and len(ex_date) >= 4 else 0
                    })
            dividends.sort(key=lambda x: x["date"], reverse=True)
            return dividends
    except Exception as e:
        print(f"  Error fetching HK dividends for {code}: {e}")
    return []

def fetch_daily_prices(stock):
    """Fetch 5+ years of daily price history from Tencent kline API"""
    market = stock["market"]
    code = stock["code"]
    
    if market in ("sh", "sz"):
        url = f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param={market}{code},day,2020-01-01,2026-07-01,2000,qfq"
    else:
        url = f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=hk{code},day,2020-01-01,2026-07-01,2000,qfq"
    
    try:
        resp = requests.get(url, timeout=15)
        data = resp.json()
        
        # Parse kline data
        kline_data = None
        if "data" in data:
            stock_key = f"{market}{code}" if market != "hk" else f"hk{code}"
            if stock_key in data["data"]:
                stock_data = data["data"][stock_key]
                if "qfqday" in stock_data:
                    kline_data = stock_data["qfqday"]
                elif "day" in stock_data:
                    kline_data = stock_data["day"]
        
        if not kline_data:
            print(f"  No kline data found for {code}")
            return []
        
        prices = []
        for row in kline_data:
            # row = [date, open, close, high, low, volume, ...]
            prices.append({
                "date": row[0],
                "open": float(row[1]),
                "close": float(row[2]),
                "high": float(row[3]),
                "low": float(row[4]),
                "volume": int(float(row[5])) if len(row) > 5 else 0
            })
        
        return prices
    except Exception as e:
        print(f"  Error fetching prices for {code}: {e}")
        return []

def fetch_a_share_info(code):
    """Fetch A-share basic info (total shares, EPS, etc.) from Tencent"""
    url = f"https://qt.gtimg.cn/q=sz{code}" if code.startswith("0") else f"https://qt.gtimg.cn/q=sh{code}"
    resp = requests.get(url, timeout=10)
    resp.encoding = "gbk"
    data = resp.text.strip()
    values = data.split('="')[1].strip('";').split("~")
    
    info = {}
    # Print all fields with indices for mapping
    for i, v in enumerate(values):
        print(f"    field[{i}]: {v}")
    
    # Based on Tencent API documentation:
    # field[39] = PE (dynamic)
    # field[44] = total market cap (亿)
    # field[45] = total market cap (万元) 
    # field[47] = total shares (亿股)
    # field[48] = total shares (万股)
    
    return values

# ========== Main ==========
print("=" * 60)
print("Fetching real data for 5 stocks")
print("=" * 60)

all_data = {}

for stock in STOCKS:
    symbol = stock["symbol"]
    name = stock["name"]
    print(f"\n{'='*40}")
    print(f"Fetching {name} ({symbol})")
    print(f"{'='*40}")
    
    stock_data = {
        "symbol": symbol,
        "name": name,
        "currency": stock["currency"],
        "market": stock["market"],
    }
    
    # 1. Real-time quote
    print("\n[1] Real-time quote...")
    quote = fetch_realtime_quote(stock)
    stock_data["current_price"] = quote["current_price"]
    stock_data["prev_close"] = quote["prev_close"]
    print(f"  Price: {stock_data['currency']}{quote['current_price']}")
    
    if stock["market"] != "hk":
        # A-share: get all fields
        print("\n[1a] All A-share fields:")
        values = fetch_a_share_info(stock["code"])
        
        # Extract key fields
        stock_data["pe_ttm"] = float(values[39]) if len(values) > 39 and values[39] else 0
        # Total market cap in 万元 -> convert to 亿
        stock_data["total_market_cap_yi"] = float(values[45]) / 10000 if len(values) > 45 and values[45] else 0
        # Total shares - try field 47 (亿股) or 48 (万股)
        if len(values) > 47 and values[47]:
            stock_data["total_shares_yi"] = float(values[47])
        elif len(values) > 48 and values[48]:
            stock_data["total_shares_yi"] = float(values[48]) / 10000
        else:
            stock_data["total_shares_yi"] = 0
        
        print(f"  PE TTM: {stock_data['pe_ttm']}")
        print(f"  Total market cap: {stock_data['total_market_cap_yi']}亿")
        print(f"  Total shares: {stock_data['total_shares_yi']}亿股")
        
        # EPS = price / PE
        if stock_data["pe_ttm"] > 0:
            stock_data["eps_ttm"] = round(quote["current_price"] / stock_data["pe_ttm"], 4)
        else:
            stock_data["eps_ttm"] = 0
        print(f"  EPS TTM: {stock_data['eps_ttm']}")
    else:
        # HK stock
        print("\n[1a] HK stock fields:")
        hk_values = fetch_hk_details(stock["code"])
        # HK fields: need to find PE and market cap
        # HK field[3] = price, field[4] = prev close
        # Let's look for PE and market cap in the fields
        stock_data["pe_ttm"] = 0
        stock_data["total_shares_yi"] = 0
        stock_data["total_market_cap_yi"] = 0
        # Will try to parse from the printed fields
    
    # 2. Dividends
    print("\n[2] Dividend history...")
    if stock["market"] != "hk":
        dividends = fetch_dividends_a(stock["code"])
    else:
        dividends = fetch_dividends_hk(stock["code"])
    
    stock_data["dividends"] = dividends
    print(f"  Found {len(dividends)} dividend records")
    for d in dividends[:10]:
        print(f"    {d['date']}: {d['dps']}/股")
    
    # Calculate annual dividends (combine multiple per year)
    annual_divs = {}
    for d in dividends:
        yr = d["year"]
        if yr > 0:
            if yr not in annual_divs:
                annual_divs[yr] = 0
            annual_divs[yr] += d["dps"]
    stock_data["annual_dividends"] = {k: round(v, 4) for k, v in sorted(annual_divs.items(), reverse=True)}
    
    # Latest annual DPS
    if annual_divs:
        latest_year = max(annual_divs.keys())
        stock_data["dps"] = round(annual_divs[latest_year], 4)
        # Dividend yield
        if quote["current_price"] > 0:
            stock_data["dividend_yield"] = round(annual_divs[latest_year] / quote["current_price"] * 100, 2)
        else:
            stock_data["dividend_yield"] = 0
    else:
        stock_data["dps"] = 0
        stock_data["dividend_yield"] = 0
    
    print(f"  Annual dividends: {stock_data['annual_dividends']}")
    print(f"  Latest DPS: {stock_data['dps']}, Yield: {stock_data['dividend_yield']}%")
    
    # 3. Historical daily prices
    print("\n[3] Historical daily prices...")
    prices = fetch_daily_prices(stock)
    stock_data["daily_prices"] = prices
    print(f"  Got {len(prices)} daily records")
    if prices:
        print(f"  From {prices[0]['date']} to {prices[-1]['date']}")
        print(f"  Latest close: {prices[-1]['close']}")
    
    all_data[symbol] = stock_data
    time.sleep(1)  # Rate limiting

# Save to JSON file
output_path = "d:/WorkBuddy/StockInsight/real_stock_data.json"
with open(output_path, "w", encoding="utf-8") as f:
    json.dump(all_data, f, ensure_ascii=False, indent=2)

print(f"\n{'='*60}")
print(f"Data saved to {output_path}")
print(f"{'='*60}")

# Print summary
print("\n\nSUMMARY:")
for symbol, data in all_data.items():
    print(f"\n{data['name']} ({symbol}):")
    print(f"  Price: {data['currency']}{data['current_price']}")
    print(f"  PE TTM: {data.get('pe_ttm', 'N/A')}")
    print(f"  Total shares: {data.get('total_shares_yi', 'N/A')}亿股")
    print(f"  Market cap: {data.get('total_market_cap_yi', 'N/A')}亿")
    print(f"  DPS: {data.get('dps', 'N/A')}")
    print(f"  Dividend yield: {data.get('dividend_yield', 'N/A')}%")
    print(f"  Dividends: {len(data.get('dividends', []))} records")
    print(f"  Daily prices: {len(data.get('daily_prices', []))} records")
