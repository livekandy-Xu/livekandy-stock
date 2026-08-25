#!/usr/bin/env bash
# StockInsight 启动脚本（Linux / macOS / LAN MVP）
# 前置：已建 venv 并安装 bcrypt（认证模块）
#   python3 -m venv .venv && source .venv/bin/activate && pip install bcrypt
#
# 用法：
#   ./run.sh                默认 8090 + 开发模式（匿名=kandy，零回归）
#   ./run.sh 8095           指定端口 8095 + 开发模式
#   ./run.sh --deploy       默认 8090 + 部署模式（DEPLOY_PUBLIC=1，强制登录）
#   ./run.sh 8095 --deploy  端口 8095 + 部署模式
#
# 部署模式（DEPLOY_PUBLIC=1）会强制登录、未登录拦截受控页/接口；
# 公网须配合 HTTPS（Cookie 带 Secure，见 deploy/Caddyfile / DEPLOY.md 第4节）。
set -e
cd "$(dirname "$0")/.."

PORT=8090
DEPLOY=0
for arg in "$@"; do
  case "$arg" in
    --deploy) DEPLOY=1 ;;
    [0-9]*)   PORT="$arg" ;;
  esac
done

if [ "$DEPLOY" = "1" ]; then
  DEPLOY_PUBLIC=1 python3 data_server.py "$PORT"
else
  python3 data_server.py "$PORT"
fi
