@echo off
REM StockInsight 数据库快照备份（无第三方依赖）
setlocal
set "ROOT=%~dp0.."
set "SRC=%ROOT%\stockinsight.db"
set "DESTDIR=%ROOT%\backups"
set KEEP=14

if not exist "%SRC%" (
  echo WARN: %SRC% not found, skip.
  goto :eof
)

if not exist "%DESTDIR%" mkdir "%DESTDIR%"

REM 时间戳 YYYYMMDD-HHMMSS（补空格为 0，避免空位）
set "TS=%DATE:~0,4%%DATE:~5,2%%DATE:~8,2%-%TIME:~0,2%%TIME:~3,2%%TIME:~6,2%"
set "TS=%TS: =0%"

if exist "%SRC%" copy /Y "%SRC%" "%DESTDIR%\stockinsight-%TS%.db" >nul
if exist "%SRC%-wal" copy /Y "%SRC%-wal" "%DESTDIR%\stockinsight-%TS%.db-wal" >nul
if exist "%SRC%-shm" copy /Y "%SRC%-shm" "%DESTDIR%\stockinsight-%TS%.db-shm" >nul

REM 保留最近 KEEP 份（按文件名倒序，跳过前 KEEP，删其余）
for /f "skip=%KEEP% delims=" %%f in ('dir /b /o-d "%DESTDIR%\stockinsight-*.db" 2^>nul') do del /q "%DESTDIR%\%%f"

echo OK: backup -^> %DESTDIR%\stockinsight-%TS%.db (keep %KEEP%)
endlocal
