# PRD · StockInsight 多用户地基（内网 MVP + 轻量化 + 问这个卡）

> 文档类型：产品需求文档（PRD）｜作者：产品 许清楚 + 主理人 寇豆码｜日期：2026-08-12（v2 已拍板）
> 关联评估：`deliverables/software-company/stockinsight-deploy-assessment-2026-08-08.md`（架构师 高见远）
> 状态：**已拍板，开工**（§9 六项决策已定，见 §9）
> 目标用户：内部同事（≤5 人首批），先内网部署，跑通后迁公网

---

## 1. 背景与目标

### 1.1 为什么现在做
- **安全裸奔是既成事实**：`data_server.py:3031` 把整个仓库裸托在 `0.0.0.0`；`SimpleHTTPRequestHandler` 默认可下载 `.env`（含 API 密钥）、`user_data.json`（个人自选/买卖价/笔记）、`.git` 全历史、所有 `*.py`。**只要开放访问，任何人都能拿走全部密钥与个人数据**（评估 R1，已发生级）。
- **要让别人用，必须先有多用户隔离**：当前 `user_data.json` 是单份，首 owner 数据全员可见；新增「AI 助手 / 问这个卡」等能力需要按用户隔离的私有数据底座。
- **现状比直觉乐观**：仓库已有 `data_server.py`（12 个 `/api/*`，业务逻辑与 HTTP 层已分离）+ `js/data.js` 的 localStorage 拦截同步层（`setupServerSync()` @ `js/data.js:340`、`pullUserStateFromServer()` @ `:313`、`pushUserStateToServer()`/`collectAllState()` @ `:284`）。私有数据已收敛到 2 接口 + 约 100 行前端，不需重构 70 个 JS 文件。
- **页面过重已影响体验**：`prototype.html` 首屏加载约 6.66MB 本地数据，冷启动慢。本 PRD 将轻量化（拆分/按需加载）列为并行轨道（FR4），不止登录页。

### 1.2 目标（本 PRD 交付后获得的能力）
1. **安全止血**：对外暴露前，敏感文件一律不可达（404），请求体有上限。
2. **账号体系**：管理员开号，同事登录，数据按用户隔离。
3. **数据隔离**：A 的自选/笔记/买卖价/标签，B 看不到；A 改不了 B 的数据。
4. **归属清晰**：现有全部股票数据归属 `Kandy` 账号（ID `Kandy` / 密码 `kandy1221`），该账号进来即看到现在所有股票情况；新账号空自选，引导自查。
5. **页面轻量化**：所有页面（不止登录页）按需加载，单页不过大。
6. **为「问这个卡」AI 助手铺路并同步推进**：地基落地过程中即并行开发该端点（FR5），免费 LLM 额度优先、DeepSeek key 兜底。

### 1.3 非目标（明确不做，避免蔓延）
- 公网暴露 / Cloudflare Tunnel / 域名备案 —— **改为 Phase 2（LAN 跑通后迁公网，已排期，非本 PRD 范围但设计需预留 HTTPS/Secure Cookie 开关）**。
- 运行时写 git 跟踪文件改造、`universe.py` 改并集（Phase 2 / T4）。
- 前端**打包器/构建**引入（约束：保持 no-build，用原生动态加载）。
- 移动端、协作共享笔记、多语言、笔记/研报「团队可见」共享（纯私有设计，如需另立 PRD）。
- SQLite → Postgres 迁移（≤5 人不需要）。

---

## 2. 共享 vs 私有边界（已拍板：共享一份）

| 类别 | 内容 | 隔离级别 |
|---|---|---|
| 🌐 共享（全员一份） | 行情、K线、分红、财报、研报、融资融券、新闻量、宏观——公开客观事实 | `market_cache` 表，全员读同一份 |
| 🔒 私有（按 user_id 行级隔离） | 自选股、买卖目标价与方法、笔记、研报跟踪笔记、**个股标签**、SOTP 手工分部估值、宏观手工覆盖值、已移除集合、UI 偏好 | `user_state(user_id,key,value)` |

✅ **决策**：接受「共享一份」（省资源、正确）。「我抓的数据仅我能看」**不做**（用户已确认，省 3–5 人天）。
⚠️ 微妙点：「A 自选了 600036」私有（B 看不到），但「600036 的 K 线」共享（A 抓过 B 免重抓）——默认接受。

---

## 3. 功能需求（FR）

### FR0 · 安全止血（P0-A，任何对外暴露前必须完成）
- **静态白名单**：仅放行 `prototype.html` / `login.html` / `js/**` / `*.css` / 明确列出的数据 JS / `assets/**`；其余一律 404。
- **敏感路径 404**：`.env`、`user_data.json`、`.git/**`、`*.py`、`*.json`（除白名单）、`*.bak`、`*.md`、`*.db` 全部返回 404（不得列目录）。
- **请求体上限**：`POST` body 加硬上限（建议 1MB），超限 413；`_handle_save_user_data`（`data_server.py:2933`）当前 `json.loads(全量)` **无任何大小上限**，必须补。
- **关目录列表**：以白名单为准，缺失即视为 404。
- 验收：`curl /.env` / `/user_data.json` / `/.git/config` / `/data_server.py` 均 404；超大 body POST 被拒。

### FR1 · 后端骨架迁移（P0，T1）
- `data_server.py` → **FastAPI + Uvicorn**；业务逻辑纯函数（约 43–1157 行 `fetch_*`）**原样复用**，仅重写胶水层（约 475 行）。
- 保持全部 `/api/*` 路径不变（前端 fetch 全相对路径，CORS 零工作）。
- 配置外置：端口、DB 路径、Cookie 密钥、LLM Key 从 `.env` 读，**`.env` 不进静态目录**（FR0 已堵）。
- SQLite（WAL）+ 连接管理（单写者或连接池）。
- **预留公网**：Cookie `Secure` 标志由 `DEPLOY_PUBLIC=1` 环境变量控制（LAN 内 http 不强制 Secure，迁公网后开启）。
- 验收：现有 45 个 `qa_*.cjs` 回归脚本补登录态后跑通（先单用户基线）。

### FR2 · 账号体系（P0-B，T2）
- 表：`users(id,username,email,password_hash,role,status,created_at,last_login_at)`、`sessions(token,user_id,created_at,expires_at,user_agent,ip)`。
- 密码：`passlib[bcrypt]`，**绝不自写哈希**。
- 会话：**签名 Cookie + `sessions` 表**（HttpOnly + SameSite=Lax + `Secure` 随 `DEPLOY_PUBLIC` 开关）；**选 Session Cookie 而非 JWT**（要「立即踢下线/改密失效」）。
- 注册模式：**管理员开号**（已拍板，非邀请码、非公开注册）。
  - `POST /api/auth/admin_create`（需 admin 会话）：入参 `{username,password,email?}` → 建 `role='user'` 账号。
  - 管理员自身：首个账号 `Kandy`（见 FR3 迁移）置 `role='admin'`，可开号/停用/重置密码。
- 登录限流：同 IP/同账号失败 N 次锁定。
- **轻量 `login.html`**（不加载 6.66MB 市场数据）；未登录访问 `prototype.html` → 302 登录页。
- 全局守卫：除 `/api/health`、`/api/auth/login`、`/api/llm/ask`(内部再鉴权) 外，所有 `/api/*` 强制有效会话，否则 401。
- 管理员能力：开号、重置密码、停用、查看用户列表（纳入 T2）。

### FR3 · 用户数据隔离 + 归属迁移（P0-C，T3，⭐核心）
- **私有/共享拆分**：5MB 市场数据剥离为 `market_cache` 共享表，仅 ~22KB 私有进 `user_state`（Phase 2 优化；Phase 1 可先整份迁入 Kandy 私有，因 Kandy 本就该看到全部）。
- 表：`user_state(user_id, key, value, updated_at, PK(user_id,key))`——按 key 增量 upsert。
- 接口改造：
  - `POST /api/user_state`：`user_id` **只从会话取**，收增量键值对（私有键白名单）。
  - `GET /api/user_state`：只返当前会话用户行。
  - 保留旧 `/api/save_user_data`、`/api/load_user_data` 别名减前端改动（内部重定向到新逻辑）。
- 前端 `js/data.js`（约 100 行）：
  - `collectAllState()` 只收**私有键**（用现有 `_isAppKey` 机制区分），做**增量 diff**（记录上次快照，只推变化键）。
  - **删除墓碑**（评估 R2）：现 `applyAllState()`（@ `js/data.js:246`）是并集语义、**不含删除** → 改增量后删笔记/自选服务端不知、下次拉取复活。必须引入 tombstone 或全键集对账。
- **同机换人数据残留**（评估 R3，真实泄漏路径）：
  - 登录/登出**强制清空所有 app 前缀 localStorage 键**（含 `hxSetBig` 内存层）。
  - `bootstrap()`（`js/app.js:181`）改「先确认登录态 → 再 pull → 再 init」；**删除 `js/app.js:201` 的 1.5s 超时兜底 `boot(false)` 分支**。
- **越权铁律**：`user_id` 一律从会话推导，任何接口不接收前端传入 user_id（评估 R4）。
- **新账号空自选 + 引导**（已拍板）：新用户 `user_state` 初始为空；首屏/空态显示「添加你关注的股票」引导（复用现有自选添加入口），不预置 49 只。
- **Kandy 归属迁移**（已拍板）：
  - 种子账号 `Kandy` / 密码 `kandy1221`（bcrypt 存储，绝不明文）。
  - 写迁移脚本 `migrate_kandy.py`：把现有 `user_data.json` 整体写入 `Kandy` 的 `user_state`（使其进来即看到现在所有股票情况）。
  - `Kandy.role='admin'`（可后续开号）。
  - ⚠️ `kandy1221` 为初始密码，**首次登录后强制改密**（FR2 改密接口），或文档注明尽快改密。

### FR4 · 页面轻量化 / 按需加载（并行轨道，LW）
- **目标**：不止登录页，所有页面单页体积可控；首屏不一次性加载 6.66MB 全量数据。
- 约束：**不引入打包器**（保持 no-build），用原生动态加载：
  - `prototype.html` 首屏仅加载壳 + 路由 + 轻量导航；各面板（技术面/基本面/情绪面/政策/研报）数据 JS **按需 `import()` / 动态 `<script>`** 拉取。
  - 详情页按 `symbol` 拉取对应数据（已有 `/api/data_inventory` 等，前端按路由 lazy 取）。
  - 全局只读数据（如 `QUOTE_SPOT_SINA`、`WESTOCK_*`）仍走共享库，但**不在首屏全量注入**，按视图需要加载。
- 验收：首屏 `HTML+JS < 500KB`；单面板数据按需；冷启动明显快于当前 6.66MB 全载。
- 风险：拆分不当会破坏现有 70 JS 的全局共享假设 → 工程师须先厘清依赖图再切，避免回归。

### FR5 · 「问这个卡」AI 助手（并行轨道，与地基同步推进）
- **定位**：在页卡内直接提问（如「近四季财报跟踪」问「主要开支用到哪了」），只读当前页卡已加载数据。
- 端点：`POST /api/llm/ask`：`{card, question}` → 服务端鉴权（复用 FR2 会话）→ 用 **LLM** 生成回答 → 返回文本（带出处/引用，不编造）。
- **LLM 供应商策略（已拍板）**：
  1. **主用：免费每日额度 LLM**（具体供应商待定，倾向有免费 tier 的开放模型；实现时以环境变量 `FREE_LLM_*` 配置）。
  2. **兜底：用户提供的 DeepSeek API Key**（环境变量 `LLM_FALLBACK_API_KEY`，由用户提供；额度用尽或主用不可达时自动回退）。
  - 实现层做**供应商抽象 + 失败自动切换**，避免单点。
- **数据来源**：只读前端已加载的该卡数据（或经受限 `/api/*` 拉取），**绝不越过用户隔离**读他人数据。
- **配额**：默认每用户每日上限（避免一人跑满全员停摆），数值待定（建议先 50 次/人/日，后续可调）。
- **依赖**：需 FR2 鉴权就绪方可端到端测试；FR5 代码可并行开发，测试阶段依赖地基。
- **不在本 PRD 之外的延伸**：多轮对话、跨卡综合问答、写入操作（如「帮我把海外营收>20% 打标签」）属后续 PRD。

---

## 4. 数据模型（SQLite WAL）

```sql
-- 账号
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  email TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',   -- user | admin
  status TEXT NOT NULL DEFAULT 'active', -- active | disabled
  created_at TEXT NOT NULL,
  last_login_at TEXT
);
-- 会话（可撤销，优于 JWT）
CREATE TABLE sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  user_agent TEXT,
  ip TEXT,
  FOREIGN KEY(user_id) REFERENCES users(id)
);
-- 私有状态（按 key 增量 upsert，22KB/人；Kandy 首批含全量迁移）
CREATE TABLE user_state (
  user_id INTEGER NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(user_id, key),
  FOREIGN KEY(user_id) REFERENCES users(id)
);
-- 共享市场缓存（全员一份，Phase 2 填充；本 PRD 仅建表）
CREATE TABLE market_cache (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- LLM 配额（FR5，按用户每日计数）
CREATE TABLE llm_quota (
  user_id INTEGER NOT NULL,
  day TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(user_id, day),
  FOREIGN KEY(user_id) REFERENCES users(id)
);
```

---

## 5. 接口契约（新增/改造）

| 方法 | 路径 | 鉴权 | 说明 |
|---|---|---|---|
| POST | `/api/auth/admin_create` | admin 会话 | 管理员开号（已拍板，替代邀请码注册） |
| POST | `/api/auth/login` | 公开 | 账密→Set-Cookie(session) |
| POST | `/api/auth/logout` | 会话 | 删 sessions 行 + 清前端 app 键 |
| POST | `/api/auth/change_password` | 会话 | 改密后失效所有会话 |
| GET | `/api/user_state` | 会话 | 返当前用户私有键集 |
| POST | `/api/user_state` | 会话 | 增量 upsert（user_id 取自首 |
| POST | `/api/llm/ask` | 会话 | FR5：问这个卡（免费 LLM→DeepSeek 兜底） |
| GET | `/api/health` | 公开 | 存活探针 |
| `/api/save_user_data` | 别名 | 会话 | 内部重定向到新 user_state 逻辑 |
| `/api/load_user_data` | 别名 | 会话 | 内部重定向到新 user_state 逻辑 |

---

## 6. 前端改动清单（最小增量，遵循加法原则）

| 文件 | 改动点 | 行号锚 | 说明 |
|---|---|---|---|
| `js/data.js` | `collectAllState()` 只收私有键 + 增量 diff | `:284` `pushUserStateToServer` | 删除墓碑机制 |
| `js/data.js` | `applyAllState()` 支持删除（tombstone/全键对账） | `:246` | 修 R2 |
| `js/app.js` | `bootstrap()` 改「鉴权→pull→init」，删超时兜底 | `:181` `:201` | 修 R3 |
| `login.html` | 新增轻量登录页（不加载 6.66MB） | — | FR2 |
| `js/app.js` | 未登录 302 登录页；登登出清 app 键 | `:181` | 修 R3 |
| 各面板 JS | 改为按需动态加载（FR4 轻量化） | — | LW 轨道 |
| 页卡组件 | 加「问这个卡」提问入口 + 回答渲染 | — | FR5 |

**不变量**：不引入打包器/构建；改 `fetch` 为相对路径不变；主题 CSS 变量不动；现有 70 JS 数据读取方式尽量不动（FR3 只改 `js/data.js` ~100 行）。

---

## 7. 验收标准（Acceptance Criteria）

### 安全（必过）
- [ ] `curl /.env` `/user_data.json` `/.git/config` `/data_server.py` `/.git/HEAD` 全部 404。
- [ ] `POST /api/save_user_data` 发送 >1MB body → 413 拒绝。
- [ ] 目录列表关闭（访问 `/js/` 不下发文件列表）。

### 功能（必过）
- [ ] 未登录访问 `prototype.html` → 302 到 `login.html`。
- [ ] 管理员（Kandy）登录 → `/api/auth/admin_create` 开新账号成功。
- [ ] 新账号首屏为空自选 + 显示「添加关注股票」引导。
- [ ] 登录限流：同账号连续失败 N 次锁定。
- [ ] 改密后旧会话立即失效（再次请求 401）。

### 多租户隔离（⭐ 必过，评估 R4/R2/R3）
- [ ] **A/B 双账号交叉断言套件**：A 写笔记 B 读不到；A 自选不出现在 B 列表；A 删笔记 B 不复活（tombstone 生效）。
- [ ] **篡改 user_id 无效**：前端伪造成他人 user_id 请求 → 401/返回自身数据。
- [ ] **同机换人**：B 登录完成前不闪现 A 的自选股（bootstrap 无超时兜底渲染）。
- [ ] **Kandy 归属**：Kandy 登录即看到迁移前的全部股票情况。

### 轻量化（FR4）
- [ ] 首屏 `HTML+JS < 500KB`；面板数据按需加载；冷启动明显快于 6.66MB 全载。

### 问这个卡（FR5）
- [ ] 在页卡内提问 → 返回带出处文本；免费 LLM 主用、DeepSeek 兜底切换可用；越权只读自身数据。

### 回归
- [ ] 现有 45 个 `qa_*.cjs` 补登录态后全绿（单用户基线不退化）。

---

## 8. 与「问这个卡」AI 助手的关系（本 PRD 已纳入 FR5，并行推进）

本地基交付过程中即并行开发 `POST /api/llm/ask`（FR5），**不重复造隔离/安全**：
- 鉴权复用 FR2 会话；数据源只读前端已加载的该卡数据（或受限 `/api/*`），**绝不越过用户隔离**读他人数据。
- **LLM 供应商**：主用免费每日额度 LLM，额度用尽/不可达自动回退到用户提供的 DeepSeek API Key（`LLM_FALLBACK_API_KEY` 环境变量）。
- 多用户配额：默认每用户每日上限，避免一人跑满全员停摆（评估 R11/R13）。
- 此端点代码可并行开发；端到端测试依赖 FR2 鉴权就绪。

---

## 9. 开工前 PM 拍板结果（已定，2026-08-12）

| # | 问题 | 决策 |
|---|---|---|
| 1 | 部署范围 | **先内网 LAN，跑通后迁公网**（公网 Phase 2 已排期；地基预留 `DEPLOY_PUBLIC` 开关） |
| 2 | 共享 vs 私有边界 | **共享一份**（市场数据全员一份，不做「仅我能看」） |
| 3 | 用户规模 | **≤5 人**首批（SQLite 足够） |
| 4 | 注册模式 | **管理员开号**（非邀请码、非公开注册） |
| 5 | 新账号初始自选 | **空列表 + 引导添加自己关注的股票**（不预置 49 只） |
| 6 | 现有数据归属 | **全部归属 `Kandy` 账号**（ID `Kandy` / 密码 `kandy1221`，bcrypt；该账号看到现在所有股票情况；`role=admin` 可开号） |

### 追加约束（用户同条指令）
- LLM 供应商：**免费每日额度优先，用尽回退 DeepSeek key**（key 由用户以 `LLM_FALLBACK_API_KEY` 环境变量提供）。
- **轻量化覆盖所有页面**（不止登录页），单页不过大、尽量拆分（FR4）。
- **「问这个卡」并行推进**（FR5）。

---

## 10. 工作量与排期

| 阶段 | 内容 | 人天 | 交付后能力 |
|---|---|---|---|
| Phase 0 | FR0 安全止血 | 0.5–1 | 消除密钥/个人数据裸奔 |
| Phase 1 | FR1+FR2+FR3 + Kandy 迁移 + T5 精简(LAN) | 11–17 | 同事内网登录、数据互相隔离、Kandy 归属、新账号空自选引导 |
| LW（并行） | FR4 页面轻量化/按需加载 | 3–5 | 首屏 <500KB、面板按需 |
| FR5（并行） | 「问这个卡」端点 + LLM 抽象(免费→DeepSeek) | 3–5 | 页卡内自然语言问答 |
| Phase 2（后续） | 迁公网（HTTPS/Tunnel）、共享管线、备份 | 5–8 | 公网安全访问 |

合计 Phase 1+FR4+FR5 **约 17–27 人天**（全职约 4–6 周，含并行）。建议 Phase 0 → Phase 1 主线，LW/FR5 并行；**先止血再上线**，拿真实反馈后再投 Phase 2。

---

## 11. 主要风险（Top）

| # | 风险 | 概率 | 影响 | 本 PRD 缓解 |
|---|---|---|---|---|
| R1 | 敏感文件可公开下载 | 已发生 | 🔴极高 | FR0 白名单+404 |
| R2 | 增量同步丢删除（并集语义） | 高 | 🟠中高 | FR3 tombstone/全键对账 |
| R3 | 同机换人/bootstrap 超时闪现他人数据 | 中高 | 🔴高 | FR3 清 localStorage + 删超时兜底 |
| R4 | 越权读写（信任前端 user_id） | 中 | 🔴高 | FR3 user_id 只从会话取 + 交叉测试 |
| R6 | 前端耦合重构 | 低（已有同步层） | 🟡中 | 只改 `js/data.js` ~100 行 |
| R-LW | 拆分破坏 70 JS 全局共享假设 | 中 | 🟠中高 | 先厘清依赖图再切，回归护航 |
| R-LLM | 免费 LLM 不稳定/额度突停 | 中 | 🟡中 | 自动回退 DeepSeek；配额限流 |

---

## 12. 一句话总结
先把「安全裸奔 + 单份数据」这两个真问题用 Phase 1（11–17 人天）解决：FR0 堵敏感文件泄露、FR2 管理员开号（Kandy 归属+admin）、FR3 按用户隔离（含删除墓碑与同机清残留）。同步并行 FR4 轻量化（所有页面按需加载）与 FR5「问这个卡」（免费 LLM→DeepSeek 兜底）。**部署先内网、跑通迁公网（Phase 2）**。开工顺序：Phase 0 安全止血 → Phase 1 主线 + LW/FR5 并行。
