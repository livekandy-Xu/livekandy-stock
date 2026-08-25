# 增量 PRD｜情绪面「名人/管理层言论真实化」+ T6 外部观点全文归档

- 版本：v1 draft
- 日期：2026-08-09
- 产品经理：许清楚（Xu）
- 提出人：寇豆码（项目 owner）/ 齐活林（Team Lead）
- 状态：已拍板（6 项决策 + 一视同仁原则），待架构设计
- 语言：简体中文
- 技术栈：原生 no-build vanilla JS（前端）+ Python 标准库 http.server（后端）+ akshare（公开数据源）+ SQLite 归档仓

---

## 〇、给读者的一句话

本次只动情绪面三处：**外部观点卡（T6 收尾）**、**管理层公开言论卡（B1）**、**名人言论卡（B2）**。核心目标是**把"假样本"换成"可考据的真实数据 + 诚实降级"**，遵循项目「整体化数据铁律」：只用公开免费源、拿不到就标「暂无/待补充/源不可用」，绝不编造。

> 🚫 **一视同仁铁律（文档级红线，owner 2026-08-09 重申并打回违规稿）**：本 PRD 及实现中**不得出现「默认股 / 14 只默认 / EXTRA_STOCKS 特殊对待 / 自选股低人一等」等表述与差异化逻辑**。所有股票一视同仁，唯一允许的区分仅在于**数据源**（港股 `.HK` 走 `stock_hk_company_profile_em`，A股 `.SZ/.SH` 走 `stock_profile_cninfo`），抓回后展示/渲染/计算完全平等。任何「先补某几只」式的局部优化只要隐含股票分层，一律不可接受。

---

## 一、背景与现状核查（已读真实代码 + 实测 API，非推断）

> ⚠️ 本节修正了任务书里 3 处与实际代码/API 不符的关键假设，请 Team Lead 与工程师务必先看「核查结论」列。

### 1.1 代码事实核查

| # | 核查对象（精确位置） | 任务书假设 | **实测结论（以此为准）** |
|---|---|---|---|
| 1 | `prototype.html:27` | `management_speech_data.js` **未被引入** | ❌ **假设有误**：该文件**已在 `prototype.html:27` 引入**（`opinion_data.js` 在 16 行、`celebrity_data.js` 在 26 行也都在）。任务书的"未引入"来自 `_bak_prototype.html`。**结论：管理层板块不是空的，B1 无需加 script 标签。** |
| 2 | `js/panels_sent.js:809` `renderManagementSpeeches` | `if (typeof MANAGEMENT_SPEECHES === 'undefined') return []` 守卫导致生产为空 | ⚠️ 守卫存在（`getManagementSpeeches` 第 809 行），但因文件已引入，守卫**不触发**，板块正常渲染。数据是**基于公开报道整理的可考据发言**（带 date/source/summary/query）。 |
| 3 | `management_speech_data.js` | 只覆盖部分股票 | ✅ 属实：覆盖部分股票（按 symbol 逐条录入的真实发言）。**未覆盖的股票（A股/港股/自选，一律平等）统一走诚实空态**，绝不在文案或逻辑上区分股票类型。 |
| 4 | `opinion_data.js` `celebrity_quotes` | 用假名（示例） | ✅ 属实：8 只股票含 `某价值派投资人（示例）`/`某消费行业分析师（示例）` 等**假名假言论**（`opinion_data.js:56-180`）。渲染入口 `panels_sent.js:44 / 764-773`（`sentCeleb` 卡）。 |
| 5 | `js/external_view.js:16,21,463` | 全文未归档，只存 ≤1000 字片段 | ✅ 属实：`EV_TEXT_EXCERPT_MAX=1000`，`buildExternalView` 只写 `textExcerpt`，**`fullTextRef` 字段仅在注释里预留、代码未实现**。 |
| 6 | `archive_db.py` + `data_server.py:1743` `_handle_archive` | 仅支持 research/filing，接口全只读 GET | ✅ 属实：`KIND_RESEARCH/KIND_FILING` 两种；`_handle_archive` 只有 `stats/reports/filings/doc/pdf` 五个 GET 路由，**无写入端点**。`documents.doc_kind` 为 TEXT、`text_content` 可存任意文本（结构上可扩展）。 |
| 7 | `js/panels.js:213` `SENT_NAV_ITEMS` | 顺序须与 DOM 一致，`sentExternal` 末项 | ✅ 现状：`['sentRadar','sentHeat','sentNews','sentCeleb','sentMgmt','sentExternal']`，与 `panels_sent.js` DOM 顺序一致（`sentExternal` 在 `sentMgmt` 后，末项）。**本次不改顺序、不加卡，纯改卡内内容 → 天然满足铁律。** |

### 1.2 数据源可用性实测（2026-08-09，本机 `SYSTEM_PYTHON` + akshare 1.18.81）

> ⚠️ **重大修正**：任务书称"本机 akshare 东财主机实测不可达（网络限制）"。**实测发现根因不是网络封锁，而是本机的系统代理环境变量**（`HTTP_PROXY=http://127.0.0.1:7897/`、`HTTPS_PROXY=同`）。当 Python 走 `trust_env=True`（默认）时，东财/巨潮请求被强制走本地代理而失败；**只要在抓取脚本里 `os.environ.pop('HTTP_PROXY'/'HTTPS_PROXY'...)` 或用 `requests.Session(trust_env=False)`，东财/巨潮/新浪/腾讯全部实测可达**。

**实测证据（去代理后）：**

| API | 实测结果 | 关键字段 | 结论 |
|---|---|---|---|
| `ak.stock_profile_cninfo(symbol)`（巨潮） | ✅ 5/5 稳定 | **法人代表** + 所属行业 + 主营业务 + 成立/上市日期 | 002594→王传福、601318→马明哲、600036→缪建民、600585→杨军、002027→**杭璇** |
| `ak.stock_individual_info_em(symbol)`（东财） | ⚠️ 时通时断（RemoteDisconnected） | 只有 价格/股本/市值/**行业**，**不含法定代表人/董事长/总经理/董秘** | ❌ **任务书说它含"法定代表人/董事长/总经理/董秘"是错的**，不能作 key_persons 主源 |
| `ak.stock_hk_company_profile_em(symbol)`（东财·港股） | ✅ | **董事长 + 公司秘书** + 所属行业 + 公司介绍 | 09988→董事长 蔡崇信 / 公司秘书 张锦玮 |
| `ak.stock_news_em(symbol=<6位代码>)`（东财个股新闻） | ✅ 每次返回 ~10 条，带 标题/正文/发布时间/文章来源/**新闻链接** | 真实可考据 | 见下方"人名命中"实测 |
| `ak.stock_news_em(symbol=<人名>)`（东财**关键词**检索） | ✅ 人名当关键词即东财站内搜索 | 同上字段 | 见下方 |

**言论聚合精度实测（决定 B2 抓取策略）：**

> ⚠️ **重大修正**：任务书 B2 设计为"`stock_news_em(symbol)` 抓个股新闻 → 按人名过滤"。**实测该路径几乎全灭**：个股新闻每次只返回 10 条且多为行情/公告类，5 只股票按人名过滤 = **0/50 命中**。
>
> **可行路径**：`stock_news_em` 的 `symbol` 参数其实是"东财站内关键词搜索"。**直接用「人名」当关键词**检索命中极高：

| 关键词（人名） | 标题命中/10 | 人名+公司双过滤后 | 说明 |
|---|---|---|---|
| 王传福 | 10 | 8 | 高知名度创始人，言论丰富 |
| 雷军 | 10 | —（港股 01810） | 同上 |
| 马明哲 | 9 | 8 | 「马明哲最新发声」等 |
| 江南春 | 5 | 5 | 「对话江南春」「卸任分众法定代表人」 |
| 潘刚 | 4 | 4 | 「伊利董事长潘刚：…」 |
| 缪建民 | 2 | 1 | 低曝光高管 → 命中低，**须诚实降级为「暂无」** |

**结论**：B2 抓取应改为 **`stock_news_em(symbol=人名)` 关键词检索 + 公司名共现过滤**（标题含人名 AND 标题/正文含公司简称），既保命中又控误召。低曝光高管命中低是**正常且诚实**的结果，不得为凑数放宽过滤。

### 1.3 既有可复用地基

| 能力 | 位置 | 复用方式 |
|---|---|---|
| 子进程抓取范式 | `data_server.py:46` `SYSTEM_PYTHON` + `_akshare_python()`；`_handle_fetch_news_count`（约 L2050+）为模板 | 新增 `fetch_key_persons.py` / `fetch_exec_remarks.py` 照抄 `subprocess.run([py, script, ...], timeout=...)` |
| LLM 双通道 | `data_server.py` `_handle_llm`（免费主+收费备，未配返回 `notConfigured`，HTTP 200 优雅降级） | B2「言论摘要」可选调用，**仅做转述归纳，绝不生成"当事人原话"** |
| 溯源角标 | `js/provenance_ui.js` `hxProvTag(source,opts)` / `hxProvTags(basedOn)`（source={type,ref,date,url,confidence}；全局开关 `hxIsProvEnabled`） | B1/B2 每条言论挂 provenance 角标，与项目既有范式一致 |
| 东财检索链接 | `panels_sent.js:815` `mgmtDetailLink` 已用 `https://so.eastmoney.com/news/s?keyword=<query>` | B1 复用；B2 每条言论直接带真实 `新闻链接` URL |
| 归档仓 | `archive_db.py`（append-only + UPSERT + WAL）；`_handle_archive`（GET 只读） | T6 扩 `doc_kind='external'` + 新增 POST 写入端点 |

---

## 二、目标（Product Goals）

1. **真实可考据**：情绪面名人/管理层言论 100% 来自公开可核验来源（巨潮公司资料 + 东财新闻），每条带来源链接/日期/出处角标；彻底移除 `（示例）` 假样本。
2. **诚实降级**：任何一环（网络/代理/API/LLM）失败或某人无公开言论，显式标「暂无/待补充/源不可用」并回退到内置静态真实种子，**绝不显示假数据、绝不空白崩溃**。
3. **零配额风险 + 加法原则**：外部观点全文进归档仓、localStorage 只留引用（守住 5MB 铁律）；改动文件清单最小化，不破坏现有功能，`SENT_NAV_ITEMS` 锚点顺序不变。

## 三、User Stories

1. 作为复盘用户，我在情绪面「名人」卡能先看到该公司**真实的创始人/董事长/CEO 名单**，再看到他们被新闻提及的真实言论（带链接），而不是"某价值派投资人（示例）"。
2. 作为复盘用户，我在「管理层」卡看到的每条发言都带**出处场合 + 东财核验链接**，可一键跳转核实。
3. 作为谨慎的用户，当某高管近期没有公开言论时，我看到的是**诚实的「暂无抓取到公开言论（可手动录入）」**，而不是被硬凑的内容。
4. 作为重度用户，我把一篇 5 万字长文链接贴进「外部观点」，系统**不会撑爆本地存储**，全文安全归档、需要时可展开。
5. 作为运营者，我可在东财/巨潮源临时不可用时，仍看到内置静态种子（王传福、雷军等公开确知者），页面功能不降级。

---

## 四、工作流 A — T6 外部观点全文归档（收尾）

### 4.1 问题

`js/external_view.js` 当前只把 ≤1000 字 `textExcerpt` 存进 localStorage 键 `stockinsight_externalviews`（经 `data.js` setItem 劫持同步到 `user_data.json`）。长文全文（可能 50KB+）**丢失**，且若强行存全文会重蹈 5MB 配额溢出覆辙（项目铁律）。

### 4.2 设计

**后端（archive_db.py）**
- 新增文档种类常量 `KIND_EXTERNAL = "external"`（复用现有 `documents` 表，`doc_kind='external'`，无需建新表 —— `text_content` 已是 TEXT 可存任意长文）。
- 新增 `upsert_external(conn, doc_id, symbol, title, source, source_url, text_content, note=None, commit=True)`：内部转调既有 `upsert_document(doc_kind=KIND_EXTERNAL, ...)`，复用其 append-only / COALESCE 语义。
- `doc_id` 规则：`external:{sha1(url)[:16]}`（有 URL 时，天然去重）；无 URL（手动粘贴）时 `external:{symbol}:{ts}`。

**后端（data_server.py）**
- `do_POST` 新增路由 `POST /api/archive/store`（与只读 GET 分开，避免污染 `_handle_archive` 的只读语义），处理器 `_handle_archive_store`：
  - 入参 JSON：`{docId?, symbol, title, source, sourceUrl, text}`；`docId` 缺省则后端按 4.2 规则生成。
  - **安全校验**（务必）：① `symbol` 必须命中已知 universe 或形如 `\d{5,6}\.(SZ|SH|HK)`；② `text` 长度上限 **200KB**（超限截断并在 `note` 标注 `truncated`）；③ 只接受 `application/json`，正文按 UTF-8 解析；④ 写库用参数化 SQL（现有 UPSERT 已是参数化，防注入）；⑤ 不落磁盘文件、不执行任何 shell。
  - 返回 `{ok:true, docId}`；异常返回 `{ok:false, error}`（HTTP 200，前端据此降级）。
  - 复用 `_handle_archive` 的 `import archive_db as adb` + `adb.connect()` + `finally: conn.close()` 范式。

**前端（js/external_view.js）**
- 新增阈值 `EV_FULLTEXT_MIN = 1500`（字）。在 `digestViaLLM` 拿到全文 `text` 后：
  - **短文本（< 1500 字）**：维持现状，仅存 `textExcerpt`（≤1000 字）到 user_data，`fullTextRef` 留空。
  - **长文本（≥ 1500 字）**：先 `POST /api/archive/store`：
    - 成功 → `buildExternalView` 写入 `fullTextRef = docId`，`textExcerpt` 仍存 ≤1000 字预览；**全文不进 localStorage**。
    - 失败（后端不可用等）→ 诚实降级：`fullTextRef` 留空，仅存 `textExcerpt` + 在卡片标注「全文归档失败，仅存预览」。
- `buildExternalView` 增加 `fullTextRef` 字段（默认 `''`）。
- 读取展开：`evItemHTML` 的「原文片段」`<details>` 内，若 `v.fullTextRef` 非空，增加「展开全文」按钮 → 点击时 `GET /api/archive/doc?id=<fullTextRef>` 拉 `text_content` 注入（懒加载，不常驻内存/存储）。失败则提示「全文暂不可用」。

### 4.3 时序（文字版）

```
用户贴长文链接 → /api/extract_url 抓正文 → /api/llm 提炼摘要
   → 全文 ≥1500字? ──是─→ POST /api/archive/store ──ok─→ user_data 存 {digest, textExcerpt(≤1KB), fullTextRef=docId}
   │                                          └─fail─→ user_data 存 {digest, textExcerpt} + 标注"全文归档失败"
   └─否─→ user_data 存 {digest, textExcerpt}（现状不变）

用户点"展开全文" → GET /api/archive/doc?id=fullTextRef → 注入全文（懒加载）
```

### 4.4 验收（工作流 A）

- `qa/qa_external_view.cjs` 增加用例：
  - **A-1**：长文（≥1500 字）归档后，`localStorage` 的 `stockinsight_externalviews` 里该条**只含 `fullTextRef`（字符串）+ `textExcerpt`（≤1000 字），不含全文**；整键 JSON 体积 < 阈值（如单条 < 3KB）。
  - **A-2**：`POST /api/archive/store` 失败时降级为仅存 `textExcerpt`，不抛异常、卡片可正常渲染。
  - **A-3**：短文（<1500 字）维持现状（`fullTextRef` 为空），不触发归档请求。
- 手工：`archive.db` 中出现 `doc_kind='external'` 行，`GET /api/archive/doc?id=` 可取回全文。

---

## 五、工作流 B — 情绪面名人/管理层言论真实化

### B1 — 管理层公开言论（真实数据已存在，低风险优先做）

**现状**（修正后）：`management_speech_data.js` 已引入且渲染正常，覆盖部分股票，数据可考据。缺口是 **覆盖面（仍有股票缺真实发言）+ provenance 角标**。所有股票一视同仁：缺数据的股票无论 A股/港股/自选，统一诚实空态。

**改动**：
1. **补齐全覆盖**（数据文件，不改逻辑）：按**全量 universe 一视同仁**向 `management_speech_data.js` 补齐缺失股票的真实管理层发言（从东财新闻/业绩说明会等公开报道整理，带 date/source/summary/query）。**所有股票（A股/港股/自选/自定义）用同一套录入标准与空态文案「暂无该公司管理层公开言论」，不在代码或数据上区分任何股票类型。**
2. **provenance 角标**（`js/panels_sent.js:822 renderManagementSpeeches`）：每条发言在 `mgmt-foot` 用 `hxProvTag({type:'news', ref:sp.source, date:sp.date, url:mgmtDetailLink(sp), confidence:'medium'})` 渲染来源角标，替换/增强现有的纯文本「来源：」+「查看详情 ›」。保持东财核验链接 `https://so.eastmoney.com/news/s?keyword=<query>`。
3. **数据出处标签**：卡标题的 `<span class="src-tag">公开报道整理</span>` 保留；对"整理转述"性质加一句免责（沿用现有「仅作信息参考，不构成投资建议」范式）。

**风险**：低。纯数据补全 + UI 角标，不动数据流。

---

### B2 — 名人/关键人物言论（真实化核心，中风险）

分三个子模块，全部遵循"静态种子恒可用 + 运行时可刷新 + 诚实降级"。

#### B2.1 关键人物登记表 `js/key_persons.js`（新增数据文件 + 静态种子）

- 结构：`window.KEY_PERSONS = { "<symbol>": { updatedAt, source, persons: [ {name, role, roleType, provenance, confidence} ] } }`
  - `roleType` ∈ `法定代表人 | 董事长 | 总经理/CEO | 董秘/公司秘书 | 创始人 | 核心高管`
  - `provenance`：`{type, ref, date, url, confidence}`（对齐 provenance_ui）
  - `confidence`：`high`（来自巨潮/东财结构化字段）| `medium`（公开报道）| `low`（公开认知·可修正）
- **数据来源分级**（据 1.2 实测）：
  - 法定代表人 ← `stock_profile_cninfo`（A 股，high）
  - 董事长 / 公司秘书 ← `stock_hk_company_profile_em`（港股，high）
  - 创始人 / 总经理 / 董秘（A 股 API 不含）← **静态策展种子**，标 `low`「公开认知·可修正」（如 BYD=王传福、小米=雷军、分众=江南春），**不得臆造**；无确知者留空。
- **静态种子范围**：**覆盖全量 universe（A股 + 港股 + 自选/自定义，一视同仁）**，不按股票来源分层。静态种子作为兜底恒可用；运行时抓取对所有股票平等触发。未抓到者显式「待补充」。
- **手动增补（拍板 Q1）**：因创始人/核心高管变动极小，除静态种子外提供「手动添加关键人物」入口（前端表单 → 存 `user_data` 键 `stockinsight_keypersons_override`，按 symbol 合并到种子之上，UI 标「手动录入」），用户可补/改关键人物。
- 挂载：`prototype.html` 在 `management_speech_data.js` 之后加 `<script src="js/key_persons.js"></script>`（数据文件，加载顺序无副作用）。

#### B2.2 抓取脚本（后端，走 SYSTEM_PYTHON 子进程）

- `fetch_key_persons.py`：入参 symbol（或 `--all`），A 股走 `stock_profile_cninfo` 取法人代表 + `stock_management_change_ths` 辅助识别高管姓名池；港股走 `stock_hk_company_profile_em` 取董事长/公司秘书。**输出合并进 `key_persons.js`**（保留 low 置信的静态种子，只补 high 字段，UPSERT 语义）。
- `fetch_exec_remarks.py`：入参 person 列表 + 公司简称。对每个 person 调 `stock_news_em(symbol=<人名>)` 关键词检索 → **人名+公司名共现过滤** → 产出 `{person, title, source, date, url, snippet}`。可选调 `/api/llm` 把多条整理成「言论摘要」（**仅转述归纳，禁止生成当事人原话**；摘要单独标「AI 归纳·非原话」）。
- **两脚本都必须在开头 `os.environ.pop('HTTP_PROXY'...)` 去代理**（见 1.2，否则东财/巨潮不可达）。所有条目带真实 URL/日期，打「新闻提及·原文待核」诚实角标。
- 后端路由：`data_server.py` `do_POST` 新增 `/api/fetch_key_persons`、`/api/fetch_exec_remarks`，照 `_handle_fetch_news_count` 范式用 `subprocess.run` 拉脚本、`timeout` 兜底、异常返回 `{ok:false}`。

#### B2.3 前端渲染改造（`js/panels_sent.js` sentCeleb 卡）

- **停用假样本展示**：`getSentimentData` 第 44 行 `celebrity = base.celebrity_quotes`（含"（示例）"）不再作为展示源；改读 `KEY_PERSONS[symbol]` + 抓取到的 `exec_remarks` + 用户自建关联（见下）。
  - 按拍板 Q4：**保留** `opinion_data.js` 的 `celebrity_quotes` 字段结构，仅**清空 8 只股票的假条目数组**并加注释「改由 key_persons + exec_remarks + 用户录入驱动」，不删除字段（回滚成本低）。
  - 按拍板 Q5：`js/celebrity.js` 的 `getCelebrityQuotesForStock`（用户自录真实言论）作为 sentCeleb 的**附加真实源**，标「用户录入」与新源并列展示，不混用。
- **UI 结构**（sentCeleb 卡内，DOM 顺序不变、仍是第 4 段 `sentCeleb`）：
  1. **关键人物名单**：先展示 `KEY_PERSONS[symbol].persons`（创始人/董事长/CEO/董秘…，含静态种子 + 用户手动增补合并），每人带 roleType 标签 + provenance 角标（high/medium/low 用置信度弱化样式；手动增补条目标「手动录入」）。名单下方提供「+ 添加关键人物」入口（表单：姓名 + 职务，存 user_data 覆盖层）。
  2. **其言论**：展示 `exec_remarks`，每条「标题 + 来源 + 日期 + 东财原文链接 + 『新闻提及·原文待核』角标」。
  3. **空态**：某人无抓到言论 → 显式「暂无抓取到该关键人物的公开言论（可手动录入）」；整股无 key_persons → 「关键人物名单待补充」。**绝不显示假样本。**
- **数据源说明**：更新 `panels_sent.js:794` 的 `src-note`，把"名人言论 取自样本舆论（OPINION_DATA·离线）"改为"关键人物取自公司资料（巨潮/东财）· 言论取自东财新闻检索（真实链接）"。
- **触发方式**：关键人物名单用静态种子**立即渲染**；言论抓取**默认在进入个股时「初始化抓取一次」**（自动对当前股票触发一次 `fetch_exec_remarks`，结果缓存），并提供「刷新言论」手动按钮随时重抓（拍板 Q2）。低曝光/无网络时回退静态种子 + 诚实空态，不卡切股。

### 5.1 验收（工作流 B）

- **B1**：补齐后**所有股票（一视同仁）**展示真实管理层发言，每条带 provenance 角标 + 可点核验链接；缺数据股票统一诚实空态。
- **B2**：
  - 情绪面「名人」卡**不再出现任何"（示例）"字样**（可加 QA 断言：渲染 HTML 不含 `（示例）`）。
  - 全量种子覆盖的股票（一视同仁）显示真实关键人物名单（法人代表/董事长等）+ provenance；手动添加的条目标「手动录入」。
  - 触发抓取后，高曝光人物（王传福/雷军等）显示真实言论条目带链接；低曝光人物显示诚实空态。
  - 断网/代理未去除时，名单仍显示（静态种子），言论区显示「源不可用/网络受限」，页面不崩。
  - 新增 QA：`qa/qa_key_persons.cjs`（纯函数 + 渲染：种子结构校验、空态、无"（示例）"、provenance 角标存在）。

---

## 六、数据流与时序（mermaid）

```mermaid
flowchart TD
    subgraph 前端["前端 (vanilla JS)"]
        SP[panels_sent.js<br/>renderSentimentPanel]
        KP[key_persons.js<br/>静态种子 KEY_PERSONS]
        MS[management_speech_data.js<br/>MANAGEMENT_SPEECHES]
        EV[external_view.js]
    end
    subgraph 后端["后端 (data_server.py, SYSTEM_PYTHON 子进程)"]
        RKP[/api/fetch_key_persons/]
        RER[/api/fetch_exec_remarks/]
        RST[/api/archive/store POST/]
        RDOC[/api/archive/doc GET/]
        LLM[/api/llm 双通道/]
    end
    subgraph 源["公开免费数据源 (去代理后可达)"]
        CN[巨潮 stock_profile_cninfo<br/>→ 法人代表]
        HK[东财 stock_hk_company_profile_em<br/>→ 董事长/公司秘书]
        NEWS[东财 stock_news_em 关键词<br/>→ 人名检索言论]
        DB[(archive.db<br/>documents doc_kind=external)]
    end

    KP -->|立即渲染名单| SP
    MS -->|B1 渲染+provenance| SP
    SP -.按需按钮.-> RKP -->|去代理| CN & HK -->|UPSERT| KP
    SP -.按需按钮.-> RER -->|去代理| NEWS -->|可选归纳| LLM
    RER -->|真实条目带URL| SP
    EV -->|长文≥1500字| RST -->|参数化写入| DB
    EV -->|展开全文 懒加载| RDOC --> DB
    EV -->|短文/归档失败 降级| SP

    classDef degrade fill:#fff3cd,stroke:#d39e00;
    class KP,SP degrade;
```

**诚实降级路径（贯穿全流程）**：源不可达 → 言论区标「源不可用/网络受限」+ 名单回退静态种子；LLM 未配置 → 只展示原始新闻条目不做归纳；归档失败 → 外部观点仅存预览。任何一环失败都不显示假数据、不空白崩溃。

---

## 七、文件改动清单（精确路径，加法原则、最小化）

| 文件 | 类型 | 改动 |
|---|---|---|
| `archive_db.py` | 改 | 加 `KIND_EXTERNAL='external'` 常量 + `upsert_external(...)`（转调 `upsert_document`） |
| `data_server.py` | 改 | `do_POST` 加 3 路由：`/api/archive/store`、`/api/fetch_key_persons`、`/api/fetch_exec_remarks`；对应 3 个 `_handle_*`（照 `_handle_archive`/`_handle_fetch_news_count` 范式） |
| `js/external_view.js` | 改 | 加 `EV_FULLTEXT_MIN`；`digestViaLLM` 长文走 store；`buildExternalView` 加 `fullTextRef`；`evItemHTML` 加"展开全文"懒加载 |
| `js/key_persons.js` | **新增** | 静态种子 `KEY_PERSONS`（覆盖全量 universe，A股/港股/自选一视同仁）+ 结构注释 + 手动增补合并说明 |
| `fetch_key_persons.py` | **新增** | 巨潮/东财港股抓关键人物，去代理，UPSERT 进 key_persons.js |
| `fetch_exec_remarks.py` | **新增** | 东财人名检索 + 公司名共现过滤，去代理，产出言论条目 |
| `js/panels_sent.js` | 改 | `getSentimentData` 停用假 celebrity；`sentCeleb` 卡改渲染 key_persons+exec_remarks；`renderManagementSpeeches` 加 provenance 角标；更新 `src-note` |
| `management_speech_data.js` | 改 | 按全量 universe 补齐缺失股票真实发言（一视同仁） |
| `opinion_data.js` | 改 | 移除/注释 8 只股票的 `celebrity_quotes` 假样本 |
| `prototype.html` | 改 | `management_speech_data.js` 之后加 `<script src="js/key_persons.js"></script>` |
| `styles.css` | 改（极小） | key_persons 名单 + roleType 标签 + 「原文待核」角标样式 |
| `qa/qa_external_view.cjs` | 改 | 加 A-1/A-2/A-3 全文归档用例 |
| `qa/qa_key_persons.cjs` | **新增** | B2 结构/空态/无假样本/provenance 断言 |

> **不动**：`js/panels.js:213 SENT_NAV_ITEMS`（顺序铁律天然满足）、`js/celebrity.js`（名人库独立模块，本次不改其逻辑，仅情绪面停用其在 sentCeleb 的假样本合并——如需保留 `getCelebrityQuotesForStock` 用户自建关联可作为附加真实源，见待拍板 Q5）。

---

## 八、任务拆分（T 编号 + 估时 + 依赖）

> 估时按单人工程师计，含自测；不含 QA/PM 评审往返。

| T | 任务 | 估时 | 依赖 | 优先级 |
|---|---|---|---|---|
| **T6a** | archive_db 加 `upsert_external`；data_server 加 `POST /api/archive/store`（含安全校验 + 200KB 上限） | 3h | — | P0 |
| **T6b** | external_view.js 长文归档 + `fullTextRef` + 展开全文懒加载 + 降级 | 3h | T6a | P0 |
| **T6c** | qa_external_view.cjs 加 A-1/A-2/A-3 | 1.5h | T6b | P0 |
| **B1a** | management_speech_data.js 按全量 universe 补齐缺失股票真实发言（一视同仁） | 2h | — | P1 |
| **B1b** | renderManagementSpeeches 加 provenance 角标 | 1.5h | B1a | P1 |
| **B2a** | key_persons.js 静态种子（全量 universe + 创始人策展 + 手动增补合并） | 3.5h | — | P0 |
| **B2b** | fetch_key_persons.py（去代理 + 巨潮/港股 + UPSERT） | 3h | B2a | P1 |
| **B2c** | fetch_exec_remarks.py（去代理 + 人名检索 + 公司共现过滤 + 可选 LLM 归纳） | 4h | — | P1 |
| **B2d** | data_server 加 `/api/fetch_key_persons`、`/api/fetch_exec_remarks` 路由 | 2h | B2b,B2c | P1 |
| **B2e** | panels_sent.js sentCeleb 卡改造（名单+言论+空态+去假样本）+ opinion_data 清假 + 挂载 key_persons.js | 4h | B2a | P0 |
| **B2f** | styles.css 极小样式 + qa_key_persons.cjs | 2.5h | B2e | P1 |

**关键路径**：T6a→T6b→T6c（P0 归档收尾，约 7.5h）与 B2a→B2e→B2f（P0 名人真实化前端，约 9.5h）可并行。全量约 **32h（≈4 人日）**；若只交 P0（可演示的真实化 + 归档），约 **17h（≈2 人日）**。

---

## 九、诚实降级与风险

| 风险 | 影响 | 缓解 |
|---|---|---|
| **代理环境变量致 akshare 失败** | 抓取全灭（任务书误判为"网络封锁"） | 抓取脚本开头 `os.environ.pop` 去代理（1.2 已验证有效）；仍失败则回退静态种子 + 标「源不可用」 |
| 东财 `stock_individual_info_em` 不稳/不含高管字段 | 无法作 key_persons 主源 | 改用巨潮 `stock_profile_cninfo`（法人代表，稳定）+ 港股 profile；高管/创始人用静态策展种子 |
| 个股新闻按人名过滤 0 命中 | B2 言论抓不到 | 改 `stock_news_em(symbol=人名)` 关键词检索 + 公司共现过滤（实测高命中） |
| 低曝光高管无公开言论 | 部分人空态 | 显式「暂无（可手动录入）」，**不放宽过滤凑数** |
| LLM 归纳被误当"当事人原话" | 数据失真、信任崩塌 | 只做转述归纳、单独标「AI 归纳·非原话」；每条保留原始新闻链接可核 |
| 法人代表 ≠ 董事长（如 002027 杭璇 vs 江南春） | 名单误导 | roleType 精确标注，不混用；创始人另标 low「公开认知·可修正」 |
| 全文归档并发/多用户 | 共享 archive.db 暂态 | T6 阶段进共享单机暂态；多用户化后按 user_id 隔离（memory 已有评估，本期不做） |
| 外部 store 端点被滥用写垃圾 | 库膨胀/注入 | symbol 白名单校验 + 200KB 上限 + 参数化 SQL + 不落磁盘/不执行 shell |

---

## 十、已确认决策（owner 拍板，2026-08-09）

> ⚠️ **铁律重申**：本 PRD 及实现中**不得出现「默认股 / 14 只默认 / EXTRA_STOCKS 特殊对待 / 自选股低人一等」等表述与逻辑**。所有股票一视同仁，唯一区别仅在于**数据源**（港股 `.HK` 走 `stock_hk_company_profile_em`，A股 `.SZ/.SH` 走 `stock_profile_cninfo`），抓回后展示/渲染/计算完全平等。寇豆码/PM 产出文档若含上述区分必须打回重写。

| # | 议题 | 拍板结论 |
|---|---|---|
| 1 | 创始人/高管字段来源 | **可以**用静态策展种子（标 low「公开认知·可修正」）；**新增手动添加**能力（创始人/核心高管变动小，用户可补/改，存 user_data 覆盖层，UI 标「手动录入」）。 |
| 2 | 言论聚合触发方式 | **可以**按需按钮触发；**默认在进入个股时「初始化抓取一次」**（自动触发一次并缓存），并提供「刷新」手动重抓。 |
| 3 | 股票对待原则 | **原则问题**：不区分任何股票，只对港股/A股采用不同数据源。覆盖、种子、抓取、渲染一律一视同仁。 |
| 4 | 假样本处理 | **保留** `opinion_data.js` 的 `celebrity_quotes` 字段结构，清空数组 + 注释「改由 key_persons + exec_remarks + 用户录入驱动」（回滚成本低）。 |
| 5 | 用户自建名人关联 | **保留** `js/celebrity.js` 的 `getCelebrityQuotesForStock` 作为 sentCeleb 附加真实源，标「用户录入」，与新源并列。 |
| 6 | LLM 言论归纳 | **可以**启用，但默认降级：未配 key 仅展示原始条目；启用时摘要强制标「AI 归纳·非原话」并保留原始链接。 |

---

---

*（本 PRD 所有 API 字段、命中率、代理根因均为 2026-08-09 本机实测；如工程实现中源行为变化，以诚实降级为准。）*
