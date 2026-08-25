#!/usr/bin/env bash
# 归档仓增量更新便捷入口（研报 + 财报）。
# 只抓「水位之后」的新增，历史只增不减；重复执行安全。
# 用法：
#   ./run_archive_update.sh                 # 日常增量（全部股票）
#   ./run_archive_update.sh --research-only # 只跑研报
#   ./run_archive_update.sh --symbol 600519.SH
#   ./run_archive_update.sh --no-pdf        # 只刷新元数据
set -e
cd "$(dirname "$0")"
PY="./py-backend/.venv/Scripts/python.exe"
exec "$PY" update_archive.py "$@"
