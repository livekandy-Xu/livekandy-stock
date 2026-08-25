#!/usr/bin/env bash
# StockInsight 数据库快照备份（无第三方依赖）
# 用法：bash deploy/backup.sh
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/stockinsight.db"
DESTDIR="$ROOT/backups"
KEEP=14

mkdir -p "$DESTDIR"
TS="$(date +%Y%m%d-%H%M%S)"

if [ ! -f "$SRC" ]; then
  echo "WARN: $SRC not found, skip."
  exit 0
fi

# WAL checkpoint，确保 .db-wal 已并入主库后再复制
if command -v sqlite3 >/dev/null 2>&1; then
  sqlite3 "$SRC" "PRAGMA wal_checkpoint(TRUNCATE);" 2>/dev/null || true
fi

for ext in "" "-wal" "-shm"; do
  if [ -f "$SRC$ext" ]; then
    cp "$SRC$ext" "$DESTDIR/stockinsight-$TS.db$ext"
  fi
done

# 保留最近 KEEP 份（按时间倒序，删除超出部分）
ls -1t "$DESTDIR"/stockinsight-*.db 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -f

echo "OK: backup -> $DESTDIR/stockinsight-$TS.db (keep $KEEP)"
