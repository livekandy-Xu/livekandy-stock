#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""批量补抓 region_split 中 status='not_found' 的股票分地区收入（NeoData）。

复用 data_server.fetch_region_split_neodata（已含解析/落库/重生成 JS）。
剔除代理环境变量（沙箱 127.0.0.1:7897 会阻断出站）。
"""
import os
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.dirname(ROOT))  # db_mysql.py 在项目根目录

# 剔除代理（关键：否则 urllib 出站被 127.0.0.1:7897 阻断）
for k in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):
    os.environ.pop(k, None)

import db_mysql
from data_server import fetch_region_split_neodata


def main():
    rows = db_mysql.query("market", "SELECT DISTINCT symbol FROM region_split WHERE status='not_found' ORDER BY symbol")
    syms = [r["symbol"] for r in rows]
    print("待补抓 symbol 数量:", len(syms))
    ok_count = 0
    fail = []
    for sym in syms:
        try:
            res = fetch_region_split_neodata(sym, "", merge=True)
            if res.get("ok"):
                yrs = res.get("years") or {}
                ok_count += 1
                print("OK   %s -> %d 期" % (sym, len(yrs)))
            else:
                fail.append((sym, res.get("error") or res.get("note")))
                print("FAIL %s -> %s" % (sym, (res.get("error") or res.get("note"))[:80]))
        except Exception as e:
            fail.append((sym, repr(e)))
            print("ERR  %s -> %s" % (  (sym), e))
    print("\n=== 汇总 ===")
    print("成功:", ok_count, "/", len(syms))
    print("失败:", len(fail))
    for s, e in fail:
        print("  ", s, e)


if __name__ == "__main__":
    main()
