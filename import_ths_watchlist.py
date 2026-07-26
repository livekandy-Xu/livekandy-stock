#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
同花顺远航版 自选股批量导入 StockInsight
---------------------------------------
输入：三张截图解析得到的「全部自选」 + 「行业龙头」列表（手动维护在 THS_IMPORT 字典里）
逻辑：
  - 与 existing user_data.json 中已存在的自定义股 + 14 内置样本股 + 2 extra 股票去重
  - 跳过基金/非股票标的（160637 创业板LOF基金）
  - 新股写入 stockinsight_watchlist 与 stockinsight_custom_stocks（结构与 addStockByCode 一致）
  - 给每只新股附 "同花顺-全部自选" / "同花顺-行业龙头" 直接标签（写入 stockinsight_stock_tags）
  - 备份原 user_data.json 到 user_data.json.bak.<timestamp>
输出：成功的导入报告（标的数 / 重复 / 失败原因）
"""

import json, os, sys, shutil
from datetime import datetime

ROOT = os.path.dirname(os.path.abspath(__file__))
USER_DATA_PATH = os.path.join(ROOT, 'user_data.json')

# 同花顺截图解析结果（按 image1=全部自选，image2+3=行业龙头）。
# 注：HK 代码前补 0 至 5 位；A 股 6 位。
THS_IMPORT = {
    '全部自选': [
        # (code, name) ；HK 码请保留用户截图里的原始写法，程序统一 padStart 至 5 位
        ('000333', '美的集团'),
        ('HK0700', '腾讯控股'),
        ('HK9863', '零跑汽车'),
        ('600887', '伊利股份'),
        ('601318', '中国平安'),
        ('002027', '分众传媒'),
        ('002555', '三七互娱'),
        ('002327', '富安娜'),
        ('002594', '比亚迪'),
        ('300274', '阳光电源'),
        ('HK1810', '小米集团-W'),
        ('HK9988', '阿里巴巴-W'),
        ('600036', '招商银行'),
        ('002714', '牧原股份'),
        ('600585', '海螺水泥'),
        ('603259', '药明康德'),
        ('300760', '迈瑞医疗'),
        ('688017', '绿的谐波'),
        ('HK9880', '优必选'),
        ('160637', '创业板LOF基金'),   # 这只是基金，跳过
        ('300033', '同花顺'),
        ('600276', '恒瑞医药'),
        ('002416', '爱施德'),
        ('600133', '东湖高新'),
        ('689009', '九号公司-WD'),
        ('600519', '贵州茅台'),
        ('000538', '云南白药'),
        ('600066', '宇通客车'),
        ('601717', '中创智领'),
        ('000725', '京东方A'),
        ('300750', '宁德时代'),
    ],
    '行业龙头': [
        ('HK1585', '雅迪控股'),
        ('HK06049','保利物业'),       # 与全部自选去重时按 symbol 比较
        ('000726', '鲁 泰A'),
        ('600309', '万华化学'),
        ('601766', '中国中车'),
        ('600795', '国电电力'),
        ('002293', '罗莱生活'),
        ('601398', '工商银行'),
        ('600585', '海螺水泥'),       # dup of 全部自选
        ('600028', '中国石化'),
        ('601318', '中国平安'),       # dup of 全部自选
        ('600887', '伊利股份'),       # dup of 全部自选
        ('002594', '比亚迪'),         # dup of 全部自选
        ('002714', '牧原股份'),       # dup of 全部自选
        ('603288', '海天味业'),
        ('HK0700', '腾讯控股'),       # dup of 全部自选
        ('600276', '恒瑞医药'),       # dup of 全部自选
        ('600600', '青岛啤酒'),
        ('HK9633', '农夫山泉'),
        ('600989', '宝丰能源'),
        ('603259', '药明康德'),       # dup of 全部自选
        ('600066', '宇通客车'),       # dup of 全部自选
        ('HK3690', '美团-W'),
        ('002043', '兔宝宝'),
        ('600048', '保利发展'),
        ('600660', '福耀玻璃'),
        ('002415', '海康威视'),
        ('300750', '宁德时代'),       # dup of 全部自选
        ('000725', '京东方A'),         # dup of 全部自选
        ('601138', '工业富联'),
        ('688981', '中芯国际'),
        ('601615', '明阳智能'),
        ('002475', '立讯精密'),
        ('688256', '寒武纪'),
        ('601668', '中国建筑'),
        ('000895', '双汇发展'),
        ('601919', '中远海控'),
        ('601012', '隆基绿能'),
        ('600941', '中国移动'),
        ('002352', '顺丰控股'),
        ('601899', '紫金矿业'),
        ('600900', '长江电力'),
        ('601088', '中国神华'),
        ('HK9961', '携程集团-S'),
        ('HK2097', '蜜雪集团'),
        ('HK9992', '泡泡玛特'),
    ],
}

# 内置 14 + extra 2（共 16 只内置股，避免被覆盖为自定义空条目）
BUILTIN_SYMBOLS = {
    '002594.SZ', '601318.SH', '600887.SH', '002027.SZ', '09988.HK',
    '603259.SH', '600276.SH', '300033.SZ', '002416.SZ', '600133.SH',
    '002327.SZ', '01810.HK', '002555.SZ', '300274.SZ', '600585.SH', '600036.SH',
}

# 跳过标的（非股票）
SKIP_CODES = {'160637'}  # 创业板LOF基金


def normalize_code(raw_code):
    """Return (canonical_code_for_match, market, is_hk) given raw stock code string."""
    raw = raw_code.strip()
    # 香港代码：HK 开头 OR 4-5 位全数字且非A股前缀
    is_hk_input = raw.upper().startswith('HK')
    pure_digits = raw.upper().lstrip('HK').lstrip('0') or '0'
    # Heuristic: A股 6 位数字；HK 4-5 位数字（用户在截图里少数会写成 0700/9863，多数写成 HK0700/HK9863）
    digits = ''.join(c for c in raw if c.isdigit())
    if not digits:
        return None, None, False
    # 用户写 "HK0700" / "HK6049" → digits=4 或 5
    # 4-5 位且全部 HK 前缀 → HK
    if is_hk_input or (len(digits) in (4, 5) and len(digits) <= 5):
        # 港股代码 → 市场 hk，symbol 用 5 位 padStart
        hk_padded = digits.zfill(5)
        return hk_padded, 'hk', True
    if len(digits) == 6:
        if digits.startswith('6'):
            return digits, 'sh', False
        if digits.startswith('0') or digits.startswith('3') or digits.startswith('8') or digits.startswith('4') or digits.startswith('9'):
            # 8/9 开头一般科创板/创业板，归 sz（akshare 也接受 sz）
            return digits, 'sz', False
    return None, None, False


def make_symbol(market, code):
    if market == 'hk':
        return code + '.HK'
    if market == 'sh':
        return code + '.SH'
    if market == 'sz':
        return code + '.SZ'
    return None


def load_user_data():
    if not os.path.exists(USER_DATA_PATH):
        return {'state': {}}
    with open(USER_DATA_PATH, 'r', encoding='utf-8') as f:
        return json.load(f)


def save_user_data(data):
    # 备份
    if os.path.exists(USER_DATA_PATH):
        ts = datetime.now().strftime('%Y%m%d_%H%M%S')
        bak = USER_DATA_PATH + '.bak.' + ts
        shutil.copy2(USER_DATA_PATH, bak)
        print(f'[INFO] backup -> {os.path.basename(bak)}')
    with open(USER_DATA_PATH, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


def main():
    user_data = load_user_data()
    state = user_data.get('state', {})
    if 'state' not in user_data:
        user_data['state'] = state

    # 解出已有的 watchlist + custom_stocks symbols
    try:
        watchlist = json.loads(state.get('stockinsight_watchlist', '[]'))
    except Exception:
        watchlist = []
    try:
        custom_stocks = json.loads(state.get('stockinsight_custom_stocks', '{}'))
    except Exception:
        custom_stocks = {}
    try:
        stock_tags = json.loads(state.get('stockinsight_stock_tags', '{}'))
    except Exception:
        stock_tags = {}

    existing_symbols = set(BUILTIN_SYMBOLS) | {item.get('symbol') for item in watchlist if item.get('symbol')} | set(custom_stocks.keys())
    print(f'[INFO] 已存在 symbol（含 16 内置）: {len(existing_symbols)} 个')

    # 收集全部输入并按 symbol 归并 source
    symbol_to_sources = {}  # symbol -> set(sources)
    symbol_to_name = {}     # symbol -> name
    symbol_to_market = {}   # symbol -> market
    symbol_to_code = {}     # symbol -> code
    skipped = []
    parse_failed = []

    for source, lst in THS_IMPORT.items():
        for raw_code, name in lst:
            raw_digits = ''.join(c for c in raw_code if c.isdigit())
            if raw_digits in SKIP_CODES:
                skipped.append((raw_code, name, 'LOF基金，非股票标的'))
                continue
            code, market, is_hk = normalize_code(raw_code)
            if not code or not market:
                parse_failed.append((raw_code, name, '无法识别代码格式'))
                continue
            symbol = make_symbol(market, code)
            if not symbol:
                parse_failed.append((raw_code, name, 'symbol 拼装失败'))
                continue
            symbol_to_sources.setdefault(symbol, set()).add(source)
            symbol_to_name[symbol] = name
            symbol_to_market[symbol] = market
            symbol_to_code[symbol] = code

    print(f'[INFO] 输入 {len(symbol_to_sources)} 只独立标的（已去重）')

    # 新股与已存在的符号相交 → 跳过
    to_add_symbols = [s for s in symbol_to_sources.keys() if s not in existing_symbols]
    to_add_symbols.sort()
    dup_symbols = [s for s in symbol_to_sources.keys() if s in existing_symbols]

    print(f'[INFO] 新增（未在自选股列表中）: {len(to_add_symbols)} 只')
    print(f'[INFO] 重复（已存在，跳过）: {len(dup_symbols)} 只')

    # 写入 watchlist + custom_stocks
    added = []
    for sym in to_add_symbols:
        market = symbol_to_market[sym]
        code = symbol_to_code[sym]
        name = symbol_to_name[sym]
        currency = 'HK$' if market == 'hk' else '¥'
        watchlist.append({
            'symbol': sym, 'name': name, 'market': market, 'code': code, 'currency': currency, 'is_custom': True,
        })
        custom_stocks[sym] = {
            'current_price': 0, 'prev_close': 0,
            'pe_ttm': 0, 'pb': 0, 'eps_ttm': 0,
            'total_market_cap_yi': 0, 'total_shares_yi': 0,
            'dps_ttm': 0, 'dividend_yield': 0,
            'price_history': None, 'dividends': None, 'annual_dividends': None,
            'news': None, 'opinion': None, 'has_full_data': False,
        }
        added.append(sym)

    # 同步给所有抓到的 symbol（含 dup）打上来源标签，便于"个股标签筛选"
    tag_log = []
    for sym, sources in symbol_to_sources.items():
        for src in sources:
            tag = '同花顺-' + src
            lst = stock_tags.get(sym) or []
            if tag not in lst:
                lst.append(tag)
                stock_tags[sym] = lst
                tag_log.append((sym, tag, 'add'))

    # 写回 user_data
    state['stockinsight_watchlist'] = json.dumps(watchlist, ensure_ascii=False)
    state['stockinsight_custom_stocks'] = json.dumps(custom_stocks, ensure_ascii=False)
    state['stockinsight_stock_tags'] = json.dumps(stock_tags, ensure_ascii=False)
    state['_last_ths_import'] = json.dumps({
        'importedAt': datetime.now().isoformat(timespec='seconds'),
        'added': len(added),
        'duplicates': len(dup_symbols),
        'skipped': skipped,
        'parseFailed': parse_failed,
    }, ensure_ascii=False)
    user_data['state'] = state

    save_user_data(user_data)

    # 输出报告
    print()
    print('=' * 70)
    print('✅ 导入完成')
    print('=' * 70)
    print(f'新增 {len(added)} 只 / 重复 {len(dup_symbols)} 只 / 跳过 {len(skipped)} 只 / 识别失败 {len(parse_failed)} 只')
    print()
    print('--- 新增（建议刷新数据拉取完整历史） ---')
    for sym in added:
        sources = sorted(symbol_to_sources[sym])
        name = symbol_to_name[sym]
        print(f'  {sym:<14} {name:<14}  标签: [{"、".join(sources)}]')
    print()
    if dup_symbols:
        print('--- 重复（已存在，保持原状） ---')
        for sym in dup_symbols:
            sources = sorted(symbol_to_sources[sym])
            name = symbol_to_name[sym]
            print(f'  {sym:<14} {name:<14}  匹配标签: [{"、".join(sources)}]')
    print()
    if skipped:
        print('--- 跳过（非股票） ---')
        for c, n, r in skipped:
            print(f'  {c:<8} {n:<14} 原因: {r}')
    if parse_failed:
        print('--- 识别失败 ---')
        for c, n, r in parse_failed:
            print(f'  {c:<8} {n:<14} 原因: {r}')
    print()
    print(f'标签写入：{len(tag_log)} 条直接标签（按 symbol 持久化在 stockinsight_stock_tags）')
    print()
    print('接下来（需要你执行 2 步）：')
    print('  1) 浏览器硬刷新 prototype.html （Ctrl+Shift+R）—— 49 只立即出现，来源标签展示在名称旁')
    print('  2) 点自选股列表右上方「刷新」按钮 —— 触发 data_server.py 拉取完整历史/分红/财报')


if __name__ == '__main__':
    main()
