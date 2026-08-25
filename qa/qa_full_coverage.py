# -*- coding: utf-8 -*-
"""
QA: 后端完整数据 orchestrator 覆盖清单 (T7-T8)
工程师：寇豆码 | QA：严过关
不联网：stub 全部 fetch_* 联网函数，仅验证 data_coverage 注入逻辑与 A/H 差异标注。
"""
import sys, os
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import data_server as ds

# ---- stub 联网函数（返回最小可计算 mock，不触发任何网络）----
def mk_quote(market, code):
    return {'current_price':10.0,'prev_close':9.0,'pe_ttm':5.0,'pb':1.0,'eps_ttm':2.0,
            'total_market_cap_yi':100.0,'total_shares_yi':10.0}
def mk_div_sina(code): return [{'year':2023,'dps':1.0}]
def mk_div_hk(code): return [{'year':2023,'dps':1.0,'date':'2023-06-01'}]
def mk_prices(market, code):
    return [{'date':'2023-01-01','close':10.0,'high':11.0,'low':9.0,'raw_close':10.0,'vol':1000}]
def mk_hk_ind(code): return None
def mk_fin(market, code, hk_ind, max_div_year):
    return {'annual_financials':{'2023':{}},'sixgate':{'roe':0.1}}
def mk_news(market, code): return [{'title':'t'}]
def mk_ind(code, market): return {'name':'科技'}
def mk_q(code, market): return {'fcf':[]}

for nm, fn in [('fetch_quote',mk_quote),('fetch_dividends_sina',mk_div_sina),
               ('fetch_dividends_hk',mk_div_hk),('fetch_prices_chunked',mk_prices),
               ('fetch_hk_indicators',mk_hk_ind),('fetch_financials',mk_fin),
               ('fetch_news',mk_news),('fetch_industry',mk_ind),('fetch_quarterly',mk_q)]:
    setattr(ds, nm, fn)

fails = 0
def check(name, cond, detail=''):
    global fails
    if cond: print('  PASS ' + name)
    else: print('  FAIL ' + name + ' — ' + detail); fails += 1

# 管线已串的 7 个模块（mock 全成功 → covered）
NEED_GAP = ['research','news_count','sentiment_trend','turnover5y','activity','guba',
            'margin','macro','observe','holders','events','north','roe','celebrity','segment','analyst']

for market, code in [('hk','09988'),('sh','600519')]:
    res = ds.fetch_stock_full_data(code, market)
    dc = res.get('data_coverage')
    tag = '港股' if market == 'hk' else 'A股'
    check('[%s] result 含 data_coverage' % market, dc is not None)
    if not dc:
        continue
    check('[%s] total=23（对齐审计 D.4 全功能模块+行情类）' % market, dc['total'] == 23, '实际 ' + str(dc['total']))
    check('[%s] covered+gaps=total' % market, dc['covered'] + dc['gaps'] == dc['total'],
          '%d+%d!=%d' % (dc['covered'], dc['gaps'], dc['total']))
    check('[%s] market_tag=%s' % (market, tag), dc['market_tag'] == tag)
    check('[%s] covered=7（mock 管线全成功）' % market, dc['covered'] == 7, '实际 ' + str(dc['covered']))
    gaps = {m['module']: m for m in dc['modules'] if m['status'] == 'gap'}
    miss = [k for k in NEED_GAP if k not in gaps]
    check('[%s] 全部 15 个未串模块登记为 gap' % market, len(miss) == 0, '缺: ' + ','.join(miss))
    # 每个 gap 必须含触发方式 note（供「特别标注提醒未获取数据」）
    no_note = [m['module'] for m in dc['modules'] if m['status'] == 'gap' and not m.get('note')]
    check('[%s] 所有 gap 含触发方式 note' % market, len(no_note) == 0, '缺note: ' + ','.join(no_note))
    # A/H 差异标注
    for k in ['guba','margin','north']:
        if market == 'hk':
            check('[%s] %s 标注「港股GAP」' % (market, k), '港股GAP' in gaps[k].get('note',''))
        else:
            check('[%s] %s 仅 A股（港股GAP 标注仅港股出现）' % (market, k),
                  'A股专属' in gaps[k].get('note',''))
    if market == 'hk':
        check('[hk] research 源侧标注「港股脱水」', '港股脱水' in (gaps['research'].get('source','') + ' ' + gaps['research'].get('note','')))

print('\n================ T7-T8 coverage 测试 ================')
print('FAIL=%d' % fails)
sys.exit(1 if fails else 0)
