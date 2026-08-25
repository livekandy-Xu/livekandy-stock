#!/bin/sh
# StockInsight 容器入口：确保持久化目录可写后，尽量以非 root 用户运行。
set -e

# 持久化数据目录（named volume 挂载点）。首次以 root 启动时修正属主，
# 保证后续以 appuser 运行的进程可写（os.replace 原子替换需要目录可写）。
if [ -d /app/data ]; then
  chown -R appuser:appuser /app/data 2>/dev/null || true
fi

PORT="${PORT:-8090}"

# 默认启动服务；若传入了自定义命令（如调试用 sh），则改用该命令。
if [ "$#" -eq 0 ]; then
  set -- python data_server.py "$PORT"
fi

# 优先降权到非 root；若镜像/环境无 su，则退回 root 运行（本地单主机部署可接受）。
if command -v su >/dev/null 2>&1; then
  exec su appuser -s /bin/sh -c "cd /app && exec $*"
else
  exec "$@"
fi
