#!/usr/bin/env python3
"""Fetch business segment data from EastMoney API for SOTP valuation."""

import urllib.request
import json
import gzip
import sys
import os

# 去代理：本机 HTTP_PROXY/HTTPS_PROXY=127.0.0.1:7897 会让出站请求全部失败
os.environ.pop("HTTP_PROXY", None)
os.environ.pop("HTTPS_PROXY", None)

HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    'Referer': 'https://emweb.securities.eastmoney.com/PC_HSF10/BusinessAnalysis/Index',
    'Accept-Encoding': 'gzip',
}

# 受管股票列表：取自 universe.load_full_universe()（仅 A 股；港股无此分部数据）。
# 不再硬编码子集，确保「更新全部数据」覆盖全量 A 股。
def build_stock_map():
    out = {}
    try:
        from universe import load_full_universe
        for u in load_full_universe():
            sym = u["symbol"]
            if sym.endswith(".HK"):
                continue
            code = ("SH" if sym.endswith("SH") else "SZ") + sym.split(".")[0]
            out[code] = {"name": u["name"], "symbol": sym}
    except Exception as _e:
        sys.stderr.write("[segments] universe 加载失败: %s\n" % _e)
    return out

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


def load_existing_segments(path):
    """加载既有 business_segments.js，返回 dict 或空 dict（merge 安全，非破坏性）。"""
    if not os.path.exists(path):
        return {}
    try:
        txt = open(path, encoding='utf-8').read()
        m = re.search(r'const\s+BUSINESS_SEGMENTS\s*=\s*(\{)', txt)
        if not m:
            return {}
        start = m.start(1)
        depth = 0
        for i in range(start, len(txt)):
            if txt[i] == '{':
                depth += 1
            elif txt[i] == '}':
                depth -= 1
                if depth == 0:
                    break
        return json.loads(txt[start:i + 1])
    except Exception:
        return {}


def main():
    import argparse
    import re
    parser = argparse.ArgumentParser(description='抓取业务分部数据 → business_segments.js')
    parser.add_argument('--symbol', help='单只 symbol（如 002594.SZ），仅更新该股（merge 安全）')
    args = parser.parse_args()

    output_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'business_segments.js')

    if args.symbol:
        # 单只 merge 模式：加载既有 + 仅更新该 symbol
        all_segments = load_existing_segments(output_path)
        sym = args.symbol.strip()
        code_part = sym.split('.')[0]
        suffix = sym.split('.')[1] if '.' in sym else ''
        code = ('SH' if suffix == 'SH' else 'SZ') + code_part
        print(f'[segments] 单只模式: {sym} (东财 code={code})')
        segments = fetch_business_segments(code)
        if segments:
            all_segments[sym] = segments
            print(f'  Report date: {segments["report_date"]}')
            print(f'  Product segments: {len(segments["by_product"])}')
            print(f'  Industry segments: {len(segments["by_industry"])}')
        else:
            print(f'  No data available')
        from datetime import datetime
        today_str = datetime.now().strftime('%Y-%m-%d')
        js_content = f"""// Auto-generated business segment data for SOTP valuation - {today_str}
const BUSINESS_SEGMENTS = {json.dumps(all_segments, ensure_ascii=False, indent=2)};
"""
        with open(output_path, 'w', encoding='utf-8') as f:
            f.write(js_content)
        print(f'Merged {sym} into {output_path} (total {len(all_segments)} stocks)')
        return

    # 全量模式（原逻辑）
    all_segments = {}
    STOCKS = build_stock_map()
    print(f'[segments] 共 {len(STOCKS)} 只 A 股（取自 universe）')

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
    from datetime import datetime
    today_str = datetime.now().strftime('%Y-%m-%d')
    js_content = f"""// Auto-generated business segment data for SOTP valuation - {today_str}
const BUSINESS_SEGMENTS = {json.dumps(all_segments, ensure_ascii=False, indent=2)};
"""

    with open(output_path, 'w', encoding='utf-8') as f:
        f.write(js_content)

    # T05：JS 落盘后并网写入 market.db（best-effort，失败不影响抓取）
    try:
        import db_write_market
        db_write_market.sync_business_segments()
    except Exception as _e:
        print(f'  [warn] market.db 同步失败（不影响 JS 落盘）: {_e}')

    print(f'Written to {output_path}')
    print(f'Total stocks with segment data: {len(all_segments)}')


if __name__ == '__main__':
    main()
