# StockInsight 部署运行手册（LAN MVP + 生产化预留）

> 范围：T5 部署收尾 + Phase 2 健壮性。当前已达成「内网可跑、FR4 懒加载在真实 server 上可用、敏感文件 404、多用户隔离（FR3）、共享管线（T4）、进程守护与抓取并发闸门（本版）」。
> **公网 HTTPS / 隧道 = Phase 2 待拍板项**，本文给出预留开关与路径，但**域名与隧道方式需你确认后我再做**（见第 10 节，不臆造结论）。

---

## 1. 当前拓扑（已可用）

```
浏览器(同事) ──HTTP──▶ FastAPI(uvicorn, :8090)   ← 由 deploy/supervise.py 看门狗托管（崩溃/卡死自动重启）
                         ├─ /api/*   鉴权 + 业务 + SQLite(WAL)
                         │     └─ /api/fetch 带全局并发闸门（同标的串行 + 全局最多 2 并行，满即 429）
                         └─ 静态资源  FR0 白名单服务（含 FR4 根目录数据 JS）
                                      敏感路径(.env/.git/*.py/*.json/user_data.json)强制 404
```

- `server_fastapi.py` 同时承担 API 与静态托管（T5 已把根目录 `.js` 等前端资源纳入白名单）。
- 会话网关：未登录访问 `prototype.html` 自动 302 到 `login.html`；`/api/*` 未登录返回 401。
- 首屏已轻量化（FR4）：仅加载 ~137KB 壳，其余 72 个脚本后台懒加载。
- **进程守护（本版新增）**：生产启停请用 `deploy/supervise.py`（自带崩溃重启 + 健康巡检 + 级联退出），见第 5 节。

## 2. 快速启动（LAN，推荐走 supervisor）

```bash
# 1) 安装依赖（一次性）
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install fastapi uvicorn bcrypt

# 2) 启动（推荐：看门狗托管，崩溃自动拉起）
python deploy/supervise.py 8090
#   等价：PORT=8090 python deploy/supervise.py
#   或脚本：Windows deploy/run.bat   Linux/macOS bash deploy/run.sh（二者内部即调 supervise.py）

# （不推荐）裸前台进程（无守护，关机/休眠即停服）：
# python server_fastapi.py 8090
```

启动后访问 `http://<本机局域网IP>:8090/prototype.html`，登录 `Kandy / kandy1221`。
让同事访问：本机防火墙放行 8090 入站，同事用你的局域网 IP 打开同上地址。

## 3. 让前端更快 / 上 HTTPS（可选，需 Caddy）

前端 JS 约 7MB，经 Caddy 的 gzip 可压到约 1.2–1.8MB。生产建议 Caddy 在 FastAPI 前：

```bash
# 先起 FastAPI(:8090)，再起 Caddy
caddy run --config deploy/Caddyfile
# 访问 http://<IP>:8080/prototype.html
```

- 静态由 Caddy 直接服务（仓库根），`/api/*` 反代到 8090。
- 敏感路径在 Caddy 层再挡一层（`deploy/Caddyfile...` 中的 `@sensitive` 规则）。
- 公网：把 `:8080` 改为 `:443` + `tls your.domain`（Let's Encrypt 自动签发）；或加 Cloudflare Tunnel / frp 绕开家宽 80/443 封禁与备案。

## 4. DEPLOY_PUBLIC 开关

`server_fastapi.py` 读取环境变量 `DEPLOY_PUBLIC`：

- `DEPLOY_PUBLIC` 未设置 / 非 `1`：会话 Cookie **不带 Secure**（HTTP/LAN 可用）。
- `DEPLOY_PUBLIC=1`：会话 Cookie 带 `Secure`（**必须 HTTPS**，否则登录态无法写入）。

迁公网前再开启，不要在内网 HTTP 下开启（会导致登录态写不进 Cookie）。

## 5. 备份

- 数据库：`stockinsight.db`（SQLite WAL）。在线热备：
  ```bash
  python -c "import sqlite3;c=sqlite3.connect('stockinsight.db');b=sqlite3.connect('stockinsight.db.bak');c.backup(b);b.close();c.close()"
  ```
  或直接拷文件（停服时 `stockinsight.db` + `stockinsight.db-wal` + `stockinsight.db-shm` 一起拷）。
- 保留 N 份 + 恢复演练（没演练过的备份等于没有）。

## 6. 安全红线（任何对外暴露前必读）

- `.env`（含 `LLM_API_KEY` 等）、`user_data.json`、`.git`、`*.py`、`*.db`、`*.json` 已由 FastAPI 静态层强制 404；Caddy 部署时再挡一层。
- 不要把 8090 直接绑公网裸奔：至少经 Caddy（HTTPS + 压缩），或仅内网 + 防火墙白名单。
- `.env` 永不进前端、永不进静态目录、永不提交 git。
- 会话 Cookie 为 HttpOnly + SameSite=Lax；改密/登出会使旧会话立即失效（服务端 `sessions` 表可撤销）。

## 7. 已知未决（Phase 2 剩余 = 仅公网迁移，需你拍板）

- ✅ 共享市场数据管线（T4）：union 宇宙已生效——`GET /api/admin/universe` 查看全量、`POST /api/admin/refresh_market`（限流 1 次/60s）写 `market_cache` 标记、`universe.py` 自动并集所有用户 `user_state` 自选股；离线 fetch 自动覆盖全员、市场数据全员一份不重抓。
- ✅ 进程守护：`deploy/supervise.py` 看门狗已落地（崩溃/卡死自动重启 + 健康巡检 + 级联退出）；Linux 另有 `deploy/stockinsight.service` 供 systemd 托管。
- ✅ 多用户并发 `/api/fetch` 全局队列（本版新增）：同标的串行 + 全局最多 2 并行，超限返回 `429 抓取服务繁忙`，不再无脑打爆 akshare（详见第 5 节）。
- ⏳ **公网 HTTPS / 隧道**：需你确认域名与方式后再做（Cloudflare Tunnel 绕备案 vs 自有域名 + Caddy 反代 + Let's Encrypt）。详见第 10 节，**未拍板前不要裸绑公网**。

## 8. /api/fetch 全局并发闸门（本版新增）

多人同时点「抓取」会并发打 akshare，易触发源限流/超时。为此在 `_do_fetch` 内加了全局闸门：

- **同标的（symbol = `code|market`）串行**：避免重复请求 + `live_financials`/`quarterly` 写竞争。
- **不同标的并行，但全局最多 `MAX_CONCURRENT_FETCH = 2` 个**：保护 akshare 后端不被瞬时打爆（常量在 `server_fastapi.py` 顶部，可按机器/网络调大调小）。
- **闸门满（瞬时并发 > 上限）立即返回 `429`**：
  ```json
  { "ok": false, "error": "抓取服务繁忙，请稍后重试（其他用户正在抓取行情）" }
  ```
  前端收到后提示用户稍后重试，**而非无限排队卡死**。单用户/低频场景完全无感（2 个槽位足够）。
- 仅作用于 `/api/fetch`；管理员 `refresh_market` 走独立限流（1 次/60s），不受影响。

校验记录（本版冒烟）：同标的 3 并发 → 2 个进入抓取（200/500 取决于源可达性）、1 个立即 `429`，符合预期。

## 9. 进程守护（deploy/supervise.py，本版新增）

`deploy/supervise.py` 是跨平台看门狗，负责拉起并看护 `server_fastapi.py` 子进程：

- **崩溃自动重启**：子进程异常退出后按退避（1→2→4→…≤15s）重启；稳定活过 `SI_START_TIMEOUT`(30s) 后退避复位。
- **卡死自动重启**：每 `SI_HEALTH_INTERVAL`(15s) 探活 `/api/health`，连续 `SI_MAX_UNHEALTHY`(3) 次不健康则杀掉子进程让其重启。
- **级联退出**：收到 `SIGTERM`/`SIGINT` 会先终止子进程再退出（不会留孤儿进程）。
- **自动 pop 本机代理**：启动子进程前清除 `HTTP_PROXY/HTTPS_PROXY` 等（数据诚信铁律：akshare 出站不能被本机代理劫持）。

```bash
# 前台运行（Ctrl+C 干净退出，会先停子进程）
python deploy/supervise.py 8090
PORT=8090 python deploy/supervise.py

# 可选环境变量
SI_HEALTH_INTERVAL=15   # 健康巡检间隔秒
SI_MAX_UNHEALTHY=3      # 连续不健康上限才重启
SI_START_TIMEOUT=30     # 视为稳定启动的秒数（之后退避复位）
SI_STOP_GRACE=10        # 停止宽限秒
```

Linux systemd 托管（开机自启）见 `deploy/stockinsight.service`：把 `ExecStart` 指向 venv 的 `python deploy/supervise.py 8090` 即可，无需再写 Restart（看门狗自己兜）。Windows 可用 NSSM 把同一条命令注册成服务。

## 10. 公网 HTTPS / 隧道（⏳ 待你拍板，未拍板前不实施）

当前仅内网 LAN 可用。**迁公网需你确认两件事，我再做，不臆造**：

1. **域名与证书方式**：
   - 方案 A（推荐，免备案/绕家宽封禁）：**Cloudflare Tunnel**——`cloudflared tunnel` 把本机 8090 暴露到 `*.trycloudflare.com` 或你自有域名，自带 HTTPS，无需开放 80/443 入站。
   - 方案 B（自有域名 + 固定公网 IP）：Caddy 反代 8090 + Let's Encrypt 自动签发（`tls your.domain`），需域名已备案、80/443 可入站。
2. **是否开启 `DEPLOY_PUBLIC=1`**：公网必须开（会话 Cookie 才带 `Secure`，否则登录态写不进）；内网 HTTP 下切勿开（见第 4 节）。

拍板后我落地：Caddyfile/Tunnel 配置 + `DEPLOY_PUBLIC` 开关 + 防火墙/白名单 + 一次恢复演练。当前 `deploy/Caddyfile` 已是 `:8080` 反代模板，迁公网时把 `:8080` 改 `:443` + `tls` 即可。

## 11. T4 共享数据管线（多用户并集抓数）

原则：**市场数据全员一份、不重抓**。每个用户只持有自己的自选股（`user_state` 的 `stockinsight_watchlist`），但离线抓数时，宇宙自动并集所有用户的自选股，确保任一人添加的股票都会被覆盖（FCF / 财报 / 研报 / 新闻量等离线数据不漏抓）。

### 11.1 查看当前并集宇宙（admin）
```bash
curl -b cookie.txt http://localhost:8090/api/admin/universe
# -> { "ok": true, "count": N, "universe": [ {symbol,name,market}, ... ] }
```
- 非 admin 调用返回 `403`。

### 11.2 触发刷新标记（admin，限流 1 次/60s）
```bash
curl -b cookie.txt -X POST http://localhost:8090/api/admin/refresh_market
# -> { "ok": true, "requested_at": "...", "count": N, "universe": [...] }
# 连续第二次 60s 内调用返回 429（rate limited）
```
- 该接口**不在线抓数**，仅把当前并集宇宙写入 `market_cache` 表（`refresh:last`、`universe:union`）作为刷新标记；真正的抓数由下方离线脚本完成。

### 11.3 离线抓数（自动并集所有用户自选）
任意 `fetch_*.py` 前，先确认宇宙总数已包含全员自选：
```bash
python universe.py
# 全量宇宙股票数: N   （N 应 >= Kandy 已有只数，且含其他用户新加的股票）
```
`universe.py::load_full_universe()` 现已并集：real_data.js + extra_stocks.js + user_watchlist*.js + **所有用户在 `user_state` 的 `stockinsight_watchlist`**（DB 不可用时降级回退旧 `user_data.json`）。

### 11.4 备份
```bash
bash deploy/backup.sh      # Linux/macOS（WAL checkpoint + 复制 .db/.db-wal/.db-shm，保留最近 14 份）
deploy\backup.bat          # Windows（同上）
```
快照存于仓库 `backups/`，恢复时连同 `-wal`/`-shm` 一并拷回即可。

---

## 12. Docker 容器化部署（已采用，本版新增）

> 部署载体已拍板采用 **Docker**（单一可重复构建镜像 + 命名卷持久化 + Compose 编排 + 可选 Caddy 公网 HTTPS）。
> 公网域名/证书方式仍属 Phase 2 待拍板项（见第 10 节）；容器已预留 `DEPLOY_PUBLIC` + `caddy` profile 开关，待你给域名即开。

### 12.1 产物清单（本仓库新增）

| 文件 | 作用 |
|------|------|
| `Dockerfile` | `python:3.13-slim` 基础镜像，非 root 运行，内置 `/api/health` HEALTHCHECK |
| `docker-compose.yml` | `app` 服务 + `appdata` 命名卷；可选 `caddy` 服务（`profiles: [public]`） |
| `docker-entrypoint.sh` | 入口：修正 `/app/data` 属主后尽量降权到 `appuser` 运行（无 `su` 时回退 root） |
| `requirements.txt` | 运行时依赖（fastapi/uvicorn/bcrypt/akshare/numpy/pandas），与 `py-backend/requirements.txt` 对齐 |
| `.dockerignore` | 排除 `data/`、`_pylibs/`、`.git`、`*.db`、`.env`、`user_data.json` 等重资产/敏感文件 |
| `deploy/Caddyfile.docker` | 公网 HTTPS 反代模板（域名由 `SI_DOMAIN` 注入） |
| `.env.example` | LLM 配置示例（复制为 `.env` 填入真实 key；`.env` 被 `.gitignore` 忽略） |

### 12.2 本地启动（LAN，默认仅 app 服务）

```bash
# 构建并后台启动
docker compose up -d --build
# 查看日志
docker compose logs -f app
# 访问
open http://localhost:8090/prototype.html
```

- 镜像基于 `python:3.13-slim`，首次 `docker compose up --build` 会安装 akshare 依赖树（约数分钟）。
- 默认端口 `8090`；`docker-compose.yml` 中 `PORT` 固定 `8090`（覆盖 `.env` 里可能残留的 `PORT`）。
- LLM 配置从宿主 `.env` 经 `env_file` 注入容器；缺失不报错（走诚实降级，LLM 功能不可用但服务照常起）。

### 12.3 持久化边界（关键）

| 落盘物 | 容器内路径 | 持久化方式 | 重建容器后 |
|--------|-----------|-----------|-----------|
| 账号/会话库 `stockinsight.db` | `/app/data/stockinsight.db`（`STOCKINSIGHT_DB`） | `appdata` 命名卷 | ✅ 保留 |
| 用户数据 `user_data.json` | `/app/data/user_data.json`（`STOCKINSIGHT_USER_DATA`） | `appdata` 命名卷 | ✅ 保留 |
| 运行时自选股镜像 `js/user_watchlist_runtime.js` | `/app/js/...`（默认，未改） | 镜像层（容器内可写，重建即丢） | ⚠️ 由 `user_data.json` 重建（下次保存即恢复） |
| 抓取产物 `js/live_financials.js` / `js/quarterly_financials.js` 等 | `/app/js/...` | 镜像层 | ⚠️ 重建需重新抓取（离线 `fetch_*.py` 或 UI 触发 `/api/fetch`） |

- **用户关键数据（账号、笔记、自选股）全部落在 `appdata` 卷，容器重建不丢**——这是 Docker 化的首要改动点（`server_fastapi.py` 的 `DB_PATH`/`USER_DATA_FILE` 已支持 `STOCKINSIGHT_*` 环境变量 override，默认行为不变）。
- ⚠️ **单文件 bind mount 陷阱**：运行时所有写盘走 `tmp + os.replace` 原子替换，单文件挂载会被 `rename` 打断。因此 DB 与用户数据必须走**目录级命名卷**（`/app/data`），不能单文件挂 `user_data.json`。
- `data/`（约 6000 份年报 PDF）、`_pylibs/` 等重资产**不进镜像**（`.dockerignore` 排除），容器内按需重新抓取或挂卷补充。

### 12.4 备份与恢复

```bash
# 备份命名卷（停服更稳妥）
docker compose stop app
docker run --rm -v stockinsight_appdata:/data -v "$PWD/backups":/bk alpine \
  sh -c "cd /data && tar czf /bk/stockinsight-data-$(date +%F).tar.gz ."
docker compose start app

# 恢复
docker compose stop app
docker run --rm -v stockinsight_appdata:/data -v "$PWD/backups":/bk alpine \
  sh -c "cd /data && tar xzf /bk/stockinsight-data-<日期>.tar.gz"
docker compose start app
```
> 卷名默认 `stockinsight_appdata`（项目名 `stockinsight` + 卷 `appdata`）。用 `docker volume ls` 确认。

### 12.5 升级（重建镜像）

```bash
git pull
docker compose up -d --build   # 新镜像 + 旧 appdata 卷自动复用，用户数据不丢
```
代码/依赖变更后务必 `--build`；数据卷独立于镜像，不受重建影响。

### 12.6 公网 HTTPS（可选，需自备域名）

```bash
# 给域名 + 80/443 可达时启用 caddy 服务（Let's Encrypt 自动签发）
SI_DOMAIN=stock.example.com docker compose --profile public up -d
```
- `caddy` 服务反代全部请求到 `app:8090`（FastAPI 已自行服务静态 + 敏感路径 404），并在边缘做 gzip/zstd 压缩。
- **启用公网须同时设 `DEPLOY_PUBLIC=1`**（在 `docker-compose.yml` 的 `app.environment` 改），否则会话 Cookie 不带 `Secure`、登录态写不进（见第 4 节）。
- 域名经 `SI_DOMAIN` 注入 `deploy/Caddyfile.docker`；未设回退 `localhost`（仅本地，不自签公网证书）。

### 12.7 排错

| 现象 | 排查 |
|------|------|
| 容器反复重启 / 起不来 | `docker compose logs app`；多半是 `su` 缺失自动回退 root 仍失败，或端口冲突（宿主 8090 被占） |
| `/api/health` 一直 unhealthy | 首启 akshare 依赖安装/导入慢，`start_period` 已给 40s；`docker compose exec app python -c "import akshare"` 验证 |
| 登录后 LLM 功能 500 | `.env` 未注入或 key 错；`docker compose exec app printenv | grep LLM_` |
| 用户数据重建后丢失 | 确认 `appdata` 卷在 `docker volume ls`；勿用单文件 bind mount 替换卷 |
| 静态资源 404 | 镜像构建时 `.dockerignore` 误排除了 `js/` 下文件；检查构建日志 COPY 步骤 |

