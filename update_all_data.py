#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Bulk fetch and update all stock data -> real_data.js"""
import sys, os, json, time

if sys.platform == 'win32':
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

# Import fetch functions from data_server
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from data_server import fetch_quote, fetch_dividends_sina, fetch_dividends_hk, fetch_prices_chunked, calc_ttm_dividends

STOCKS = [
    # Existing 5
    ("002594", "sz", "比亚迪", "SZ"),
    ("601318", "sh", "中国平安", "SH"),
    ("600887", "sh", "伊利股份", "SH"),
    ("002027", "sz", "分众传媒", "SZ"),
    ("09988", "hk", "阿里巴巴", "HK"),
    # New A-shares
    ("603259", "sh", "药明康德", "SH"),
    ("600276", "sh", "恒瑞医药", "SH"),
    ("300033", "sz", "同花顺", "SZ"),
    ("002416", "sz", "爱施德", "SZ"),
    ("600133", "sh", "东湖高新", "SH"),
    ("002327", "sz", "富安娜", "SZ"),
    ("300274", "sz", "阳光电源", "SZ"),
    ("002555", "sz", "三七互娱", "SZ"),
    # New HK
    ("01810", "hk", "小米集团-W", "HK"),
]

def main():
    all_data = []
    total = len(STOCKS)
    
    for idx, (code, market, name, suffix) in enumerate(STOCKS):
        symbol = f"{code}.{suffix}"
        print(f"[{idx+1}/{total}] {name} ({symbol})...", end=" ", flush=True)
        
        currency = "HK$" if market == "hk" else "¥"
        
        try:
            q = fetch_quote(market, code)
            if q["current_price"] <= 0:
                print(f"SKIP: price=0")
                continue
            
            # Dividends
            if market != "hk":
                dividends = fetch_dividends_sina(code)
            else:
                dividends = fetch_dividends_hk(code)
            
            ttm_dps = calc_ttm_dividends(dividends)
            div_yield = round(ttm_dps / q["current_price"] * 100, 2) if q["current_price"] > 0 else 0
            
            # Annual summary
            annual = {}
            for d in dividends:
                yr = d["year"]
                if yr > 0:
                    annual[yr] = round(annual.get(yr, 0) + d["dps"], 4)
            annual_dividends = {k: v for k, v in sorted(annual.items(), reverse=True)}
            
            # K-line
            prices = fetch_prices_chunked(market, code)
            
            recent_divs = [dv for dv in dividends if dv["year"] >= 2021]
            
            stock_data = {
                "id": str(idx + 1),
                "symbol": symbol,
                "name": name,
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
                "dividend_yield": div_yield,
                "buy_price": round(q["current_price"] * 0.85, 2),
                "buy_method": "direct",
                "sell_price": round(q["current_price"] * 1.30, 2),
                "sell_method": "direct",
                "dividends": [{"date": dv["date"], "dps": dv["dps"], "year": dv["year"]} for dv in recent_divs],
                "annual_dividends": annual_dividends,
                "price_history": {
                    "dates": [p["date"] for p in prices],
                    "closes": [p["close"] for p in prices],
                    "highs": [p["high"] for p in prices],
                    "lows": [p["low"] for p in prices],
                }
            }
            
            all_data.append(stock_data)
            print(f"OK: price={currency}{q['current_price']:.2f}, PE={q['pe_ttm']:.2f}, days={len(prices)}, divs={len(dividends)}")
            
        except Exception as e:
            print(f"ERROR: {e}")
        
        time.sleep(0.5)
    
    # Write to real_data.js
    if all_data:
        js_content = "// Auto-generated real stock data - " + time.strftime("%Y-%m-%d %H:%M") + "\n"
        js_content += "const REAL_STOCK_DATA = " + json.dumps(all_data, ensure_ascii=False, indent=2) + ";\n"
        
        output_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "real_data.js")
        with open(output_path, "w", encoding="utf-8") as f:
            f.write(js_content)
        
        size_kb = os.path.getsize(output_path) / 1024
        print(f"\n{'='*60}")
        print(f"Saved {len(all_data)} stocks to real_data.js ({size_kb:.0f} KB)")
        for s in all_data:
            print(f"  {s['name']}: {s['currency']}{s['current_price']:.2f}, PE={s['pe_ttm']:.2f}, Yield={s['dividend_yield']}%, days={len(s['price_history']['dates'])}")
    else:
        print("ERROR: No data fetched!")

if __name__ == "__main__":
    main()
