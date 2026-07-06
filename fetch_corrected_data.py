# -*- coding: utf-8 -*-
"""Fetch corrected real data: fix market cap field, try multiple dividend APIs, get more price history"""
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

def fetch_quote_a(market, code):
    """A-share real-time quote with correct field mapping"""
    url = f"https://qt.gtimg.cn/q={market}{code}"
    resp = requests.get(url, timeout=10)
    resp.encoding = "gbk"
    data = resp.text.strip()
    values = data.split('="')[1].strip('";').split("~")
    
    # Verified field mapping:
    # field[3]  = current price
    # field[4]  = prev close  
    # field[39] = PE TTM (dynamic)
    # field[44] = 流通市值(亿)
    # field[45] = 总市值(亿)
    # field[46] = PB
    # field[72] = 流通股本(股) - used to verify
    
    price = float(values[3]) if values[3] else 0
    prev_close = float(values[4]) if values[4] else 0
    pe_ttm = float(values[39]) if len(values) > 39 and values[39] else 0
    total_market_cap_yi = float(values[45]) if len(values) > 45 and values[45] else 0  # 总市值(亿)
    float_market_cap_yi = float(values[44]) if len(values) > 44 and values[44] else 0   # 流通市值(亿)
    pb = float(values[46]) if len(values) > 46 and values[46] else 0
    
    # Total shares = total_market_cap / price
    total_shares_yi = round(total_market_cap_yi / price, 4) if price > 0 else 0
    eps_ttm = round(price / pe_ttm, 4) if pe_ttm > 0 else 0
    
    return {
        "current_price": price,
        "prev_close": prev_close,
        "pe_ttm": pe_ttm,
        "pb": pb,
        "total_market_cap_yi": total_market_cap_yi,
        "float_market_cap_yi": float_market_cap_yi,
        "total_shares_yi": total_shares_yi,
        "eps_ttm": eps_ttm,
    }

def fetch_quote_hk(code):
    """HK stock real-time quote"""
    url = f"https://qt.gtimg.cn/q=hk{code}"
    resp = requests.get(url, timeout=10)
    resp.encoding = "gbk"
    data = resp.text.strip()
    values = data.split('="')[1].strip('";').split("~")
    
    # HK field mapping (verified from output):
    # field[3]  = current price
    # field[4]  = prev close
    # field[39] = PE TTM
    # field[44] = 总市值(亿港元)
    # field[45] = 总市值(亿港元) - same
    # field[48] = 总股本(亿股)
    
    price = float(values[3]) if values[3] else 0
    prev_close = float(values[4]) if values[4] else 0
    pe_ttm = float(values[39]) if len(values) > 39 and values[39] else 0
    total_market_cap_yi = float(values[44]) if len(values) > 44 and values[44] else 0
    total_shares_yi = float(values[48]) if len(values) > 48 and values[48] else 0
    
    eps_ttm = round(price / pe_ttm, 4) if pe_ttm > 0 else 0
    
    return {
        "current_price": price,
        "prev_close": prev_close,
        "pe_ttm": pe_ttm,
        "total_market_cap_yi": total_market_cap_yi,
        "total_shares_yi": total_shares_yi,
        "eps_ttm": eps_ttm,
    }

def fetch_dividends_sina(code, is_hk=False):
    """Fetch dividends from Sina Finance API"""
    if is_hk:
        # Sina HK dividend API
        url = f"https://vip.stock.finance.sina.com.cn/corp/go.php/vISSUE_ShareBonus/stockid/{code}/type/0.phtml"
    else:
        url = f"https://vip.stock.finance.sina.com.cn/corp/go.php/vISSUE_ShareBonus/stockid/{code}/type/0.phtml"
    
    try:
        resp = requests.get(url, timeout=15, headers={
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
        })
        resp.encoding = "gbk"
        text = resp.text
        
        # Parse HTML table for dividends
        dividends = []
        # Sina format has a table with rows like:
        # <tr><td>2024-07-12</td><td>...</td><td>0.350</td><td>...</td></tr>
        import re
        # Find all table rows with dates
        rows = re.findall(r'<td>(\d{4}-\d{2}-\d{2})</td>.*?<td[^>]*>([\d.]+)</td>\s*<td[^>]*>([\d.]+)</td>', text, re.DOTALL)
        
        for row in rows:
            date_str = row[0]
            # The second number is usually 派息 per 10 shares (before tax)
            # But Sina format varies, let me parse more carefully
            pass
        
        # Actually Sina's table format is complex. Let me try a simpler approach
        # Look for all dates and dividend amounts
        all_rows = re.findall(r'<tr[^>]*>(.*?)</tr>', text, re.DOTALL)
        for row_html in all_rows:
            cells = re.findall(r'<td[^>]*>(.*?)</td>', row_html, re.DOTALL)
            if len(cells) >= 4:
                date_match = re.search(r'(\d{4}-\d{2}-\d{2})', cells[0])
                if date_match:
                    date_str = date_match.group(1)
                    year = int(date_str[:4])
                    # Find the dividend amount (per 10 shares, before tax)
                    # Usually in one of the cells
                    for cell in cells[1:]:
                        amounts = re.findall(r'^([\d.]+)$', cell.strip())
                        if amounts:
                            val = float(amounts[0])
                            if 0 < val < 100:  # Reasonable dividend per 10 shares
                                dps = val / 10  # Convert to per share
                                dividends.append({
                                    "date": date_str,
                                    "dps": round(dps, 4),
                                    "year": year,
                                    "per_10_shares": val
                                })
                                break
        
        # Sort by date descending
        dividends.sort(key=lambda x: x["date"], reverse=True)
        return dividends
    except Exception as e:
        print(f"  Sina dividend error for {code}: {e}")
        return []

def fetch_dividends_tencent(market, code):
    """Try Tencent Finance dividend data"""
    if market == "hk":
        url = f"https://web.ifzq.gtimg.cn/appstock/app/HkFinance/Dividend/get?code={code}"
    else:
        url = f"https://web.ifzq.gtimg.cn/appstock/app/Finance/Bonus/GetBonus?code={market}{code}"
    
    try:
        resp = requests.get(url, timeout=10)
        data = resp.json()
        print(f"  Tencent dividend response keys: {list(data.keys()) if isinstance(data, dict) else type(data)}")
        if isinstance(data, dict) and "data" in data:
            print(f"  Data type: {type(data['data'])}")
            if isinstance(data["data"], dict):
                print(f"  Data keys: {list(data['data'].keys())}")
            elif isinstance(data["data"], list):
                print(f"  Data list length: {len(data['data'])}")
                if data["data"]:
                    print(f"  First item: {json.dumps(data['data'][0], ensure_ascii=False)[:200]}")
        return data
    except Exception as e:
        print(f"  Tencent dividend error: {e}")
        return None

def fetch_daily_prices_all(market, code):
    """Fetch ALL available daily price history - try multiple requests"""
    all_prices = []
    
    if market in ("sh", "sz"):
        # Try fetching with larger limit
        url = f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param={market}{code},day,2019-01-01,2026-07-01,640,qfq"
        resp = requests.get(url, timeout=15)
        data = resp.json()
        
        stock_key = f"{market}{code}"
        if stock_key in data.get("data", {}):
            stock_data = data["data"][stock_key]
            kline = stock_data.get("qfqday") or stock_data.get("day") or []
            
            for row in kline:
                all_prices.append({
                    "date": row[0],
                    "open": float(row[1]),
                    "close": float(row[2]),
                    "high": float(row[3]),
                    "low": float(row[4]),
                })
    else:
        # HK stock - already got 1598 records
        url = f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=hk{code},day,2019-01-01,2026-07-01,2000,qfq"
        resp = requests.get(url, timeout=15)
        data = resp.json()
        
        stock_key = f"hk{code}"
        if stock_key in data.get("data", {}):
            stock_data = data["data"][stock_key]
            kline = stock_data.get("qfqday") or stock_data.get("day") or []
            
            for row in kline:
                all_prices.append({
                    "date": row[0],
                    "open": float(row[1]),
                    "close": float(row[2]),
                    "high": float(row[3]),
                    "low": float(row[4]),
                })
    
    return all_prices

# ========== Main ==========
print("=" * 60)
print("Fetching CORRECTED real data")
print("=" * 60)

all_data = {}

for stock in STOCKS:
    symbol = stock["symbol"]
    name = stock["name"]
    print(f"\n{'='*50}")
    print(f"  {name} ({symbol})")
    print(f"{'='*50}")
    
    sd = {"symbol": symbol, "name": name, "currency": stock["currency"], "market": stock["market"]}
    
    # 1. Real-time quote
    print("\n  [1] Quote...")
    if stock["market"] != "hk":
        q = fetch_quote_a(stock["market"], stock["code"])
    else:
        q = fetch_quote_hk(stock["code"])
    
    sd.update(q)
    print(f"    Price: {stock['currency']}{q['current_price']}")
    print(f"    PE TTM: {q['pe_ttm']}")
    print(f"    Total market cap: {q['total_market_cap_yi']}亿")
    print(f"    Total shares: {q['total_shares_yi']}亿股")
    print(f"    EPS TTM: {q['eps_ttm']}")
    
    # 2. Dividends - try Tencent first, then Sina
    print("\n  [2] Dividends (Tencent)...")
    tencent_div = fetch_dividends_tencent(stock["market"], stock["code"])
    
    dividends = []
    if tencent_div and isinstance(tencent_div, dict):
        div_data = tencent_div.get("data", {})
        if isinstance(div_data, dict):
            # Look for dividend list in various keys
            for key in ["list", "data", "bonus", "dividend"]:
                if key in div_data and isinstance(div_data[key], list) and div_data[key]:
                    print(f"    Found dividend list in '{key}': {len(div_data[key])} items")
                    print(f"    Sample: {json.dumps(div_data[key][0], ensure_ascii=False)[:200]}")
                    for item in div_data[key]:
                        if isinstance(item, dict):
                            # Try to extract date and amount
                            date_val = item.get("ndate") or item.get("date") or item.get("REPORTDATE") or ""
                            amount_val = item.get("bonus") or item.get("cash") or item.get("CASH_BONUS_RATIO_RMB") or item.get("bonusAmt") or 0
                            if date_val and amount_val and float(amount_val) > 0:
                                date_str = str(date_val)[:10]
                                dps = float(amount_val) / 10 if float(amount_val) > 1 else float(amount_val)
                                dividends.append({
                                    "date": date_str,
                                    "dps": round(dps, 4),
                                    "year": int(date_str[:4]) if len(date_str) >= 4 else 0
                                })
                    break
    
    if not dividends:
        print("\n  [2b] Dividends (Sina)...")
        dividends = fetch_dividends_sina(stock["code"], is_hk=(stock["market"] == "hk"))
    
    sd["dividends"] = dividends
    print(f"    Total dividend records: {len(dividends)}")
    for d in dividends[:8]:
        print(f"      {d['date']}: ¥{d['dps']}/股")
    
    # Calculate annual dividends
    annual = {}
    for d in dividends:
        yr = d["year"]
        if yr > 0:
            annual[yr] = annual.get(yr, 0) + d["dps"]
    sd["annual_dividends"] = {k: round(v, 4) for k, v in sorted(annual.items(), reverse=True)}
    
    if annual:
        latest_yr = max(annual.keys())
        sd["dps"] = round(annual[latest_yr], 4)
        sd["dividend_yield"] = round(annual[latest_yr] / q["current_price"] * 100, 2) if q["current_price"] > 0 else 0
    else:
        sd["dps"] = 0
        sd["dividend_yield"] = 0
    
    print(f"    Annual: {sd['annual_dividends']}")
    print(f"    Latest DPS: {sd['dps']}, Yield: {sd['dividend_yield']}%")
    
    # 3. Historical prices
    print("\n  [3] Historical prices...")
    prices = fetch_daily_prices_all(stock["market"], stock["code"])
    sd["daily_prices"] = prices
    print(f"    Records: {len(prices)}")
    if prices:
        print(f"    Range: {prices[0]['date']} ~ {prices[-1]['date']}")
    
    all_data[symbol] = sd
    time.sleep(0.5)

# Save
with open("d:/WorkBuddy/StockInsight/real_stock_data.json", "w", encoding="utf-8") as f:
    json.dump(all_data, f, ensure_ascii=False, indent=2)

# Summary
print(f"\n{'='*60}")
print("SUMMARY")
print(f"{'='*60}")
for sym, d in all_data.items():
    print(f"\n{d['name']} ({sym}):")
    print(f"  Price: {d['currency']}{d['current_price']}")
    print(f"  PE: {d['pe_ttm']}, PB: {d.get('pb', 'N/A')}")
    print(f"  Market cap: {d['total_market_cap_yi']}亿, Shares: {d['total_shares_yi']}亿股")
    print(f"  DPS: {d['dps']}, Yield: {d['dividend_yield']}%")
    print(f"  Dividends: {len(d['dividends'])} records")
    print(f"  Prices: {len(d['daily_prices'])} records")
