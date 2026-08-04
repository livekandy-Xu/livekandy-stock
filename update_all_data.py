#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""统一数据刷新入口（update_all_data.py）

依次 subprocess 跑：
  1. fetch_financials.py          → 年度财报 + 单季利润表（js/quarterly_financials.js）
  2. fetch_research_reports.py --all → 研报跟踪（js/research_reports.js）
  3. fetch_news_count.py --all    → 新闻量（js/news_count.js）
  4. fetch_margin.py --all        → 融资融券（js/margin_data.js，A 股；跳过港股）
  5. fetch_roe_history.py --all   → 年度 ROE 历史（js/roe_history.js，A 股；跳过港股）
股东结构（holders）为实时接口，由前端 /api/fetch_holders 实时拉取，不纳入离线刷新（仅提示）。
最后写 js/data_meta.js（DATA_META.generatedAt）供前端「数据更新于」徽标读取。
"""

import os, sys, subprocess, json
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
DATA_META_PATH = os.path.join(HERE, "js", "data_meta.js")

# 系统 Python 3.12（已安装 akshare）。akshare 依赖脚本（fetch_margin / fetch_news_count）
# 必须用它运行；其余脚本（无 akshare 依赖）用启动本进程的 python 即可（决策 A）。
SYSTEM_PYTHON = r"C:\Users\honor\AppData\Local\Programs\Python\Python312\python.exe"


def run(script, *args, timeout=600, python=None):
    py = python or (sys.executable or "python")
    cmd = [py, os.path.join(HERE, script)] + list(args)
    print("\n>>> " + " ".join(cmd))
    try:
        r = subprocess.run(cmd, cwd=HERE, capture_output=True, text=True, timeout=timeout)
        if r.stdout:
            print(r.stdout)
        if r.stderr:
            print("[stderr]\n" + r.stderr)
        return r
    except subprocess.TimeoutExpired:
        print("[timeout] %s 超时（>%ds）" % (script, timeout))
        return None
    except Exception as e:
        print("[error] %s 运行失败: %s" % (script, e))
        return None


def write_data_meta():
    meta = {
        "generatedAt": datetime.now().isoformat(timespec="seconds"),
        "source": "update_all_data.py（fetch_financials / fetch_research_reports / fetch_news_count / fetch_margin）",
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
    print("统一刷新：财报 + 研报 + 新闻量")
    print("=" * 64)

    # 1. 财报（年度 + 单季）— 无 akshare 依赖，用当前 python
    run("fetch_financials.py")

    # 2. 研报跟踪（全量）— 依赖 NeoData 技能，用当前 python
    run("fetch_research_reports.py", "--all")

    # 3. 新闻量（全量）— akshare 依赖，用系统 Python 3.12
    run("fetch_news_count.py", "--all", python=SYSTEM_PYTHON)

    # 4. 融资融券（全量，A 股；跳过港股）— akshare 依赖，用系统 Python 3.12
    run("fetch_margin.py", "--all", python=SYSTEM_PYTHON)

    # 4.5. 市场级 A股融资融券余额（全A两融余额 / 流通市值）— akshare 依赖，用系统 Python 3.12
    run("fetch_market_margin.py", python=SYSTEM_PYTHON)

    # 5. 年度 ROE 历史（全量，A 股；跳过港股）— akshare 依赖，用系统 Python 3.12
    #    供「5 年 PE 走势」图叠加真实 ROE 曲线（js/roe_history.js）
    run("fetch_roe_history.py", "--all", python=SYSTEM_PYTHON)

    # 股东结构：实时接口，提示用户
    print("\n提示：股东结构（holders）为实时接口，由前端 /api/fetch_holders 实时拉取，"
          "未纳入本离线刷新；在 localhost 模式下打开个股技术面即可实时回填。")

    # 写时间戳
    write_data_meta()

    print("\n" + "=" * 64)
    print("统一刷新完成。请刷新页面（或重启 data_server）以加载最新数据文件。")
    print("=" * 64)


if __name__ == "__main__":
    main()
