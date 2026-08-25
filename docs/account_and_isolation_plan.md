# 账号登录 + 管理员开号 + 自选数据隔离 — 实施计划 v3（已确认）

> 状态：**已确认**（2026-08-23 用户拍板）
> 作者：齐活林（Qi）· 交付总监
> 日期：2026-08-23
> 版本：v3（D1–D4 决策 + 3 细节全部锁定）

---

## 〇、最终确认记录（2026-08-23 用户拍板）

| 项 | 确认内容 |
|---|---|
| D1 | 全部使用 MySQL 数据库 |
| D2 | 只保留 8090，废弃 8091 服务（认证移植进 data_server.py） |
| D3 | 可视化管理 UI |
| D4 | 弃用重建，保留 kandy 为管理员账号 |
| 细节1 | **沿用旧种子密码 kandy1221** |
| 细节2 | **默认开发模式接受**（DEPLOY_PUBLIC=0，匿名=kandy，零回归） |
| 细节3 | **旧数据保留**（MySQL user_state 现有 kandy 自选/笔记不动，仅重建账号体系） |

---

## 一、决策锁定（你已拍板）

| 决策 | 内容 | 影响 |
|---|---|---|
| **D1** | 全部使用 **MySQL** 数据库 | 认证/会话/用户状态全部落 MySQL（`db_mysql.py`），消灭 SQLite 双 schema |
| **D2** | **只保留 8090**，废弃 8091 服务 | 认证体系从 `server_fastapi.py`（FastAPI/SQLite）**移植进 `data_server.py`**（stdlib/MySQL）；`server_fastapi.py` 退役 |
| **D3** | **可视化管理 UI** | 管理员可在页面创建/管理用户（非仅 API） |
| **D4** | **弃用重建**，保留 **kandy** 为管理员账号 | 旧账号体系弃用重建；种子管理员 kandy 保留（ID Kandy） |

---

## 二、结论先行（TL;DR）

**认证能力已存在于 `server_fastapi.py`（约 90% 代码可复用），但那是 FastAPI+SQLite 形态。** 按 D2 决策，任务核心是：**把认证/会话/隔离逻辑从 `server_fastapi.py` 移植到 `data_server.py`（stdlib http.server + MySQL），前端接线，8091 退役。**

现状核实（read-before-write 已确认）：

| 事实 | 证据 |
|---|---|
| 8090 是 `StockInsightNoteHandler(SimpleHTTPRequestHandler)`，无认证，uid 写死 kandy | `data_server.py:132` `uid = db_user.ensure_default_user(conn)` |
| `db_user.py` 已有 MySQL `users/sessions/user_state` 三表，含 `password_hash`/`role`/`status` 字段 | `db_user.py:29-30` |
| `server_fastapi.py` 已有完整认证逻辑（bcrypt/会话/限流/网关/admin_create） | 2020-2375 行 |
| `server_fastapi.py` 认证库是 **SQLite**（`stockinsight.db`），与 MySQL 铁律冲突 | `server_fastapi.py:2025` `DB_PATH = ... stockinsight.db` |
| **venv 无 bcrypt**（8091 从未真正跑通的原因之一） | `pip list` 无 bcrypt |
| 前端登录按钮是死链接 | `homepage.html:231` `href="#"` |
| `login.html` 已存在且调 `/api/auth/login` | `login.html:39` |
| 8090 前端 API 全部走相对路径（同源 cookie 自动携带） | `js/data.js` 全量 fetch 相对路径 |

---

## 三、方案设计（v2 架构）

### 3.1 目标架构

```
┌─────────────────────────────────────────────┐
│  data_server.py :8090（唯一服务，stdlib）      │
│  ┌─────────────┐  ┌───────────────────────┐ │
│  │ 认证模块(新增)│  │ 现有 数据API/静态文件    │ │
│  │ bcrypt+会话  │  │ (fetch/save/load/...  ) │ │
│  │ 网关+限流    │  │                        │ │
│  └──────┬──────┘  └──────────┬────────────┘ │
└─────────┼────────────────────┼──────────────┘
          ▼                    ▼
   MySQL: users/sessions    MySQL: user_state/market 库
   (db_user.py 复用)        (db_mysql.py 既有)
```

- **认证**：登录/登出/me/改密/admin_create 全部挂到 8090 的 `do_GET`/`do_POST` 分发器。
- **会话**：`sessions` 表（MySQL），HttpOnly Cookie `si_session`（与 server_fastapi 同款）。
- **隔离**：`_persist_user_db`/`_persist_structured_tables`/`_load_user_db` 的 **uid 从会话取**（替代写死 kandy）。
- **共享管线保留**：行情抓取 `_get_union_universe`（并集所有用户自选）语义不变——**自选展示隔离、行情抓取共享**。

### 3.2 本地开发模式（关键兼容开关）

新增 `DEPLOY_PUBLIC` 环境变量（沿用 server_fastapi 既有约定）：
- `DEPLOY_PUBLIC=0`（默认，本地开发）：**匿名可访问全部功能**，未登录视为 kandy（现状零回归），登录后按会话隔离。
- `DEPLOY_PUBLIC=1`（部署）：未登录访问受控页面跳 `/login.html`，受控 API 返回 401。

---

## 四、任务分解（v2，按实施顺序，含依赖与验收）

> 全部**待确认后**实施。实施走 SoftwareCompany 工作流（工程师寇豆码 + QA 严过关）。

### 阶段 A：认证基座移植到 8090（核心）

| # | 任务 | 涉及文件 | 依赖 | 验收标准 |
|---|---|---|---|---|
| A1 | venv 安装 `bcrypt` | `py-backend` | — | `pip show bcrypt` 可见 |
| A2 | `data_server.py` 新增认证模块：`_ensure_seed_admin`（MySQL 空表时种子 kandy/admin）、`_create_session`/`_get_session_user`/`_delete_session`、登录限流 | `data_server.py`（移植 server_fastapi 2020-2239 行逻辑） | A1 | MySQL `users` 空表时自动建 kandy；bcrypt 校验通过 |
| A3 | 挂载认证路由到 `do_POST`/`do_GET`：`/api/auth/login` `/logout` `/me` `/change_password` `/admin_create` + 会话网关 `_auth_gate`（仅 `DEPLOY_PUBLIC=1` 时拦截） | `data_server.py` | A2 | curl 登录成功设 Cookie；me 返回 role；改密生效 |
| A4 | 旧 SQLite `stockinsight.db` 退役标记（不删文件，停止引用）；`server_fastapi.py` 加文件头 `DEPRECATED` 注释 | `data_server.py` `server_fastapi.py` | A3 | 8090 不再引用 stockinsight.db；8091 不再被任何启动脚本引用 |

### 阶段 B：自选数据按会话隔离（核心）

| # | 任务 | 涉及文件 | 依赖 | 验收标准 |
|---|---|---|---|---|
| B1 | `_persist_user_db`/`_persist_structured_tables`/`_load_user_db` 的 `uid` 从「写死 kandy」改为「从会话 Cookie 取 user_id」；未登录（开发模式）回退 kandy | `data_server.py` | A3 | A/B 两账号自选互不可见；开发模式匿名= kandy 行为不变 |
| B2 | `full_data` 服务端权威保护移植（`_allow_full_data_write` 从 server_fastapi 复制，防退化回写） | `data_server.py` | B1 | 客户端传残缺 full_data 被拒；正常写入放行 |
| B3 | 管理员接口 `GET /api/admin/users`（用户列表）+ `POST /api/admin/create`（建号，复用 admin_create）+ `POST /api/admin/disable`（停用） | `data_server.py` | B1 | admin 可查/建/停用；非 admin 403 |

### 阶段 C：前端接线（可视化管理 UI = D3）

| # | 任务 | 涉及文件 | 依赖 | 验收标准 |
|---|---|---|---|---|
| C1 | 导航「登录」按钮 → `/login.html?next=当前页`；登录后显示「用户名 + 登出」；页面加载时 `GET /api/auth/me` 探测登录态 | `homepage.html` + `js/app.js`（或新建 `js/auth_ui.js`） | B1 | 未登录显示登录按钮；登录后显示用户名/登出 |
| C2 | **管理员面板**（仅 role=admin 可见）：用户列表 + 创建用户（用户名/密码/邮箱）+ 停用/启用 + 重置密码 | `homepage.html` + `js/admin_panel.js` | B3 | admin 可见面板可建号；普通用户看不到入口 |
| C3 | 登出按钮清 Cookie 回登录页 | `js/auth_ui.js` | C1 | 登出后 /api/auth/me 返回 401 |
| C4 | `DEPLOY_PUBLIC=1` 时未登录跳转登录页的兜底（`_auth_gate` 对 .html 302） | `data_server.py` + 前端 | C1 | 部署模式未登录访问 homepage 跳 login |

### 阶段 D：收口验证

| # | 任务 | 涉及文件 | 依赖 | 验收标准 |
|---|---|---|---|---|
| D1 | 端到端 QA：登录→建号→隔离（A/B 自选互不可见）→改密→登出全链路 + 开发模式零回归回归 | `qa/*.cjs` | C4 | QA 全绿；开发模式匿名行为与现状完全一致 |
| D2 | Docker/部署脚本移除 8091；文档更新（`docs/` `deploy/`） | `deploy/*` `docs/*` | A4 | 部署配置只剩 8090 |
| D3 | Git 提交（分支 `feature/persistence-foundation`） | — | D2 | commit 落地 + ref 兜底 |

---

## 五、关键风险与缓解

| 风险 | 等级 | 缓解 |
|---|---|---|
| 认证移植改 `_persist_user_db` 的 uid 来源，可能破坏现有单用户数据（kandy 的自选/笔记仍在 MySQL 但 user_id 归属变化） | **高** | 开发模式未登录回退 kandy 的 uid（不新建用户）；仅登录态按会话取 uid；迁移前 `cp` 备份 + git diff 复核 |
| `data_server.py` 是 stdlib（无 FastAPI 便利），Cookie/重定向需手写 | 中 | 直接移植 server_fastapi 已验证的 `_set_session_cookie`/`_clear_session_cookie`/RedirectResponse 等价实现 |
| bcrypt 未安装导致启动失败 | 中 | A1 先行安装；失败则降级方案（DB 存 sha256+盐，标注非 bcrypt）需你拍板 |
| 会话网关误拦静态资源（js/css）导致页面空白 | 中 | 只拦 `.html` 与 `/api/*`（白名单 `/api/health` `/api/auth/login` 匿名）；`DEPLOY_PUBLIC=0` 全放行 |
| 8090 与 8091 代码重复维护（认证逻辑双份） | 低 | 8091 退役注释 + 启动脚本移除，唯一真源在 data_server.py |

---

## 六、工作量与优先级

| 阶段 | 优先级 | 工作量（估） | 说明 |
|---|---|---|---|
| A 认证基座移植 | P0 | 中（移植为主） | 核心，卡全部 |
| B 会话隔离 | P0 | 中 | 核心价值（隔离） |
| C 前端接线+管理UI | P1 | 中 | D3 落地 |
| D 收口验证 | P1 | 低-中 | QA+文档+提交 |

---

## 七、待你最后确认的 3 个细节

~~1. **kandy 管理员密码**：沿用旧体系种子密码 `kandy1221`？还是你指定新密码？（D4 弃用重建，旧密码表弃用，需新建种子）~~
~~2. **开发模式默认行为**：`DEPLOY_PUBLIC=0`（本地）匿名=kandy（现状零回归）——是否接受？部署模式才强制登录。~~
~~3. **旧用户数据**：MySQL `user_state` 中现有 kandy 的自选/笔记等数据，**保留**（仅账号体系重建，业务数据不动）还是清空？~~

**✅ 已确认（2026-08-23）：① 沿用旧种子密码 kandy1221；② 默认开发模式接受（匿名=kandy）；③ 旧数据保留。计划全量锁定，进入实施。**

确认以上 3 点 + 整体计划后，我即按 SoftwareCompany 工作流分派工程师实施。
