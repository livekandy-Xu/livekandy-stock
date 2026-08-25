@echo off
REM StockInsight 启动脚本（Windows / LAN MVP）
REM 前置：已建 venv 并安装 bcrypt（认证模块）
REM   python -m venv .venv && .venv\Scripts\activate && pip install bcrypt
REM
REM 用法：
REM   run.bat                默认 8090 + 开发模式（匿名=kandy，零回归）
REM   run.bat 8095           指定端口 8095 + 开发模式
REM   run.bat --deploy       默认 8090 + 部署模式（DEPLOY_PUBLIC=1，强制登录）
REM   run.bat 8095 --deploy  端口 8095 + 部署模式
REM
REM 部署模式（DEPLOY_PUBLIC=1）会强制登录、未登录拦截受控页/接口；
REM 公网须配合 HTTPS（Cookie 带 Secure，见 deploy/Caddyfile / DEPLOY.md 第4节）。
cd /d %~dp0..

set PORT=8090
set DEPLOY=0
if "%1"=="--deploy" set DEPLOY=1
if "%2"=="--deploy" set DEPLOY=1
if not "%1"=="" if not "%1"=="--deploy" set PORT=%1
if not "%2"=="" if not "%2"=="--deploy" set PORT=%2

if "%DEPLOY%"=="1" (
  set DEPLOY_PUBLIC=1
  python data_server.py %PORT%
) else (
  python data_server.py %PORT%
)
