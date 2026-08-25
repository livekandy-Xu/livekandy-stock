@echo off
rem 归档仓增量更新便捷入口（研报 + 财报）。只抓水位之后的新增，历史只增不减。
rem 用法：
rem   run_archive_update.bat                日常增量（全部股票）
rem   run_archive_update.bat --research-only 只跑研报
rem   run_archive_update.bat --symbol 600519.SH
rem   run_archive_update.bat --no-pdf        只刷新元数据
cd /d %~dp0
py-backend\.venv\Scripts\python.exe update_archive.py %*
