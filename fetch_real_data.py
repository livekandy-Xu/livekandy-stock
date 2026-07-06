#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Fetch real stock data for StockInsight prototype
"""
import requests
import json
import time

def fetch_tencent_quote(symbol):
    """
    Fetch real-time quote from Tencent Finance API
    symbol format: 600519.SH, 002594.SZ, 09988.HK
    """
    if '.SH' in symbol or '.SZ' in symbol:
        market = 'sh' if '.SH' in symbol else 'sz'
        code = symbol.replace('.SH', '').replace('.SZ', '')
        api_symbol = f"{market}{code}"
    elif '.HK' in symbol:
        code = symbol.replace('.HK', '')
        api_symbol = f"hk{code}"
    else:
        return None
    
    url = f"https://qt.gtimg.cn/q={api_symbol}"
    try:
        resp = requests.get(url, timeout=10)
        resp.encoding = 'gbk'
        
        if resp.status_code != 200:
            return None
        
        # Parse response
        # Format: v_sh601318="1~中国平安~601318~47.74~48.60~..."
        data = resp.text.strip()
        if '="' in data:
            values = data.split('="')[1].strip('";')
            fields = values.split('~')
            
            if len(fields) >= 50:
                try:
                    volume = int(float(fields[6])) if fields[6] else 0
                except:
                    volume = 0
                
                return {
                    'name': fields[1],
                    'code': fields[2],
                    'current_price': float(fields[3]) if fields[3] else 0,
                    'prev_close': float(fields[4]) if fields[4] else 0,
                    'open': float(fields[5]) if fields[5] else 0,
                    'high': float(fields[33]) if fields[33] else 0,
                    'low': float(fields[34]) if fields[34] else 0,
                    'volume': volume,
                }
    except Exception as e:
        print(f"Error fetching {symbol}: {e}")
    
    return None

def estimate_financial_data(symbol, current_price):
    """
    Estimate financial data based on typical values
    In production, this should come from real financial APIs
    """
    # These are reasonable estimates for demonstration
    # In real app, fetch from financial data APIs
    estimates = {
        '002594.SZ': {  # 比亚迪
            'eps_ttm': current_price / 25,  # Assume PE~25
            'dps': current_price * 0.005,   # Dividend yield ~0.5%
            'total_shares': 29.11,  # 亿股
            'currency': '¥'
        },
        '601318.SH': {  # 中国平安
            'eps_ttm': current_price / 10,  # Assume PE~10
            'dps': current_price * 0.045,   # Dividend yield ~4.5%
            'total_shares': 182.80,
            'currency': '¥'
        },
        '600887.SH': {  # 伊利股份
            'eps_ttm': current_price / 18,  # Assume PE~18
            'dps': current_price * 0.042,   # Dividend yield ~4.2%
            'total_shares': 63.60,
            'currency': '¥'
        },
        '002027.SZ': {  # 分众传媒
            'eps_ttm': current_price / 18,  # Assume PE~18
            'dps': current_price * 0.048,   # Dividend yield ~4.8%
            'total_shares': 144.42,
            'currency': '¥'
        },
        '09988.HK': {  # 阿里巴巴
            'eps_ttm': current_price / 18,  # Assume PE~18
            'dps': current_price * 0.015,   # Dividend yield ~1.5%
            'total_shares': 190.56,
            'currency': 'HK$'
        }
    }
    
    return estimates.get(symbol, {
        'eps_ttm': current_price / 20,
        'dps': current_price * 0.02,
        'total_shares': 100,
        'currency': '¥'
    })

def main():
    symbols = [
        ('002594.SZ', '比亚迪'),
        ('601318.SH', '中国平安'),
        ('600887.SH', '伊利股份'),
        ('002027.SZ', '分众传媒'),
        ('09988.HK', '阿里巴巴')
    ]
    
    results = {}
    
    for symbol, name in symbols:
        print(f"\nFetching {name} ({symbol})...")
        
        quote = fetch_tencent_quote(symbol)
        if quote:
            print(f"  Current price: {quote['current_price']}")
            print(f"  Prev close: {quote['prev_close']}")
            
            financial = estimate_financial_data(symbol, quote['current_price'])
            
            results[symbol] = {
                'name': name,
                'market': 'A' if '.SH' in symbol or '.SZ' in symbol else 'HK',
                'currency': financial['currency'],
                'current_price': quote['current_price'],
                'prev_close': quote['prev_close'],
                'eps_ttm': round(financial['eps_ttm'], 2),
                'dps': round(financial['dps'], 2),
                'total_shares': financial['total_shares'],
                'pe_ttm': round(quote['current_price'] / financial['eps_ttm'], 2),
                'dividend_yield': round(financial['dps'] / quote['current_price'] * 100, 2)
            }
            
            print(f"  EPS TTM: {results[symbol]['eps_ttm']}")
            print(f"  DPS: {results[symbol]['dps']}")
            print(f"  PE TTM: {results[symbol]['pe_ttm']}")
            print(f"  Dividend yield: {results[symbol]['dividend_yield']}%")
        
        time.sleep(0.5)  # Be nice to the API
    
    # Output as JSON
    print("\n" + "="*60)
    print("JSON Output (for prototype.html):")
    print("="*60)
    print(json.dumps(results, indent=2, ensure_ascii=False))
    
    # Also save to file
    with open('real_stock_data.json', 'w', encoding='utf-8') as f:
        json.dump(results, f, indent=2, ensure_ascii=False)
    
    print("\nData saved to real_stock_data.json")
    
    return results

if __name__ == '__main__':
    main()
