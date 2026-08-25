#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""StockInsight 归档仓统一增量入口。

一条命令跑完全部增量抓取（研报 + 财报），并输出汇总摘要。
供**手动执行**与**每日定时任务**共用——这是「历史数据持续积累」的调度层。

典型用法
--------
    # 日常增量（只抓水位之后的新增，秒级~分钟级）
    python update_archive.py

    # 首次全量建仓（近 5 年，耗时较长，建议挂后台）
    python update_archive.py --years 5 --full

    # 只跑研报 / 只跑财报
    python update_archive.py --research-only
    python update_archive.py --filings-only

    # 单只股票（排障用）
    python update_archive.py --symbol 600519.SH

    # 快速模式：只更新元数据，不下载 PDF（用于盘中快速刷新列表）
    python update_archive.py --no-pdf

设计说明
--------
- 各抓取脚本自带增量水位与幂等保证，本入口只负责编排与汇总，
  重复执行安全（不会重复下载、不会产生重复行）。
- 单个子任务失败不影响另一个，退出码反映整体状态（0=全成功，1=部分失败）。
- 所有历史只增不减：抓取脚本走 archive_db 的 append-only 语义。
"""

from __future__ import annotations

import argparse
import datetime
import json
import os
import subprocess
import sys
import time

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

HERE = os.path.dirname(os.path.abspath(__file__))
VENV_PY = os.path.join(HERE, "py-backend", ".venv", "Scripts", "python.exe")
PY = VENV_PY if os.path.exists(VENV_PY) else sys.executable

TASKS = [
    ("research", "fetch_research_archive.py", "研报"),
    ("filings", "fetch_filings_archive.py", "财报"),
]


def _log(msg: str) -> None:
    print("[%s] %s" % (datetime.datetime.now().strftime("%H:%M:%S"), msg), flush=True)


def run_task(script: str, label: str, args: argparse.Namespace) -> dict:
    """执行单个抓取脚本，返回结果摘要。"""
    path = os.path.join(HERE, script)
    if not os.path.exists(path):
        _log("跳过 %s：%s 不存在" % (label, script))
        return {"task": label, "ok": False, "skipped": True, "error": "脚本不存在: %s" % script}

    cmd = [PY, path, "--years", str(args.years)]
    if args.symbol:
        cmd += ["--symbol", args.symbol]
    if args.limit:
        cmd += ["--limit", str(args.limit)]
    if args.no_pdf:
        cmd.append("--no-pdf")
    if args.max_per_stock:
        cmd += ["--max-per-stock", str(args.max_per_stock)]

    _log("开始 %s：%s" % (label, " ".join(cmd[1:])))
    t0 = time.time()
    try:
        proc = subprocess.run(cmd, cwd=HERE, capture_output=True, text=True,
                              encoding="utf-8", errors="replace", timeout=args.timeout)
    except subprocess.TimeoutExpired:
        _log("%s 超时（%ds），已终止；已入库数据不受影响" % (label, args.timeout))
        return {"task": label, "ok": False, "error": "timeout", "seconds": args.timeout}

    dur = round(time.time() - t0, 1)
    out = (proc.stdout or "").strip()
    err = (proc.stderr or "").strip()

    # 抓取脚本约定：最后一行输出 JSON 摘要
    summary = None
    for line in reversed(out.splitlines()):
        line = line.strip()
        if line.startswith("{") and line.endswith("}"):
            try:
                summary = json.loads(line)
                break
            except Exception:
                continue

    ok = proc.returncode == 0
    if not ok:
        _log("%s 失败（退出码 %s）：%s" % (label, proc.returncode, (err or out)[-500:]))
    else:
        _log("%s 完成，耗时 %ss %s" % (label, dur,
             json.dumps(summary, ensure_ascii=False) if summary else ""))

    return {"task": label, "ok": ok, "seconds": dur, "summary": summary,
            "stderr_tail": err[-500:] if err else None,
            "stdout_tail": None if summary else out[-500:]}


def main() -> int:
    ap = argparse.ArgumentParser(
        description="归档仓统一增量入口（研报 + 财报，增量积累）")
    ap.add_argument("--years", type=int, default=5, help="首次建仓回溯年数（默认 5）")
    ap.add_argument("--symbol", help="只处理单只股票，如 600519.SH")
    ap.add_argument("--limit", type=int, help="限制处理的股票数量（调试用）")
    ap.add_argument("--max-per-stock", type=int, help="每只股票最多抓取条数")
    ap.add_argument("--no-pdf", action="store_true", help="只更新元数据，不下载 PDF")
    ap.add_argument("--research-only", action="store_true", help="只跑研报")
    ap.add_argument("--filings-only", action="store_true", help="只跑财报")
    ap.add_argument("--full", action="store_true",
                    help="标记为首次全量建仓（仅影响日志措辞，增量逻辑由水位自动判定）")
    ap.add_argument("--timeout", type=int, default=14400,
                    help="单个任务超时秒数（默认 4 小时）")
    args = ap.parse_args()

    started = datetime.datetime.now()
    _log("=== 归档增量更新开始%s ===" % ("（首次全量建仓）" if args.full else ""))

    tasks = TASKS
    if args.research_only:
        tasks = [t for t in TASKS if t[0] == "research"]
    elif args.filings_only:
        tasks = [t for t in TASKS if t[0] == "filings"]

    results = [run_task(script, label, args) for _key, script, label in tasks]

    # 汇总库状态
    db_stats = None
    try:
        sys.path.insert(0, HERE)
        import archive_db as adb
        conn = adb.connect()
        adb.init_db(conn)
        db_stats = adb.stats(conn)
        conn.close()
    except Exception as e:
        _log("读取库统计失败：%s" % e)

    elapsed = round((datetime.datetime.now() - started).total_seconds(), 1)
    failed = [r for r in results if not r.get("ok") and not r.get("skipped")]

    report = {
        "startedAt": started.isoformat(timespec="seconds"),
        "elapsedSeconds": elapsed,
        "tasks": results,
        "archive": db_stats,
        "ok": not failed,
    }
    print(json.dumps(report, ensure_ascii=False, indent=2))

    if db_stats:
        _log("归档仓现状：文档 %s 份（研报 %s / 财报 %s），PDF %s 份 %sMB，"
             "文本 %s 份，覆盖 %s 只，区间 %s ~ %s"
             % (db_stats["documents"], db_stats["research"], db_stats["filings"],
                db_stats["pdf_ok"], db_stats["pdf_mb"], db_stats["text_ok"],
                db_stats["symbols"], db_stats["earliest"], db_stats["latest"]))
    _log("=== 完成，总耗时 %ss，%s ===" % (elapsed, "全部成功" if not failed else "存在失败任务"))
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())
