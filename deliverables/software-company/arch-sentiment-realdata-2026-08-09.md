# 架构设计｜情绪面「名人/管理层言论真实化」+ T6 外部观点全文归档

- 版本：v1（架构设计，待评审）
- 日期：2026-08-09
- 架构师：高见远（Gao）
- 依据 PRD：`prd-sentiment-realdata-2026-08-09.md`（已拍板）
- 状态：待 Team Lead / owner 评审，未开发

---

## 〇、设计铁律（不可违反）

1. **一视同仁（文档级红线）**：所有股票平等，唯一允许的区分仅在于**数据源**（港股 `.HK` 走 `stock_hk_company_profile_em`，A股 `.SZ/.SH` 走 `stock_profile_cninfo`）。代码/数据/文案**不得**出现「默认股 / EXTRA_STOCKS 特殊对待 / 自选股低人一等」等表述与逻辑。覆盖、种子、抓取、渲染一律一视同仁。
2. **只用公开免费源**：akshare / 东财 / 巨潮 / 腾讯 / NeoData 免费档 + LLM 免费档（可配收费兜底）。绝不接入收费源、绝不编造。
3. **诚实缺失**：拿不到就标「暂无 / 待补充 / 源不可用 / 原文待核」，绝不近似冒充、绝不空白崩溃。
4. **5MB 配额铁律**：外部文章全文**绝不进 localStorage**，只存 `fullTextRef`（归档库 id）+ ≤1000 字片段；关键人物覆盖层与言论缓存均为小体积。
5. **锚点顺序铁律**：`SENT_NAV_ITEMS` **不改**，`sentExternal` 仍为末项；sentCeleb / sentMgmt / sentExternal 的 DOM 顺序不变。
6. **加法原则**：文件改动清单最小化，不破坏现有功能。

---

## 一、数据模型契约

### 1.1 关键人物登记表 `KEY_PERSONS`（window 全局 + 静态种子 + 合并）

`js/key_persons.js`（新增）导出：

```js
window.KEY_PERSONS = {
  "002594.SZ": {
    updatedAt: "2026-08-09",
    source: "cninfo+manual",          // 数据来源说明（诚实标注）
    persons: [
      {
        name: "王传福",
        role: "创始人 / 董事长 / 总经理",
        roleType: "创始人",            // 见枚举
        provenance: { type: "company_profile", ref: "巨潮公司资料", date: "", url: "", confidence: "high" },
        note: ""
      },
      // ……其他高管
    ]
  },
  // 全量 universe 一视同仁（A股 + 港股 + 自选/自定义），不按来源分层
};
```

- **roleType 枚举**：`创始人 | 董事长 | 总经理/CEO | 法定代表人 | 董秘/公司秘书 | 核心高管`
- **confidence 枚举**：`high`（巨潮/东财结构化字段）| `medium`（公开报道整理）| `low`（公开认知·可修正）
- **静态种子来源分级**（据 PRD 1.2 实测）：
  - 法定代表人/A股 → `stock_profile_cninfo`（high）
  - 董事长/公司秘书/港股 → `stock_hk_company_profile_em`（high）
  - 创始人/总经理/董秘（无免费结构化源）→ **静态策展**，标 `low`「公开认知·可修正」（如 BYD=王传福、小米=雷军、分众=江南春），**不得臆造**；无确知者留空。
- **合并优先级**（读取时）：
  ```
  最终 persons = 静态种子(symbol)  ∪  运行时抓取刷新缓存(stockinsight_keypersons_cache)  ∪  用户手动增补(stockinsight_keypersons_override)
  ```
  - 同名 person 以「高 confidence 覆盖低 confidence」+「手动增补恒优先」合并。
  - 提供纯函数 `getMergedKeyPersons(symbol)`（便于 QA 单测）：返回合并后数组，手动增补条目标 `manual:true`。

### 1.2 言论缓存 `exec_remarks`（运行时抓取结果）

存 user_data 键 `stockinsight_execremarks`：

```js
{
  "002594.SZ": {
    updatedAt: "2026-08-09T15:00:00",
    ttlUntil:  "2026-08-16T15:00:00",   // 缓存时效（默认 7 天）
    remarks: {                          // 按 person 归组
      "王传福": [
        {
          person: "王传福",
          title: "王传福最新发声：…",
          source: "东方财富",
          date: "2026-08-05",
          url: "https://finance.eastmoney.com/...",   // 真实新闻链接
          snippet: "…（新闻正文摘要，非当事人原话）…",
          stance: "看多" | "看空" | "中性" | "无关" | "",   // 可选，LLM/规则轻标
          summary: "",                  // 可选：LLM 多条归纳（标「AI 归纳·非原话」）
          llm: false
        }
      ]
    }
  }
}
```

- **选型理由**：言论按 symbol 缓存（而非 person），因为抓取以「个股 + 其关键人物」为单位触发；按 person 归组便于 UI 在「关键人物名单」下直接挂其言论。
- **失效策略**：`ttlUntil` 到期或用户点「刷新」→ 重新抓取；手动刷新不计 TTL。

### 1.3 管理层发言 `MANAGEMENT_SPEECHES` 增补

`management_speech_data.js` 现状字段 `speaker/title/date/summary/source/query/link` 已足够。增补：
- 可选 `confidence: "medium"`（整理转述性质，统一标 medium）。
- 缺数据的 symbol（全量 universe 内）**不预填**，渲染时走诚实空态（见 §4.2）。

### 1.4 外部观点归档（复用 `archive.db`）

复用 `archive_db.documents` 表，`doc_kind='external'`（新增常量 `KIND_EXTERNAL="external"`）：
- `doc_id`：`external:{sha1(url)[:16]}`（有 URL 天然去重）；手动粘贴无 URL → `external:{symbol}:{ts}`。
- 字段映射：`title`=`title`、`source`=`source`、`source_url`=`source_url`、`text_content`=`text`（≤200KB，超出截断 + `note='truncated'`）、`text_status='ok'`、`symbol`=`symbol`。
- `user_data` 侧 `stockinsight_externalviews`（既有）每条新增 `fullTextRef` 字段（默认 `''`）。

### 1.5 user_data 新增/复用键汇总

| 键 | 用途 | 体积 | 写入方 |
|---|---|---|---|
| `stockinsight_externalviews` | 外部观点（含 `fullTextRef` + ≤1000 字片段） | 小 | external_view.js |
| `stockinsight_keypersons_override` | 用户手动增补关键人物 | 小 | 手动添加 UI |
| `stockinsight_keypersons_cache` | 抓取刷新的高置信人物（可选，持久化刷新结果） | 小 | fetch_key_persons 回调 |
| `stockinsight_execremarks` | 言论缓存（按 symbol） | 中（受 remark 条数上限约束） | fetch_exec_remarks 回调 |

---

## 二、后端接口契约

所有返回均 `{ok:bool, ...}`；失败走 HTTP 200 + `{ok:false, error}`（与既有 `_handle_fetch_*` 一致，不抛 500）。子进程统一 `subprocess.run([_akshare_python(), script, ...], cwd=ROOT, capture_output=True, text=True, timeout=...)`（范式见 `data_server.py:1981`）。

### 2.1 `POST /api/archive/store`（T6 全文归档）

- 入参 JSON：`{ docId?, symbol, title, source, sourceUrl, text }`
- 校验：
  1. `symbol` 命中 universe 或匹配 `^\d{5,6}\.(SZ|SH|HK)$`；
  2. `text` 长度 ≤ 200KB（超出截断，`note='truncated'`）；
  3. 仅接受 JSON，UTF-8 解析；
  4. 参数化 SQL（复用 `upsert_document`，防注入）；不落磁盘文件、不执行 shell。
- 处理：`adb.upsert_document(doc_kind=KIND_EXTERNAL, doc_id=docId or 自动生成, ...)`。
- 返回：`{ok:true, docId}` / `{ok:false, error}`。

### 2.2 `GET /api/archive/doc?id=<docId>`（懒加载展开全文）

- 复用既有 `_handle_archive` 的 `doc` 路由（同一 `documents` 表，`doc_kind='external'` 行同样可查）；返回 `{ok:true, doc:{id,title,source,sourceUrl,textContent,textStatus}}`。
- 前端 external_view 点「展开全文」时调用，注入 `textContent`，不常驻内存/存储。

### 2.3 `POST /api/fetch_key_persons`

- 入参：`{ symbol, all? }`
- 处理器 `_handle_fetch_key_persons`：`all` 模式跑 `fetch_key_persons.py --all`（重写 `key_persons.js`）；单只模式 `[py, script, symbol]` → 解析 stdout JSON `{ok, symbol, persons:[...]}`。
- 失败：`{ok:false, error}`，前端回退静态种子。

### 2.4 `POST /api/fetch_exec_remarks`

- 入参：`{ symbol, persons:[names], company:"公司简称" }`
- 处理器 `_handle_fetch_exec_remarks`：`[py, script, symbol, company]` + persons 经 stdin/argv 传入 → `fetch_exec_remarks.py` 抓取（见 §3.2）→ 解析 stdout JSON `{ok, symbol, remarks:{person:[...]}}`。
- 失败：`{ok:false, error}`，前端标「源不可用」。

---

## 三、抓取流水线（去代理 + 诚实降级）

> **根因修正（必做）**：本机 akshare「东财/巨潮不可达」真实根因 = 系统代理环境变量（`HTTP_PROXY/HTTPS_PROXY=127.0.0.1:7897`），非网络封锁。两个新脚本开头**必须**：
> ```python
> import os
> os.environ.pop("HTTP_PROXY", None); os.environ.pop("HTTPS_PROXY", None)
> # 或 requests.Session(trust_env=False)
> ```
> （是否把此修复铺到现有 `fetch_*.py` 属独立决策，待 owner 拍板，不在本设计范围。）

### 3.1 `fetch_key_persons.py`

- 入参：`symbol`（或 `--all`）。
- 分支（唯一允许的「数据源区分」）：
  - `.HK` → `ak.stock_hk_company_profile_em(symbol)` → 取 `董事长` + `公司秘书`（high）。
  - 其他 → `ak.stock_profile_cninfo(symbol)` → 取 `法人代表`（high）；可选 `ak.stock_management_change_ths` 辅助识别高管姓名池（低优先级）。
- 输出：单只 → stdout JSON `{ok:true, symbol, persons:[...]}`；`--all` → 遍历 `universe.py::load_full_universe()` 全量（**一视同仁**），重写 `js/key_persons.js`。
- 降级：单只失败 → `{ok:false, symbol, error}`；前端回退静态种子。

### 3.2 `fetch_exec_remarks.py`

- 入参：`symbol`、`company`（公司简称）、`persons`（JSON 名单）。
- 算法（PRD 1.2 实测可行路径）：
  ```
  for person in persons:
      rows = ak.stock_news_em(symbol=person)        # 人名即东财站内关键词检索
      filtered = [r for r in rows if person in r.title and company_short in (r.title+r.summary)]
      remarks.append({person, title, source, date, url, snippet})
  ```
- 可选 LLM 归纳：若 `/api/llm` 已配置，对单 person 的多条 `snippet` 调一次 `/api/llm` 生成 `summary`，**仅转述归纳、不生成当事人原话**；返回时 `llm:true` 且前端强制标「AI 归纳·非原话」。
- 降级：某 person 0 命中 → 该 person 返回空列表（诚实「暂无」）；整体 API 失败 → `{ok:false, error}`。

---

## 四、前端组件结构

### 4.1 `sentCeleb` 卡改造（`js/panels_sent.js`）

保留 `id="sentCeleb"`、DOM 顺序不变。内部四区段：

1. **关键人物名单**（基于 `getMergedKeyPersons(symbol)`）
   - 每人：姓名 + `roleType` 标签 + `hxProvTag(provenance)`（high/medium/low 用置信度弱化样式；手动增补条目标「手动录入」）。
   - 名单下方「+ 添加关键人物」按钮 → 模态表单（姓名 / 职务 / roleType 下拉）→ 存 `stockinsight_keypersons_override`，重渲。
2. **言论区**（基于 `stockinsight_execremarks[symbol]`）
   - 按 person 归组，每条：`标题`（链 `url`）+ 来源 + 日期 + 片段 + 「新闻提及·原文待核」角标；若有 `summary` 则另起「AI 归纳·非原话」块（保留原始链接）。
   - 「抓取言论 / 刷新」按钮 → 调 `POST /api/fetch_exec_remarks`。
3. **用户录入区**（基于 `getCelebrityQuotesForStock(symbol)`，拍板 Q5）
   - 现有用户自录真实言论，标「用户录入」，与新源并列展示，不混用。
4. **诚实空态**：无关键人物 → 「关键人物名单待补充」；有名单无言论 → 「暂无抓取到公开言论（可手动录入 / 点抓取）」；整段**绝不显示假样本**。

### 4.2 `sentMgmt` provenance 角标（`renderManagementSpeeches`）

`mgmt-foot` 现有「来源： + 查看详情 ›」改为叠加 `hxProvTag({type:'news', ref:sp.source, date:sp.date, url:mgmtDetailLink(sp), confidence:'medium'})`；保留东财核验链接 `https://so.eastmoney.com/news/s?keyword=<query>`。卡标题 `src-tag` 保留「公开报道整理」+ 一句免责。

### 4.3 外部观点长文归档（`js/external_view.js`）

- 新增 `EV_FULLTEXT_MIN = 1500`。
- `digestViaLLM` 拿到 `text` 后：`< 1500` 字维持现状（仅 `textExcerpt`）；`≥ 1500` 字先 `POST /api/archive/store` → 成功写 `fullTextRef=docId`、仅留 `textExcerpt`（≤1000），失败降级（仅存片段 + 标注「全文归档失败」）。
- `buildExternalView` 增 `fullTextRef` 字段。
- `evItemHTML` 的「原文片段」`<details>` 内，若 `fullTextRef` 非空加「展开全文」按钮 → `GET /api/archive/doc?id=` 懒加载注入；失败提示「全文暂不可用」。

### 4.4 「进入个股初始化抓取一次」（拍板 Q2 触发点）

在 `renderSentimentPanel(s)` 末尾（或独立 `initSentimentRealData(s)`）注入：
```
if (sentCeleb 可见 && !execremarksCache[symbol] 或 已过期) {
    triggerFetchExecRemarks(symbol, persons);   // 异步、非阻塞
}
```
- 用 `stockinsight_execremarks[symbol].ttlUntil` 判新鲜度，**命中缓存不重抓**（避免每次切股打网络）。
- 抓取完成回调后局部重渲 `sentCeleb` 言论区（不整页重渲，避免丢失滚动位置）。
- 手动「刷新」按钮强制忽略 TTL 重抓。

---

## 五、手动添加关键人物

- **入口**：`sentCeleb` 名单区「+ 添加关键人物」按钮 → 模态（姓名 / 职务 / roleType 下拉：创始人·董事长·总经理·法定代表人·董秘·核心高管）。
- **校验**：姓名非空；roleType 必选；confidence 固定 `low`（手动增补属「公开认知·可修正」语义，UI 注明）。
- **存储**：写入 `stockinsight_keypersons_override[symbol]`（经 `data.js` setItem 劫持自动同步服务端）。
- **合并**：`getMergedKeyPersons(symbol)` 中手动增补**恒优先**于种子（同名覆盖），渲染标「手动录入」；支持删除/编辑（覆盖层移除/改值）。

---

## 六、诚实降级矩阵

| 环节 | 失败表现 | 回退源 |
|---|---|---|
| 代理/网络 | 抓取超时或连接失败 | 关键人物回退静态种子；言论区标「源不可用/网络受限」 |
| 东财/巨潮 API 不稳 | 单只 key_persons 失败 | 回退静态种子；标「源不可用」 |
| 个股新闻按人名 0 命中 | 某 person 无言论 | 该 person 显式「暂无（可手动录入）」，**不凑数** |
| LLM 未配置 | 无法归纳 | 仅展示原始新闻条目，无 summary |
| 归档 store 失败 | 外部全文写库失败 | 仅存 `textExcerpt` + 标注「全文归档失败」 |
| 覆盖率缺口（任意股票） | 无管理层/关键人物数据 | 统一诚实空态「暂无/待补充」，不在代码/文案区分股票 |

---

## 七、与既有铁律兼容性

- **5MB 配额**：外部全文不进 localStorage（§1.4）；`keypersons_override`/`execremarks` 均为小/中体积且言论条数设上限（如每 person ≤ 20 条）。✅
- **锚点顺序**：`SENT_NAV_ITEMS` 不改；sentCeleb/sentMgmt/sentExternal DOM 顺序不变。✅
- **免费源红线**：akshare/东财/巨潮/腾讯/NeoData 免费档 + LLM 免费档（可配收费兜底），无收费源。✅
- **加法原则**：改动文件清单见 §八，均为增量，不删既有功能；`opinion_data.js` 仅清空假数组保结构（拍板 Q4）。✅

---

## 八、精确文件改动清单

| 文件 | 类型 | 改动点 |
|---|---|---|
| `archive_db.py` | 改 | 加 `KIND_EXTERNAL="external"`；可选 `upsert_external(...)` 转调 `upsert_document`（doc_kind=external） |
| `data_server.py` | 改 | `do_POST` 加 `/api/archive/store`；`_handle_archive` 的 `doc` 路由确认对 `doc_kind='external'` 返回 `text_content`；加 `/api/fetch_key_persons`、`/api/fetch_exec_remarks` 路由 + 两个 `_handle_*` |
| `js/key_persons.js` | **新增** | 静态种子 `KEY_PERSONS`（全量 universe 一视同仁）+ 结构注释 + `getMergedKeyPersons(symbol)` 合并函数 |
| `fetch_key_persons.py` | **新增** | 去代理；A股→巨潮 / 港股→profile_em；单只 stdout JSON 或 `--all` 重写 key_persons.js |
| `fetch_exec_remarks.py` | **新增** | 去代理；`stock_news_em(人名)` + 公司共现过滤；可选 `/api/llm` 归纳（标非原话） |
| `js/panels_sent.js` | 改 | `sentCeleb` 改造（名单+手动添加+言论区+用户录入+空态）；`renderManagementSpeeches` 加 `hxProvTag`；`src-note` 更新；`initSentimentRealData` 初始化抓取一次触发 |
| `management_speech_data.js` | 改 | 按全量 universe 补齐缺失 symbol 真实发言（一视同仁）+ 加 `confidence:'medium'` |
| `opinion_data.js` | 改 | 清空 8 只 `celebrity_quotes` 假数组 + 注释「改由 key_persons + exec_remarks + 用户录入驱动」，**保留结构** |
| `js/external_view.js` | 改 | `EV_FULLTEXT_MIN`；`digestViaLLM` 长文走 store；`buildExternalView` 加 `fullTextRef`；`evItemHTML` 展开全文懒加载 |
| `prototype.html` | 改 | `management_speech_data.js` 之后加 `<script src="js/key_persons.js"></script>` |
| `app-theme.css` | 改（极小） | 关键人物名单 + roleType 标签 + 「手动录入」「原文待核」「AI 归纳·非原话」角标样式 |
| `qa/qa_external_view.cjs` | 改 | 加 A-1/A-2/A-3 全文归档用例 |
| `qa/qa_key_persons.cjs` | **新增** | 种子结构校验 / 合并优先级 / 空态 / 无「（示例）」/ provenance 角标断言 |

---

## 九、工程任务拆分（引用 PRD T 编号）

| T | 任务 | 估时 | 依赖 | 优先级 |
|---|---|---|---|---|
| **T6a** | archive_db 加 `KIND_EXTERNAL` + `upsert_external`；data_server 加 `POST /api/archive/store` | 3h | — | P0 |
| **T6b** | external_view.js 长文归档 + `fullTextRef` + 展开全文懒加载 + 降级 | 3h | T6a | P0 |
| **T6c** | qa_external_view.cjs 加 A-1/A-2/A-3 | 1.5h | T6b | P0 |
| **B1a** | management_speech_data.js 按全量 universe 补齐缺失 symbol 真实发言（一视同仁）+ `confidence` | 2h | — | P1 |
| **B1b** | renderManagementSpeeches 加 `hxProvTag` 角标 | 1.5h | B1a | P1 |
| **B2a** | key_persons.js 静态种子（全量 universe + 创始人策展 + 手动增补合并 `getMergedKeyPersons`） | 3.5h | — | P0 |
| **B2b** | fetch_key_persons.py（去代理 + 巨潮/港股 + UPSERT/JSON） | 3h | B2a | P1 |
| **B2c** | fetch_exec_remarks.py（去代理 + 人名检索 + 公司共现过滤 + 可选 LLM 归纳） | 4h | — | P1 |
| **B2d** | data_server 加 `/api/fetch_key_persons`、`/api/fetch_exec_remarks` 路由 | 2h | B2b,B2c | P1 |
| **B2e** | panels_sent.js sentCeleb 改造（名单+手动添加+言论区+用户录入+空态）+ opinion_data 清假 + 挂载 key_persons.js + initSentimentRealData 触发 | 4h | B2a | P0 |
| **B2f** | app-theme.css 极小样式 + qa_key_persons.cjs | 2.5h | B2e | P1 |

**关键路径**：T6a→T6b→T6c（P0 归档，~7.5h）与 B2a→B2e→B2f（P0 名人真实化前端，~10h）可并行。全量约 **32h（≈4 人日）**；仅交 P0（可演示真实化 + 归档）约 **17h（≈2 人日）**。

---

## 十、对 PRD 的修正/补充建议（架构视角）

1. **`fetch_key_persons` 单只模式建议返回 JSON 而非重写静态文件**：静态 `key_persons.js` 作为「兜底种子」只手写一次；运行时抓取结果进 user_data 缓存（`stockinsight_keypersons_cache`）+ 手动增补覆盖层，避免每次抓取改写版本化源码文件（也避免 git 冲突）。`--all` 模式才重写种子（用于一次性批量刷新）。
2. **言论缓存按 symbol 而非 person 存**：抓取以「个股 + 其关键人物」为单位，UI 按 person 归组展示即可，避免 person 跨股重复。
3. **`doc_kind` 复用 `documents` 表而非新表**：`text_content` 已为 TEXT，最小改动即可支撑外部全文；`GET /api/archive/doc?id=` 现有路由天然兼容（同源同表），只需确认 `doc_kind='external'` 行能被查到并返回 `text_content`。
4. **初始化抓取一次的触发点选在 `renderSentimentPanel` 末尾而非 `showDetailPane`**：避免与既有双 spy 清理逻辑（见 memory 2026-08-09 五次修复）相互干扰；且只局部重渲 `sentCeleb` 言论区，不整页重渲。

> 以上建议均在 PRD 框架内，不改动拍板结论；若 owner 认可即纳入实现。
