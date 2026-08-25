# StockInsight 多用户化（本地部署 + 登录 + 数据隔离）架构评估

> 评估方：架构师 高见远（software-architect）｜日期：2026-08-08
> 结论性质：**纯可行性评估，未改动任何代码**。

---

## TL;DR

- 现状比直觉**乐观得多**：仓库里已有 `data_server.py`（stdlib HTTP，12 个 `/api/*` 端点）和一套「拦截 localStorage → 全量同步到服务端」的机制，用户私有数据已收敛到 **2 个接口 + ~100 行 `js/data.js`**，**不需要重构 70 个 JS 文件**（原被判头号风险不成立）。
- 真正的用户私有数据只有 **~22KB**（`user_data.json` 5MB 里 99.6% 是应当全员共享的市场数据）。
- 当前**最紧急的问题不是登录，而是安全裸奔**：`data_server.py` 把整个仓库裸托在 `0.0.0.0`，`.env`（含 API 密钥）、`user_data.json`（个人数据）、`.git` 全历史可被任何访问者直接下载——**在让任何人访问之前必须先用半天堵掉**。
- 推荐技术栈 **FastAPI + SQLite + Caddy**（保留 vanilla 前端）。
- **合计 18–28 人天**（中位约 22）；单人全职约 4–6 周，兼职约 7–12 周；建议分阶段，**先花 11–17 人天做「内网 MVP」（登录 + 数据隔离，约 3 周）**让同事先用起来。
- **需你先拍板 2 个前提**：① 部署范围（内网 / 公网隧道 / 云）；② 市场数据是否全员共享一份。它们会直接改变架构与工作量。

---

## 0. 三个前置判断的修正（基于实际读码，均降低工作量）

| 原判断 | 实际代码 | 影响 |
|---|---|---|
| 「无任何后端」 | 已有 `data_server.py`（1637 行，绑 `0.0.0.0`，12 个 `/api/*` 端点）+ `start_server.bat`（端口 8090） | 不是从零搭后端 |
| 「前端改读 API 是最大风险」 | `js/data.js:239 setupServerSync()` 已猴补丁劫持 `localStorage.setItem`，防抖 POST 全量状态到 `/api/save_user_data`；`js/app.js:118 bootstrap()` 启动先 `pullUserStateFromServer()` 再 `init()`。私有状态已收敛到 **2 接口 + `_isAppKey()` 判定** | 改 2 接口 + ~100 行 `js/data.js`，不动 70 个脚本 / 79210 行 JS，风险从高降为中低 |
| 「用户数据 5.7MB」 | 解析 `user_data.json`（实际 5.00MB，18 键）：`stockinsight_full_data` 2980KB + `stockinsight_custom_stocks` 2112KB + `stockinsight_quotes` 10KB = **99.6% 为共享市场数据**；真正私有仅 ~22KB（自选/买卖价/笔记/标签等） | 「私有/共享拆分」是必做项，否则 N 用户 = N×5MB 且 5 人并发即卡死 |

---

## 1. 实测数据（用于估算与风险）

- 首屏：`prototype.html` 串行加载 **70 个 `<script>`，合计 6.66MB**，无打包/压缩/minify；最大三个 `real_data.js` 1.61MB、`js/research_reports.js` 1.60MB、`js/turnover_5y.js` 0.78MB；`http.server` 不做 gzip。
- 前端 `fetch()` 目标均为相对路径 `/api/*`（11 处），无硬编码 host → 同源部署 **CORS 零工作**。
- 全仓库**零鉴权痕迹**（grep `password|login|session|jwt|bcrypt|authent` 无命中）→ 鉴权从零做。
- 业务逻辑与 HTTP 层**已分离**：`data_server.py` 43–1157 行为纯函数（`fetch_quote`/`fetch_financials`/`fetch_holders`…），1162–1637 行才是 handler → 迁 FastAPI **只重写 ~475 行胶水层**，1100 行逻辑复用。
- 已有 **45 个 `qa_*.cjs` Puppeteer 回归脚本**（含 `qa_server_persist.cjs`、`qa_persistence.cjs`）→ 改造期直接作回归基线，只补登录态。
- `universe.py::load_watchlist_from_user_data()` 直接读单份 `user_data.json` 构建抓取宇宙 → 多用户后必须改为「全体用户自选股并集」，否则新用户添加的股票永不进抓数管线。
- `data_server.py` 运行时**写回 git 跟踪的共享文件**：`persist_live_financials()` 写 `js/live_financials.js`、`persist_quarterly()` 写 `js/quarterly_financials.js` → 多用户下写冲突 + 工作树持续 dirty。

---

## 2. 目标架构

```
浏览器(同事)            Caddy 反向代理                 FastAPI+Uvicorn                 SQLite(WAL)
┌──────────┐       ┌──────────────────┐       ┌──────────────────────┐       ┌─────────────────┐
│login.html│──TLS─▶│ HTTPS+gzip/brotli │───▶   │ AUTH 认证模块         │───▶  │ users            │
│prototype │       │ Cache-Control     │       │ GUARD 会话依赖        │       │ sessions         │
│ .html    │       │ 静态白名单         │       │ PRIV 私有API(按key)  │───▶  │ user_state 🔒私有 │
│localStorage     │                   │       │ MKT 市场API(10个)    │       │ watchlists 🔒私有 │
│ (本地缓存)│       │                   │       │ QUEUE 抓取串行队列   │───▶  │ market_cache 🌐共享│
└──────────┘       └──────────────────┘       └──────────────────────┘       └─────────────────┘
                                                          │                         ▲
                                              静态共享JS(只读6.66MB)          数据生成管线(离线定时)
                                              real_data.js…(gzip≈1.2-1.8MB)   universe.py(全体watchlist并集)
                                                                              fetch_*.py(akshare免费源)
```

**共享 vs 私有边界（核心设计决策，需你确认）：**
- 🌐 **共享（全员同一份）**：行情、K线、分红、财报、研报、融资融券、新闻量、宏观——均为公开客观事实。
- 🔒 **私有（按 user_id 行级隔离）**：自选股列表、买卖目标价与方法、笔记、研报跟踪笔记、个股标签、SOTP 手工分部估值、宏观手工覆盖值、已移除集合、UI 偏好。
- ⚠️ 微妙点：「用户 A 自选了 600036」是私有（B 看不到），但「600036 的 K 线」是共享（A 抓过 B 打开免重抓）——正确且省资源，但需你点头。

---

## 3. 必做改造清单

### 🔴 P0-A 安全止血（任何对外暴露前必须完成，与登录无关但优先级最高）
`data_server.py` 用 `SimpleHTTPRequestHandler` 托管**整个仓库**且绑 `0.0.0.0`，一旦让人访问下列文件即可直接下载：
- `GET /.env` → `CODEBUDDY_API_KEY` 泄漏可被刷
- `GET /user_data.json` → 5.7MB 你的全部自选/买卖价/笔记（登录还没做数据已裸）
- `GET /data_server.py`、`.git/config`、`.git/HEAD`、`*.py` → 源码/全历史暴露
- `_handle_save_user_data` 直接 `json.loads(全量)` 无大小上限 → 一个 POST 打爆内存
必做：静态文件改**白名单**（只放行 `prototype.html`/`login.html`/`js/**`/`*.css`/明确列出的数据 JS/`assets/**`），404 掉 `.env`/`.git`/`*.py`/`*.json`/`*.bak`/`*.md`；加请求体上限。

### 🔴 P0-B 登录/账号体系（从零）
- 表：`users(id,username,email,password_hash,role,status,created_at,last_login_at)`、`sessions(token,user_id,created_at,expires_at,user_agent,ip)`
- 密码：`bcrypt`/`argon2`（passlib），绝不自写哈希
- 会话：服务端 `sessions` 表 + `HttpOnly`+`SameSite=Lax`+`Secure` 签名 Cookie（**选 Session Cookie 而非 JWT**：内部工具要「立即踢下线/改密失效」能力，JWT 不可撤销反成缺点；Cookie 免前端存 token 的 XSS 风险）
- **注册策略强烈建议管理员开号或邀请码，不开放公开注册**（上公网时开放注册=陌生人消耗你的 akshare 配额与 LLM 密钥）
- 登录限流（同 IP/同账号失败 N 次锁定）
- 独立 `login.html`（轻量，不加载 6.66MB）；未登录访问 `prototype.html` 302 到登录页
- 后端全局守卫：除 `/api/health`、`/api/auth/*` 外所有 `/api/*` 强制有效会话，返回 401

### 🔴 P0-C 用户数据隔离（核心）
- 拆分私有/共享（见 §2 表）：5MB 市场数据剥离为服务端共享缓存表，仅 ~22KB 进 `user_state`
- 表：`user_state(user_id,key,value,updated_at, PK(user_id,key))`——按 key 存、增量 upsert
- 改 2 接口：`POST /api/user_state`（user_id 只从会话取，收增量键值对）、`GET /api/user_state`（只返当前会话用户行）；保留旧路径别名减前端改动
- 前端改 `js/data.js`(~100 行)：`collectAllState()` 只收私有键 + 做**增量 diff**（记录上次快照只推变化键）
- ⚠️ **删除墓碑坑**：现 `applyAllState()` 是并集语义不含删除，改增量后删笔记/自选服务端不知 → 下次拉取复活。必须引入 **tombstone 或全键集对账**
- ⚠️ **同机换人数据残留 = 真实泄漏路径**：localStorage 按 origin 存，共用一台机时 B 登录 pull 完成前会看到 A 残留；且 `js/app.js:130` bootstrap 有 1.5s 超时兜底会先 `boot(false)` 渲染 → 服务器稍慢必闪现上一个人的自选股。必做：登录/登出强制清空所有 app 前缀 localStorage 键；bootstrap 改「先确认登录态→再 pull→再 init」，删超时兜底渲染分支
- 越权铁律：`user_id` 一律从会话推导，**任何接口不接收前端传入 user_id**

### 🟠 P1-D 共享市场数据与抓取管线
- 解除运行时写 git 跟踪文件：`persist_live_financials`/`persist_quarterly` 多用户下并发写冲突（读-改-写无锁丢更新）+ 工作树 dirty → 改写 SQLite 共享表或加进程级写锁+单写者队列
- `universe.py` 改「全体用户 watchlist 并集」，否则新同事添加股票永进不了抓数管线（当前宇宙约 65 只）
- 抓取限流与队列：`/api/fetch` 同步阻塞 3–5s 的 akshare 调用，`ThreadingHTTPServer` 是 thread-per-connection，几人同时刷新即打满线程 + 触发源限流 → 全局并发上限 + 每用户速率限制 + 串行队列 + 缓存 TTL
- 数据迁移脚本：`user_data.json` → DB（私有归首 owner 账号，共享上提 market_cache），可重复执行、可回滚
- 新用户种子：`js/user_watchlist.js`（49 只，git 跟踪）作初始自选种子（待确认）
- 数据铁律合规：任何降级路径显「—/源不可用」，绝不用别人缓存冒充当前用户数据

### 🟠 P1-E 部署、网络与运维
- 反向代理 **Caddy**：`/api/*` 反代 uvicorn；静态走 Caddy（**自动 gzip/brotli：6.66MB→约 1.2–1.8MB**，首屏关键）+ `Cache-Control` 强缓存大数据 JS
- HTTPS：内网用 Caddy internal CA（分发根证书）；公网用真实域名+Let's Encrypt（Caddy 自动签发，3 行配置）。**无 HTTPS 不能设 `Secure` Cookie，密码明文过网**
- 网络可达性（「让其他人访问」实际卡点）：仅内网=LAN IP:8090+防火墙放行，近零成本；要公网=家宽常无公网 IPv4/封 80·443/备案 → **推荐 Cloudflare Tunnel 或 frp** 绕开端口转发与备案，自带 HTTPS
- 进程守护：Windows 下 NSSM 注册服务或计划任务自启；更稳 WSL2+Docker Compose
- 备份：SQLite 定时 `.backup` 在线热备 + 保留 N 份 + **恢复演练**（没演练过的备份等于没有）
- 日志与监控：结构化访问/错误日志、`/api/health`

### 🟡 P2-F 测试与验收
- 复用 45 个 `qa_*.cjs` 作功能回归基线，统一补登录态注入
- 新增**多租户隔离测试**（必做）：A/B 双账号交叉读写断言——A 写笔记 B 读不到、A 自选不出现在 B、篡改请求 user_id 无效
- 安全自测：未登录访问全部 `/api/*` 应 401；`/.env`/`/user_data.json`/`/.git/config` 应 404；超大 body 被拒
- 首屏性能验收（gzip 后传输量、可交互时间）

### 🟡 P2-G 其他易漏项
- 环境配置外置（端口、DB 路径、cookie 密钥、`CODEBUDDY_API_KEY` 从 `.env` 读且不进静态目录）
- `/api/llm` 用**共享** `CODEBUDDY_API_KEY` → 多用户下需配额/开关，否则一人跑满全员停摆（成本问题）
- 时区统一（ISO 8601 UTC 存储，展示端本地化）
- 并发写同一用户（同人开两标签页）last-write-wins 语义确认
- 用户改密后强制所有会话失效
- 管理员能力：开号、重置密码、停用、查看用户列表

---

## 4. 技术栈选型

### ✅ 方案 A（推荐）：FastAPI + SQLite + Caddy
| 组件 | 选型 | 理由 |
|---|---|---|
| Web 框架 | FastAPI + Uvicorn | 1100 行纯函数复用，仅重写 ~475 行胶水；依赖注入做会话守卫、Pydantic 校验、自动文档 |
| 数据库 | SQLite（WAL） | ≤20 用户、私有 22KB/人 → 单文件零运维，备份即拷文件。上 Postgres 过度设计 |
| 密码 | passlib[bcrypt] | 行业标准 |
| 会话 | 签名 Cookie + sessions 表 | 可撤销、无 XSS 取 token 风险 |
| 反代/TLS | Caddy | 自动 HTTPS + 自动 gzip/brotli，配置比 nginx+certbot 少一个数量级 |
| 前端 | 保持 vanilla，不引入构建 | 79210 行 JS 现状良好，引入打包器是额外风险与成本 |

### ⚖️ 方案 B（备选）：Supabase 承担 Auth + DB
- 优点：认证完全不用写（邮箱密码/魔法链接/找回密码全带）；**RLS 在数据库层做多租户隔离**，比应用层更可靠
- 缺点：云版=数据离本地（与「本地服务器」冲突、合规待评估）；自托管≈8 个 Docker 容器运维负担超体量；前端要引 `supabase-js` 反而增改动；仍需要方案 A 的 P0-A/P0-C/P1-D/P1-E 全部工作
- 净工作量 B 比 A 省 2–3 人天（省认证）但多花 2–4 人天（集成+运维），基本持平甚至更贵。仅当「上公网 + 不愿自担密码安全 + 接受数据上云」三条同时成立才选 B

### ⏱️ 方案 C（临时止血，非替代）：Caddy basic-auth 单口令
半天让同事访问，但**只解决「能不能访问」，完全不解决「数据隔离」**——所有人共用一份数据。仅可作 P0 过渡，且必须先做 P0-A。不能当交付方案。

---

## 5. 有序任务分解（按熟悉本仓库的 1 名全栈工程师计，含自测）

| # | 任务 | 关键交付物 | 依赖 | 人天 |
|---|---|---|---|---|
| **T0** | 安全止血 | 静态白名单；`.env`/`.git`/`*.py`/`*.json` 404；请求体上限；关目录列表 | — | 0.5–1 |
| **T1** | 后端骨架迁移 | `data_server.py`→FastAPI（12 端点，业务函数复用，重写 ~475 行胶水）；SQLite+WAL+连接管理；配置外置；保持 `/api/*` 路径不变；跑通 45 个 qa 作基线 | T0 | 3–5 |
| **T2** | 账号体系 | `users`/`sessions` 表；bcrypt；注册(邀请)/登录/登出/改密；签名 Cookie；登录限流；`login.html`；全局守卫；管理员开号 | T1 | 3–5 |
| **T3** | 数据隔离 ⭐ | 私有/共享落地；`user_state` 表+增量 upsert；改 2 接口；`js/data.js` 增量 diff + 删除墓碑；登登出清 localStorage；bootstrap 改「鉴权→拉取→渲染」；A/B 隔离测试 | T2 | 4–6 |
| **T4** | 共享数据+管线 | `market_cache` 表；去运行时写 git 跟踪文件；`universe.py` 改并集；`/api/fetch` 限流+队列+TTL；`user_data.json`→DB 迁移；新账号种子 | T1（可与 T2 并行） | 3–4 |
| **T5** | 部署运维 | Caddy+HTTPS+缓存；网络暴露落地；Windows 服务化；SQLite 热备+恢复演练；日志；部署文档 | T1（可提前准备，验收依赖 T3） | 2–4 |
| **T6** | 测试验收 | 45 个 qa 补登录态；多租户隔离套件；安全自测；首屏性能验收；多人试用回归 | T3,T4,T5 | 2–3 |
| | **合计** | | | **17.5–28** |

**关键路径 = T0 → T1 → T2 → T3 → T6 ≈ 12.5–20 人天。** T4、T5 旁支可并行吸收。

---

## 6. 工作量总估算

| 口径 | 结论 |
|---|---|
| 总人天 | **18 – 28 人天**（中位约 22） |
| 单人全职（5 人日/周） | 约 4 – 6 周 |
| 单人兼职（2–3 人日/周） | 约 7 – 12 周 |
| 2 人并行（T2 / T4+T5 分工） | 约 3 – 4 周（受 T3 限制，再多人收益递减） |

**分阶段交付（强烈推荐，不要一次性做完再上线）：**
| 阶段 | 内容 | 人天 | 交付后能力 |
|---|---|---|---|
| Phase 0：立刻做 | T0 安全止血 | 0.5–1 | 消除密钥/个人数据裸奔（任何人访问前必做） |
| Phase 1：内网 MVP | T0+T1+T2+T3 + T5 精简（仅 LAN） | 11–17 | ✅ 同事内网登录、数据互相隔离（三条核心诉求全满足） |
| Phase 2：生产化 | T4 + T5 完整（HTTPS/公网/备份） | 5–8 | 抓数管线覆盖全员自选、可公网、有备份 |
| Phase 3：加固 | T6 完整 + P2-G 杂项 | 2–3 | 回归测试体系、管理员能力、配额控制 |

→ **建议按 Phase 1 先上线**（11–17 人天 ≈ 全职 2.5–3.5 周），拿真实反馈后再投 Phase 2/3。最快约 3 周让同事用上，而非等 6 周。

**为什么比「从零做多用户 Web」低很多：** ①已有后端骨架+12 端点且逻辑/HTTP 分离→迁移是机械劳动；②已有统一状态同步层，私有数据收敛到 2 接口→省掉最贵的「70 文件改 API」；③fetch 全相对路径→CORS 零工作；④私有数据仅 22KB/18 键→schema 极简；⑤已有 45 个回归脚本→验收有基线。

**明确不在范围（避免蔓延）：** 前端打包/模块化（gzip 已解 80% 体感，改造 5–10 人天且高风险）；移动端适配、实时推送、协作共享笔记、多语言；从 SQLite 迁 Postgres（≤20 人不需要）。

---

## 7. 主要风险

| # | 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|---|
| **R1** | 敏感文件当前即可公开下载（`.env`/个人数据/`.git` 全历史） | **已发生（只要开放访问）** | 🔴极高 | T0 白名单；此前不让任何人访问；事后轮换密钥 |
| **R2** | 增量同步丢删除（`applyAllState()` 并集语义，删笔记/自选会复活） | 高 | 🟠中高 | T3 删除墓碑/全键集对账；删除路径专测 |
| **R3** | 同机换人/bootstrap 超时兜底导致跨用户数据闪现 | 中高 | 🔴高 | 登登出清 app 键；bootstrap 改「鉴权→拉取→渲染」删超时兜底 |
| **R4** | 越权读写（接口信任前端 user_id） | 中 | 🔴高 | user_id 只从会话取；A/B 交叉+篡改测试纳入验收 |
| **R5** | 不做私有/共享拆分致写放大（5MB×N×400ms 防抖） | 高（若跳过 T3） | 🟠中高 | T3 拆分必做；按 key 增量 upsert |
| **R6** | 前端全局变量耦合重构 | **低**（实测已有同步层） | 🟡中 | 只改 `js/data.js` ~100 行；45 个 qa 作网 |
| **R7** | akshare 免费源不稳定/限流，多用户放大调用 | 中高 | 🟠中 | 共享缓存+TTL（同股全员只抓一次）；串行队列+并发上限；失败显「—/源不可用」守铁律 |
| **R8** | 运行时写 git 跟踪文件并发丢更新、工作树 dirty | 中 | 🟡中 | T4 改写 DB 或加单写者锁；文件移出 git 跟踪 |
| **R9** | 本地部署网络可达性（家宽无公网 IP/封端口/备案） | 中高（若公网） | 🟠中 | 优先内网；需公网用 Cloudflare Tunnel/frp；提前确认否则 T5 可能推翻 |
| **R10** | 首屏 6.66MB/70 阻塞 script（公网 10–30s） | 高（公网） | 🟡中 | Caddy gzip→1.2–1.8MB+强缓存；根治需打包本次不做 |
| **R11** | `/api/llm` 共享密钥被多人消耗 | 中 | 🟡中 | 每用户配额或默认关；密钥不下发前端 |
| **R12** | 单点故障（跑个人 Windows 机，关机/休眠即全员不可用） | 高 | 🟡中 | 服务化自启+禁休眠；长期考虑迁小型云主机 |
| **R13** | 无密码找回通道（无邮件）→ 只能管理员重置 | 中 | 🟢低 | 写入使用说明；管理员重置纳入 T2 |
| **R14** | 估算偏差（Windows 编码/路径/akshare 子进程差异） | 中 | 🟢低 | 已给 ±30% 区间；现有代码已大量 `encoding='utf-8'` |

**风险判断最大修正：** 原头号风险「前端重构」→ 实测降级 R6（低）；真正头号是 **R1（当下即刻安全裸奔）** 与 **R2/R3/R4（隔离正确性）**。

---

## 8. 待你拍板的开放问题

### 🔴 必须先回答（否则无法开工，且可能推翻方案）
1. **部署范围**：①仅内网 LAN；②Cloudflare Tunnel 等隧道公网；③迁云服务器 → 直接决定 T5 工作量(2天 vs 4天)、HTTPS、域名/备案，影响 R9/R12
2. **共享 vs 私有边界确认**：方案为「市场数据全员共享一份，用户自选/笔记/买卖价私有」（B 看不到 A 自选，但 A 抓过 600036 的 K 线 B 免重抓）。**是否接受？** 若要「我抓的数据仅我能看」，存储×N、akshare×N，T3/T4 重做，追加 3–5 人天
3. **用户规模**：3–5 / 10–20 / 更多？→ 决定 SQLite 是否够用、是否需任务队列
4. **注册模式**：管理员开号 / 邀请码 / 开放注册？→ 强烈建议前两者

### 🟠 影响设计细节
5. 笔记/研报跟踪是否「可选共享给团队」？纯私有设计，若要团队可见加 visibility 字段+共享视图，追加 2–3 人天
6. 新账号初始自选股：用 `js/user_watchlist.js` 49 只作种子，还是空列表起步？
7. 是否保留静态 JS 数据文件形态（6.66MB）？建议保留（缓存友好、改动最小）；改 API 按需加载追加 5–8 人天
8. 是否需要管理员角色（开号/重置/停用/查看）？建议要，已含 T2 内
9. 现有 5MB `user_data.json` 归属：全部迁给首个 owner 账号？确认后写迁移脚本
10. `/api/llm`（AI 顾问）多用户下是否开放？开放要不要每人配额上限？

### 🟡 运维决策
11. 备份策略：放哪（本机另盘/NAS/云）、保留多久、是否加密？
12. 服务器机器：一直这台 Windows？能否不休眠、开机自启？
13. 密码找回：无邮件只能管理员重置——接受吗？还是接邮件服务（追加 1 人天）？

---

### 一句话总结
现状比预估好得多：仓库已有 `data_server.py`（12 API）和「localStorage 拦截→服务端同步」机制，私有数据收敛到 2 接口且实际仅 ~22KB，**不需重构 70 个 JS**。真正头号问题是现在 `.env`（API 密钥）、`user_data.json`（个人数据）、`.git`（全历史）可被任何访问者直接下载，**须用半天堵掉后再让人访问**。整体推荐 FastAPI+SQLite+Caddy，**合计 18–28 人天**；建议先花 11–17 人天做「内网 MVP」（登录+隔离，约 3 周）让同事先用，再补公网/备份。**最需你先拍板：部署范围（内网/公网）与「市场数据是否全员共享一份」**。
