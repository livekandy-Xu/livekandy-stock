#!/bin/bash
# StockInsight 启动脚本 — 同时启动 Express + FastAPI

echo "🚀 Starting StockInsight..."

# 启动 Python FastAPI
echo "Starting FastAPI (port 8000)..."
(cd py-backend && .venv/Scripts/python.exe main.py) &
PY_PID=$!

# 启动 Express + Vite dev
echo "Starting Express + Vite (port 3000/5173)..."
npm run dev &
NODE_PID=$!

echo ""
echo "✓ StockInsight is running:"
echo "  - Frontend: http://localhost:5173"
echo "  - Express API: http://localhost:3000"
echo "  - Python Data API: http://localhost:8000"
echo ""
echo "Press Ctrl+C to stop all services"

# Wait for either process to exit
wait
