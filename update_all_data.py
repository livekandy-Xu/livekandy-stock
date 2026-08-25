#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""统一数据刷新入口（update_all_data.py）—— 全量受管编排器。

设计原则（对齐「先取全量、再分模块分析；每个模块数据受管而非独立」）：
  1. 单一入口：覆盖全部离线数据模块；每个模块由唯一负责脚本抓取，互不重复、互不越权。
  2. 统一宇宙：所有脚本均基于 universe.load_full_universe() 取全量股票（含自选/自定义股），
     不再只刷种子子集。
  3. 受管写入：每个脚本对各自负责的 JS 数据文件做 union 合并（atomic tmp+replace），
     只更新自己拥有的 symbol / 字段，绝不误删其它模块数据。
       · A 股季报/现金流   → fetch_financials.py / fetch_cash_flow.py（新浪/akshare）
       · 港股季报(自然年)  → fetch_hk_quarterly.py（akshare，遇非自然财年自动跳过保留）
       · 北向 + 港股季报(非自然财年，如阿里) → fetch_westock.py（腾讯自选股 WeStock）
       · 六关+年度财务快照 → gen_live_financials.py（akshare）
       · 研报跟踪/归档     → fetch_research_reports.py / fetch_research_archive.py（NeoData）
       · 新闻量/融资融券/两融余额/ROE → fetch_news_count / fetch_margin / fetch_market_margin / fetch_roe_history（akshare/东财）
       · 分析师预测/事件/关键人物/业务分部 → fetch_analyst_forecast / fetch_events / fetch_key_persons / fetch_business_segments
  4. 子进程剔除系统代理直连数据源（本机 HTTP(S)_PROXY=127.0.0.1:7897 会污染请求）；
     失败不中断，继续下一模块；最后写 js/data_meta.js 时间戳。

股东结构(holders)为实时接口，由前端实时拉取，不纳入离线刷新。
"""

import os
import sys
import subprocess
import json
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
DATA_META_PATH = os.path.join(HERE, "js", "data_meta.js")

# akshare 依赖脚本用系统 Python 3.12（已装 akshare）；纯脚本（urllib/npx/subprocess）用当前解释器。
SYSTEM_PYTHON = r"C:\Users\honor\AppData\Local\Programs\Python\Python312\python.exe"


def child_env():
    """子进程环境：剔除代理变量与 PYTHONPATH，保留其余。

    剔除代理确保 akshare/新浪/腾讯/东财直连；剔除 PYTHONPATH 防止子进程误用
    py-backend/.venv 的 akshare/numpy（曾因 venv 的 numpy 瞬时损坏导致 import 崩溃）。
    """
    e = dict(os.environ)
    for k in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "PYTHONPATH"):
        e.pop(k, None)
    return e


def run(script, *args, timeout=900, python=None):
    py = python or (sys.executable or "python")
    cmd = [py, os.path.join(HERE, script)] + list(args)
    print("\n>>> " + " ".join(cmd))
    try:
        r = subprocess.run(cmd, cwd=HERE, capture_output=True, text=True,
                           timeout=timeout, env=child_env())
        if r.stdout:
            print(r.stdout)
        if r.stderr:
            print("[stderr]\n" + r.stderr[-2000:])
        return r
    except subprocess.TimeoutExpired:
        print("[timeout] %s 超时（>%ds），跳过" % (script, timeout))
        return None
    except Exception as e:
        print("[error] %s 运行失败: %s" % (script, e))
        return None


def write_data_meta(coverage):
    meta = {
        "generatedAt": datetime.now().isoformat(timespec="seconds"),
        "source": "update_all_data.py（全量受管编排：" + " / ".join(coverage) + "）",
    }
    content = ("// ============= 数据刷新时间戳（由 update_all_data.py 自动生成，前端只读） =============\n"
               "// 前端「数据更新于 YYYY-MM-DD」徽标读取 DATA_META.generatedAt.slice(0,10)。\n"
               "const DATA_META = " + json.dumps(meta, ensure_ascii=False, indent=2) + ";\n")
    tmp = DATA_META_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(content)
    os.replace(tmp, DATA_META_PATH)
    print("已写 js/data_meta.js（generatedAt=%s）" % meta["generatedAt"])


def main():
    print("=" * 64)
    print("统一刷新（全量受管）：财报 + 现金流 + 港股 + 北向 + 六关 + 研报 + 新闻 + 两融 + ROE + 预测/事件/人物/分部")
    print("=" * 64)

    coverage = []
    AK = SYSTEM_PYTHON  # akshare / 东财 依赖

    # 1. A 股季报（新浪）+ real_data 分红（union 保留港股）
    run("fetch_financials.py"); coverage.append("fetch_financials")

    # 2. A 股现金流补全（union）
    run("fetch_cash_flow.py", python=AK); coverage.append("fetch_cash_flow")

    # 3. 港股季报（akshare，自然财年；非自然财年自动跳过并保留 WeStock 数据）
    run("fetch_hk_quarterly.py", python=AK); coverage.append("fetch_hk_quarterly")

    # 4. 腾讯自选股 WeStock：北向(全A) + 非自然财年港股单季(如阿里)（union）
    run("fetch_westock.py"); coverage.append("fetch_westock")

    # 5. 六关 + 年度财务实时快照（union）
    run("gen_live_financials.py", python=AK); coverage.append("gen_live_financials")

    # 6. 研报跟踪（NeoData，全量）
    run("fetch_research_reports.py", "--all"); coverage.append("fetch_research_reports")

    # 7. 研报归档（NeoData，全量）
    run("fetch_research_archive.py"); coverage.append("fetch_research_archive")

    # 8. 新闻量（akshare 东财，全量）
    run("fetch_news_count.py", "--all", python=AK); coverage.append("fetch_news_count")

    # 9. 融资融券（akshare，全 A；跳过港股）
    run("fetch_margin.py", "--all", python=AK); coverage.append("fetch_margin")

    # 10. 市场级 A 股两融余额
    run("fetch_market_margin.py", python=AK); coverage.append("fetch_market_margin")

    # 11. 年度 ROE 历史（akshare，全 A；跳过港股）
    run("fetch_roe_history.py", "--all", python=AK); coverage.append("fetch_roe_history")

    # 12. 分析师预测（akshare，全量）
    run("fetch_analyst_forecast.py", python=AK); coverage.append("fetch_analyst_forecast")

    # 13. 事件（akshare，全量）
    run("fetch_events.py", "--all", python=AK); coverage.append("fetch_events")

    # 14. 关键人物（akshare，全量）
    run("fetch_key_persons.py", python=AK); coverage.append("fetch_key_persons")

    # 15. 业务分部（东财，全 A）
    run("fetch_business_segments.py"); coverage.append("fetch_business_segments")

    # 股东结构：实时接口，提示用户
    print("\n提示：股东结构（holders）为实时接口，由前端 /api/fetch_holders 实时拉取，"
          "未纳入本离线刷新；在 localhost 模式下打开个股技术面即可实时回填。")

    # 写时间戳
    write_data_meta(coverage)

    print("\n" + "=" * 64)
    print("统一刷新完成（共 %d 个模块）。请刷新页面（或重启 data_server）以加载最新数据文件。" % len(coverage))
    print("=" * 64)


if __name__ == "__main__":
    main()
