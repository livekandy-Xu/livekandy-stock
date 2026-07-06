#!/usr/bin/env python3
"""Fetch business segment data from EastMoney API for SOTP valuation."""

import urllib.request
import json
import gzip
import sys
import os

HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    'Referer': 'https://emweb.securities.eastmoney.com/PC_HSF10/BusinessAnalysis/Index',
    'Accept-Encoding': 'gzip',
}

# A-share stocks only (HK stocks don't have this data)
STOCKS = {
    'SZ002594': {'name': '比亚迪', 'symbol': '002594.SZ'},
    'SH601318': {'name': '中国平安', 'symbol': '601318.SH'},
    'SH600887': {'name': '伊利股份', 'symbol': '600887.SH'},
    'SZ002027': {'name': '分众传媒', 'symbol': '002027.SZ'},
}

def fetch_business_segments(code):
    """Fetch business segment data from EastMoney."""
    url = f'https://emweb.securities.eastmoney.com/PC_HSF10/BusinessAnalysis/PageAjax?code={code}'
    req = urllib.request.Request(url, headers=HEADERS)
    
    try:
        resp = urllib.request.urlopen(req, timeout=60)
        if resp.headers.get('Content-Encoding') == 'gzip':
            data = gzip.decompress(resp.read()).decode('utf-8')
        else:
            data = resp.read().decode('utf-8')
        
        j = json.loads(data)
        if 'zygcfx' not in j:
            return None
        
        zygcfx = j['zygcfx']
        
        # Group by REPORT_DATE
        dates = {}
        for item in zygcfx:
            rd = item['REPORT_DATE'][:10]
            if rd not in dates:
                dates[rd] = []
            dates[rd].append(item)
        
        # Get latest date
        latest = sorted(dates.keys(), reverse=True)[0]
        items = dates[latest]
        
        # Filter MAINOP_TYPE=2 (按产品分类)
        product_items = [i for i in items if i.get('MAINOP_TYPE') == '2']
        # Filter MAINOP_TYPE=1 (按行业分类)
        industry_items = [i for i in items if i.get('MAINOP_TYPE') == '1']
        
        result = {
            'report_date': latest,
            'by_product': [],
            'by_industry': [],
        }
        
        # Process product segments (exclude "其他" and sub-items starting with "其中:")
        for item in product_items:
            name = item.get('ITEM_NAME', '')
            if name.startswith('其中:') or name == '其他(补充)':
                continue
            income = item.get('MAIN_BUSINESS_INCOME', 0)
            cost = item.get('MAIN_BUSINESS_COST', 0)
            ratio = item.get('MBI_RATIO', 0)
            profit = income - cost if income and cost else 0
            
            result['by_product'].append({
                'name': name,
                'income': income,       # in yuan (元)
                'cost': cost,
                'profit': profit,
                'ratio': ratio,         # proportion of total revenue
                'profit_margin': profit / income if income > 0 else 0,
            })
        
        # Process industry segments
        for item in industry_items:
            name = item.get('ITEM_NAME', '')
            if name.startswith('其中:') or name == '其他(补充)':
                continue
            income = item.get('MAIN_BUSINESS_INCOME', 0)
            cost = item.get('MAIN_BUSINESS_COST', 0)
            ratio = item.get('MBI_RATIO', 0)
            profit = income - cost if income and cost else 0
            
            result['by_industry'].append({
                'name': name,
                'income': income,
                'cost': cost,
                'profit': profit,
                'ratio': ratio,
                'profit_margin': profit / income if income > 0 else 0,
            })
        
        # Add "其他" as a separate line if exists
        other_product = [i for i in product_items if i.get('ITEM_NAME') == '其他']
        if other_product:
            item = other_product[0]
            income = item.get('MAIN_BUSINESS_INCOME', 0)
            cost = item.get('MAIN_BUSINESS_COST', 0)
            ratio = item.get('MBI_RATIO', 0)
            result['by_product'].append({
                'name': '其他业务',
                'income': income,
                'cost': cost,
                'profit': income - cost if income and cost else 0,
                'ratio': ratio,
                'profit_margin': (income - cost) / income if income > 0 else 0,
            })
        
        return result
        
    except Exception as e:
        print(f'Error fetching {code}: {e}')
        return None


def main():
    all_segments = {}
    
    for code, info in STOCKS.items():
        print(f'Fetching {info["name"]} ({code})...')
        segments = fetch_business_segments(code)
        if segments:
            all_segments[info['symbol']] = segments
            print(f'  Report date: {segments["report_date"]}')
            print(f'  Product segments: {len(segments["by_product"])}')
            print(f'  Industry segments: {len(segments["by_industry"])}')
            for seg in segments['by_product']:
                income_yi = seg['income'] / 1e8 if seg['income'] else 0
                print(f'    {seg["name"]}: 收入{income_yi:.2f}亿, 占比{seg["ratio"]*100:.1f}%, 利润率{seg["profit_margin"]*100:.1f}%')
        else:
            print(f'  No data available')
        print()
    
    # Write to business_segments.js
    output_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'business_segments.js')
    js_content = f"""// Auto-generated business segment data for SOTP valuation - {dates_str if 'dates_str' in dir() else '2026-07-01'}
const BUSINESS_SEGMENTS = {json.dumps(all_segments, ensure_ascii=False, indent=2)};
"""
    
    # Fix the date reference
    from datetime import datetime
    today_str = datetime.now().strftime('%Y-%m-%d')
    js_content = f"""// Auto-generated business segment data for SOTP valuation - {today_str}
const BUSINESS_SEGMENTS = {json.dumps(all_segments, ensure_ascii=False, indent=2)};
"""
    
    with open(output_path, 'w', encoding='utf-8') as f:
        f.write(js_content)
    
    print(f'Written to {output_path}')
    print(f'Total stocks with segment data: {len(all_segments)}')


if __name__ == '__main__':
    main()
