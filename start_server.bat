@echo off
chcp 65001 >nul 2>&1
setlocal
cd /d D:\WorkBuddy\StockInsight

set PORT=8090
set VENV_PY=C:\Users\honor\.workbuddy\binaries\python\envs\default\Scripts\python.exe
set FALLBACK_PY=C:\Users\honor\.workbuddy\binaries\python\versions\3.13.12\python.exe

REM 优先用 venv python（带 akshare，数据抓取 API 可用）；否则退回 managed python（仅静态页）
if exist "%VENV_PY%" ( set "PY=%VENV_PY%" ) else ( set "PY=%FALLBACK_PY%" )

REM 端口占用检测：已监听则直接开浏览器，不再重复拉起
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $c = New-Object System.Net.Sockets.TcpClient; $c.Connect('127.0.0.1', %PORT%); $c.Close(); exit 0 } catch { exit 1 }"
if %errorlevel%==0 (
    echo [StockInsight] 端口 %PORT% 已在监听，服务可能已运行。
    echo [StockInsight] 直接打开 http://localhost:%PORT%/prototype.html
    start "" http://localhost:%PORT%/prototype.html
    goto :eof
)

if not exist "%PY%" (
    echo [StockInsight] 错误：未找到 python 解释器（venv 与 managed 均缺失）。
    pause
    goto :eof
)

echo [StockInsight] 启动后端服务（python=%PY%）...
echo [StockInsight] 即将打开 http://localhost:%PORT%/prototype.html
start "StockInsight Server" "%PY%" data_server.py %PORT%

REM 稍等确保服务就绪后再开浏览器
timeout /t 2 >nul
start "" http://localhost:%PORT%/prototype.html

echo.
echo [StockInsight] 服务已在后台启动，关闭弹出的 python 窗口即可停止。
echo [StockInsight] 按任意键退出本启动器（不影响服务运行）...
pause >nul
