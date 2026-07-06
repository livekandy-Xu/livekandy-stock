@echo off
echo ========================================
echo   StockInsight - Starting Services
echo ========================================

echo Starting Python FastAPI (port 8000)...
start "StockInsight-FastAPI" cmd /c "cd /d %~dp0py-backend && .venv\Scripts\python.exe main.py"

timeout /t 3 /nobreak >nul

echo Starting Express + Vite dev (port 3000/5173)...
start "StockInsight-Express" cmd /c "cd /d %~dp0 && npm run dev"

echo.
echo ========================================
echo   StockInsight is running!
echo   - Frontend: http://localhost:5173
echo   - Express API: http://localhost:3000
echo   - Python Data API: http://localhost:8000
echo ========================================
echo.
echo Close the console windows to stop services.
