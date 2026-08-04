#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""后端 fetch_holders QA（py 单元测试）：验证 A/HK 分流 + 字段映射 + market 标记。

mock akshare 后跑 data_server.fetch_holders，断言：
1) A 股 6 位 → 走 zh_a（北向）路径，northbound 有 shares/pct，market='a'
2) 港股 5 位 → 走 zh_hk（南向）路径，market='hk'，source 含「港股通南向」
3) 字段：'持股数量'→shares；'持股数量占A股百分比'→pct；'持股日期'→asof
4) 错误/无字段时 northbound=None（卡片诚实回落），整体不崩
5) is_hk 判定：5 位港股代码、market='hk' 都触发港股路径
6) 港股不查 stock_zh_a_gdhs（接口只支持 A 股，强制跳过）

运行：python qa/qa_fetch_holders.py
"""
import sys
import os
from unittest.mock import patch, MagicMock

# 注入项目 venv 的 akshare 路径（与 data_server.py 同款）
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VENV_SP = os.path.join(ROOT, 'py-backend', '.venv', 'Lib', 'site-packages')
if VENV_SP not in sys.path:
    sys.path.insert(0, VENV_SP)
sys.path.insert(0, ROOT)

# data_server.fetch_holders 内部用 `import akshare as ak`，需 mock sys.modules['akshare']
# 先确保 akshare 路径能 import（即便 venv 缺也行），data_server 才会顺利加载
try:
    import akshare  # noqa: F401
    AKSHARE_OK = True
except Exception:
    AKSHARE_OK = False

import data_server  # noqa: E402

# ---------- mock akshare 数据构造 ---------- #

def df_a(hold_date='2024-08-16', shares=81136023, ratio=4.47, close=240.0):
    """模拟 stock_hsgt_individual_zh_a_em 返回"""
    df = MagicMock()

    def _len(self): return 1
    type(df).__len__ = _len
    df.columns = ['持股日期', '当日收盘价', '当日涨跌幅', '持股数量', '持股市值',
                  '持股数量占A股百分比', '今日增持股数', '今日增持资金', '今日持股市值变化']
    last = {
        '持股日期': hold_date,
        '当日收盘价': close,
        '当日涨跌幅': -0.5,
        '持股数量': shares,
        '持股市值': shares * close,
        '持股数量占A股百分比': ratio,
        '今日增持股数': 0,
        '今日增持资金': 0,
        '今日持股市值变化': 0,
    }
    iloc_last = MagicMock()
    iloc_last.to_dict = lambda: last
    df.iloc = MagicMock()
    df.iloc.__getitem__ = lambda self, k: iloc_last
    return df


def df_hk(hold_date='2026-07-29', shares=1945246504, ratio=10.14, close=100.0):
    """模拟 stock_hsgt_individual_zh_hk_em 返回"""
    df = MagicMock()
    def _len(self): return 1
    type(df).__len__ = _len
    df.columns = ['持股日期', '当日收盘价', '当日涨跌幅', '持股数量', '持股市值',
                  '持股数量占A股百分比', '持股市值变化-1日', '持股市值变化-5日', '持股市值变化-10日']
    last = {
        '持股日期': hold_date,
        '当日收盘价': close,
        '当日涨跌幅': -0.3,
        '持股数量': shares,
        '持股市值': shares * close,
        '持股数量占A股百分比': ratio,
        '持股市值变化-1日': 0,
        '持股市值变化-5日': 0,
        '持股市值变化-10日': 0,
    }
    iloc_last = MagicMock()
    iloc_last.to_dict = lambda: last
    df.iloc = MagicMock()
    df.iloc.__getitem__ = lambda self, k: iloc_last
    return df


def df_gdhs(records=None):
    """模拟 stock_zh_a_gdhs_detail_em 返回"""
    if records is None:
        records = [
            ('2025-12-31', 350000),
            ('2025-09-30', 360000),
        ]
    df = MagicMock()
    def _len(self): return len(records)
    type(df).__len__ = _len

    def _iterrows():
        for i, (d, c) in enumerate(records):
            row = MagicMock()
            row_map = {
                '代码': '002594',
                '名称': '比亚迪',
                '股东户数统计截止日': d,
                '股东户数-本次': c,
                '股东户数-上次': c - 1000,
            }
            # MagicMock 把方法当 bound 调用，lambda 必须接受 self
            def _make_g(m):
                return lambda *a, _m=m: _m[a[-1] if a else '代码']
            row.__getitem__ = _make_g(row_map)
            yield i, row

    df.iterrows = _iterrows
    df.columns = ['代码', '名称', '股东户数统计截止日', '股东户数-本次', '股东户数-上次']
    return df


def df_empty():
    """空/缺列的 DataFrame"""
    df = MagicMock()
    def _len(self): return 1
    type(df).__len__ = _len
    df.columns = ['其他列', '当日收盘价']
    return df


def make_ak(stock_hsgt=None, stock_gdhs=None, throw_gdhs=False):
    """构造 mock akshare 模块"""
    ak = MagicMock()
    ak.stock_hsgt_individual_em = MagicMock(return_value=stock_hsgt if stock_hsgt is not None else df_a())
    if throw_gdhs:
        ak.stock_zh_a_gdhs_detail_em = MagicMock(side_effect=Exception('econnreset'))
        ak.stock_zh_a_gdhs = MagicMock(side_effect=Exception('econnreset'))
    else:
        ak.stock_zh_a_gdhs_detail_em = MagicMock(return_value=stock_gdhs if stock_gdhs is not None else df_gdhs())
        ak.stock_zh_a_gdhs = MagicMock(return_value=stock_gdhs if stock_gdhs is not None else df_gdhs())
    return ak


# ---------- 测试 ---------- #

def run():
    pass_cnt, fail_cnt = 0, 0
    def ok(name, cond):
        nonlocal pass_cnt, fail_cnt
        if cond: pass_cnt += 1
        else:
            fail_cnt += 1
            print('FAIL', name)

    # === 1. A 股：6 位代码走 zh_a（北向） ===
    with patch.dict(sys.modules, {'akshare': make_ak(stock_hsgt=df_a(), stock_gdhs=df_gdhs())}):
        r = data_server.fetch_holders('002594', 'a')
    ok('A 股: 返回非 None', r is not None)
    ok('A 股: market="a"', r.get('market') == 'a')
    ok('A 股: holders 有 2 条(从 gdhs)', r.get('holders') and len(r['holders']) == 2)
    ok('A 股: northbound.shares 是 81136023(整数)', r.get('northbound') and r['northbound']['shares'] == 81136023)
    ok('A 股: northbound.pct 是 4.47', r.get('northbound') and abs(r['northbound']['pct'] - 4.47) < 1e-6)
    ok('A 股: asof 是 2024-08-16', r.get('northbound') and r['northbound']['asof'] == '2024-08-16')
    ok('A 股: source 含「北向持仓」', r.get('source') and '北向持仓' in r['source'])
    ok('A 股: source 不含「港股通南向」', r.get('source') and '港股通南向' not in r['source'])

    # === 2. 港股：5 位代码走 zh_hk（南向） ===
    with patch.dict(sys.modules, {'akshare': make_ak(stock_hsgt=df_hk())}):
        r = data_server.fetch_holders('09988', 'hk')
    ok('港股: 返回非 None', r is not None)
    ok('港股: market="hk"', r.get('market') == 'hk')
    ok('港股: holders 是 None(港股无 gdhs)', r.get('holders') is None)
    ok('港股: northbound.shares 是 1945246504', r.get('northbound') and r['northbound']['shares'] == 1945246504)
    ok('港股: northbound.pct 是 10.14', r.get('northbound') and abs(r['northbound']['pct'] - 10.14) < 1e-6)
    ok('港股: source 含「港股通南向」', r.get('source') and '港股通南向' in r['source'])
    ok('港股: source 不含「北向持仓」', r.get('source') and '北向持仓' not in r['source'])

    # === 3. 港股代码但未传 market='hk'，通过 5 位长度推断 ===
    with patch.dict(sys.modules, {'akshare': make_ak(stock_hsgt=df_hk())}):
        r = data_server.fetch_holders('01810', '')
    ok('5位代码自动判定港股: market="hk"', r.get('market') == 'hk')
    ok('5位代码自动判定港股: source 含「港股通南向」', r.get('source') and '港股通南向' in r['source'])

    # === 4. 港股不应调 stock_zh_a_gdhs（接口只支持 A 股） ===
    ak_mock = make_ak(stock_hsgt=df_hk())
    with patch.dict(sys.modules, {'akshare': ak_mock}):
        data_server.fetch_holders('09988', 'hk')
    ok('港股未调 stock_zh_a_gdhs_detail_em', not ak_mock.stock_zh_a_gdhs_detail_em.called)
    ok('港股未调 stock_zh_a_gdhs', not ak_mock.stock_zh_a_gdhs.called)

    # === 5. A 股走 gdhs 新接口（detail_em），旧接口作 fallback ===
    ak_mock = make_ak(stock_hsgt=df_a(), stock_gdhs=df_gdhs())
    with patch.dict(sys.modules, {'akshare': ak_mock}):
        data_server.fetch_holders('002594', 'a')
    ok('A 股优先调 stock_zh_a_gdhs_detail_em', ak_mock.stock_zh_a_gdhs_detail_em.called)

    # === 6. 错误/全错时优雅回落（不崩） ===
    with patch.dict(sys.modules, {'akshare': make_ak(throw_gdhs=True)}):
        # 仍然有 stock_hsgt 返回，ak.stock_zh_a_gdhs_detail_em 抛错被捕获，holders=None
        # 但 northbound 应该有，函数不返回 None
        r = data_server.fetch_holders('002594', 'a')
    ok('部分错时 A 股 fetch_holders 不返回 None(北向还能用)', r is not None)
    ok('部分错时 A 股 northbound 仍可用', r.get('northbound') and r['northbound']['shares'] == 81136023)
    ok('部分错时 A 股 holders=None(gdhs 失败)', r.get('holders') is None)

    # 全错：北向也抛
    bad_ak = MagicMock()
    bad_ak.stock_hsgt_individual_em = MagicMock(side_effect=Exception('econnreset'))
    bad_ak.stock_zh_a_gdhs_detail_em = MagicMock(side_effect=Exception('econnreset'))
    bad_ak.stock_zh_a_gdhs = MagicMock(side_effect=Exception('econnreset'))
    with patch.dict(sys.modules, {'akshare': bad_ak}):
        r = data_server.fetch_holders('002594', 'a')
    ok('全错时 A 股 fetch_holders 返回 None', r is None)
    with patch.dict(sys.modules, {'akshare': bad_ak}):
        r = data_server.fetch_holders('09988', 'hk')
    ok('全错时港股 fetch_holders 返回 None', r is None)

    # === 7. 北向 DataFrame 缺关键列(持股数量)→ northbound=None，holders 仍可用 ===
    empty_ak = MagicMock()
    empty_ak.stock_hsgt_individual_em = MagicMock(return_value=df_empty())
    empty_ak.stock_zh_a_gdhs_detail_em = MagicMock(return_value=df_gdhs())
    empty_ak.stock_zh_a_gdhs = MagicMock(return_value=df_gdhs())
    with patch.dict(sys.modules, {'akshare': empty_ak}):
        r = data_server.fetch_holders('002594', 'a')
    ok('北向缺持股数量列时 northbound=None', r is not None and r['northbound'] is None)
    ok('北向缺持股数量列但 holders 仍可用 → 返回 holders', r is not None and r['holders'] and len(r['holders']) == 2)

    # === 8. 边界：5 位代码 + 6 位数混合，re 只允许 5/6 位 ===
    with patch.dict(sys.modules, {'akshare': make_ak()}):
        r = data_server.fetch_holders('1234', '')  # 4 位：拒绝
    ok('4位代码拒绝(返回 None)', r is None)
    with patch.dict(sys.modules, {'akshare': make_ak()}):
        r = data_server.fetch_holders('1234567', '')  # 7 位：拒绝
    ok('7位代码拒绝(返回 None)', r is None)

    # === 9. 上一代 bug 回归：原 stock_hsgt_hold_stock_em(symbol=ak_code) 接口错用 ===
    ak_mock = make_ak(stock_hsgt=df_a())
    with patch.dict(sys.modules, {'akshare': ak_mock}):
        data_server.fetch_holders('002594', 'a')
    ok('回归: 不再调 stock_hsgt_hold_stock_em(排行榜接口)',
       not (hasattr(ak_mock, 'stock_hsgt_hold_stock_em') and ak_mock.stock_hsgt_hold_stock_em.called))

    print('\n' + ('fetch_holders QA 全部通过 (%d)' % pass_cnt if fail_cnt == 0
                  else 'fetch_holders QA 失败: %d / %d' % (fail_cnt, pass_cnt)))
    return 0 if fail_cnt == 0 else 1


if __name__ == '__main__':
    sys.exit(run())
