#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fetch SOTP segment data for new stocks"""
import sys, os, json, gzip, urllib.request

if sys.platform == 'win32':
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fetch_business_segments import fetch_business_segments

# Additional stocks to fetch SOTP for
STOCKS = [
    ('SH603259', '药明康德', '603259.SH'),
    ('SH600276', '恒瑞医药', '600276.SH'),
    ('SZ300033', '同花顺', '300033.SZ'),
    ('SZ002416', '爱施德', '002416.SZ'),
    ('SH600133', '东湖高新', '600133.SH'),
    ('SZ002327', '富安娜', '002327.SZ'),
]

# Load existing data
existing_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'business_segments.js')
with open(existing_path, 'r', encoding='utf-8') as f:
    content = f.read()
all_segs = json.loads(content.split('const BUSINESS_SEGMENTS = ')[1].rstrip().rstrip(';'))

for ec, name, symbol in STOCKS:
    print(f'Fetching {name} ({ec})...')
    segs = fetch_business_segments(ec)
    if segs:
        all_segs[symbol] = segs
        print(f'  OK: {len(segs["by_product"])} product segments')
    else:
        print(f'  No data available')

# Write updated file
js_content = "// Auto-generated business segment data - " + __import__('time').strftime("%Y-%m-%d %H:%M") + "\n"
js_content += "const BUSINESS_SEGMENTS = " + json.dumps(all_segs, ensure_ascii=False, indent=2) + ";\n"

with open(existing_path, 'w', encoding='utf-8') as f:
    f.write(js_content)

print(f"\nTotal stocks with SOTP data: {len(all_segs)}")
for sym, segs in all_segs.items():
    names = [s['name'] for s in segs.get('by_product', [])]
    print(f"  {sym}: {', '.join(names[:4])}")
