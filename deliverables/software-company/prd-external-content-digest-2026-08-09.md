# PRD｜情绪面「外部观点」— 外链自动提炼

- 版本：v1 draft
- 日期：2026-08-09
- 提出人：寇豆码（Team Lead）
- 状态：待评审，未开发

---

## 一、需求一句话

用户把外部优质内容（财经文章、雪球帖、B站/YouTube 视频、抖音/小红书笔记）的链接粘进情绪面新卡，系统自动抓取正文并用 LLM 提炼要点，形成可检索、可关联个股的观点卡片。

## 二、可行性结论（基于源码实测，非推断）

### 2.1 已具备的地基（可直接复用，无需新建）

| 能力 | 位置 | 实测结论 |
|---|---|---|
| 通用 LLM 网关 | `data_server.py:1966` `_handle_llm` | 支持 system/prompt/json/temperature/max_tokens；带 `_llm_cache` 结果缓存；未配 key 返回 `notConfigured`（HTTP 200，非 500）优雅降级 |
| 前端 LLM 调用范式 | `js/sixgate.js:442` | `fetch('/api/llm', {...})` + `parseLLMJson` + 规则兜底，可整段复制 |
| 「链接 + 观点」数据模型 | `js/report_notes.js:10` | 已有 `{id, link, view, report, author, publishDate, ts}`，含 `rnIsSafeUrl` URL 安全校验（仅 http(s) 渲染为 `<a>`） |
| 大文本存储通道 | `data_server.py:1630` `_handle_archive` + `archive_db` | 全文归档不进 localStorage，规避 5MB 配额溢出 |
| 用户数据持久化 | `/api/save_user_data` + `/api/load_user_data` | 已有双向同步 |
| HTML 解析依赖 | `py-backend/.venv` | requests 2.34.2 + bs4 4.15.0 + lxml 6.1.1 **已安装，零新增依赖** |

### 2.2 唯一真缺口

**通用 URL 正文抓取端点**。现有 `/api/fetch`（`data_server.py:_handle_fetch`）是**股票数据专用**（入参 code/market），不能抓任意网页。

### 2.3 各来源可抓性实测（2026-08-09，本机网络）

| 来源 | HTTP | 正文体积 | og:desc | 判定 |
|---|---|---|---|---|
| 新浪财经 | 200 | 273 KB | 否 | ✅ 可抓 |
| 雪球个股页 | 200 | 110 KB | 否，**无 `<title>`** | ⚠️ 疑似 JS 壳/反爬 |
| 小红书 explore | 200 | 842 KB | 否 | ⚠️ 列表页可达，笔记详情待验 |
| 抖音 discover | 200 | 72 KB | 否，**无 `<title>`** | ❌ JS 壳，服务端不渲染 |
| B站视频页 | 200 | 239 KB | **是** | ✅ 最佳 |

**B站 API 深度实测（重要）**：
- `api.bilibili.com/x/web-interface/view?bvid=` → `code=0`，返回标题/简介/cid，**无需登录**
- `api.bilibili.com/x/player/v2?bvid=&cid=` → `code=0` `message=OK`，**字幕接口无需登录鉴权即可访问**（测试视频本身无字幕故 `subtitles=0`）
- 结论：**B站视频只要 UP 主传了字幕（含 AI 字幕），就能拿到全文**，这是视频类最可行的一条路

**bs4 裸提取效果实测**：新浪财经 78 KB HTML → 5.5 KB 纯文本（压缩比 7.1%），但含大量导航噪音（"新浪财经 | 新浪首页 | 新浪导航"）。
→ **结论：`get_text()` 不够用，必须实现正文密度算法**（按 `<p>` 文本密度选主容器），否则喂给 LLM 的是垃圾。

### 2.4 关于抖音/小红书的诚实结论

用户认为「频率低所以风控压力小」——这个判断**只对了一半**：

- ✅ 对的部分：低频确实大幅降低 IP 封禁风险
- ❌ 不成立的部分：抖音/小红书的主要壁垒是**请求级签名校验**（`a_bogus` / `x-s` / `x-t` 等动态签名参数），**与频率无关**——没有正确签名，单次请求也拿不到内容。且签名算法由前端 JS 混淆生成、平台高频改版。

**因此不承诺自动抓取成功，改为三级降级（见 4.3）。**

---

## 三、产品设计

### 3.1 落点

情绪面新增第 ⑥ 段「外部观点」，段落 id = `sentExternal`。

`js/panels.js:213` `SENT_NAV_ITEMS` 追加一项：

```js
const SENT_NAV_ITEMS = [
  ['sentRadar', '雷达'], ['sentHeat', '热度'], ['sentNews', '新闻'],
  ['sentCeleb', '名人'], ['sentMgmt', '管理层'], ['sentExternal', '外部观点']
];
```

**⚠️ 顺序铁律（2026-08-09 已踩坑）**：该数组顺序必须严格等于 `js/panels_sent.js` 中卡片的真实 DOM 出现顺序，否则顶部锚点菜单高亮错位。新卡必须渲染在 `sentMgmt` 之后。`qa/test_tab_nav_spy.cjs` 的源码级顺序守卫会拦截违规。

### 3.2 数据模型

```
ExternalView = {
  id: string,              // ext_<ts>_<rand>
  url: string,             // 原始链接（rnIsSafeUrl 校验）
  source: string,          // 站点标识 sina|xueqiu|bilibili|youtube|douyin|xhs|generic
  title: string,           // 抓取标题
  author: string,          // 作者/UP主（可空）
  publishDate: string,     // 发布日期（可空）
  digest: {                // LLM 提炼结果
    summary: string,       //   一句话摘要（≤50字）
    points: string[],      //   核心要点 3-5 条
    stance: string,        //   倾向：看多|看空|中性|无关
    stanceReason: string,  //   倾向依据（一句话）
    mentionedSymbols: []   //   提及的股票代码（与 universe 交集）
  },
  extractMode: string,     // auto_html | auto_subtitle | auto_meta | manual_paste
  fullTextRef: string,     // 归档仓引用 key（全文不进 localStorage）
  symbol: string|null,     // 关联个股（可空 = 大势类）
  ts: number
}
```

**存储分工**：
- 摘要（`digest` 等，约 1 KB/条）→ `user_data` 走 `/api/save_user_data`
- 全文（可能 50 KB+）→ 归档仓 `archive_db`，只存 `fullTextRef`
- 理由：避免重蹈 `user_data.json` 5 MB 配额溢出覆辙

### 3.3 交互流程

1. 输入框粘链接 → 点「提炼」
2. 后端抓取（带 loading，超时 20s）
3. 抓取成功 → LLM 提炼 → 卡片渲染
4. 抓取失败 → 弹出「手动粘贴正文」textarea → 用户粘 → 照常 LLM 提炼
5. LLM 未配置 → 降级为「只存链接 + 标题 + 原文」，提示可稍后补提炼

---

## 四、技术方案

### 4.1 后端新增：`POST /api/extract_url`

在 `data_server.py` `do_POST` 分发中追加分支（参照 `:1555` 现有写法）。

入参：`{ url: string, manualText?: string }`
出参：`{ ok, source, title, author, publishDate, text, extractMode, error?, needManual? }`

**站点适配器分派**（按 host 路由）：

| 适配器 | 策略 |
|---|---|
| `bilibili` | ① `view` API 取标题/简介/cid ② `player/v2` 取字幕列表 ③ 拉字幕 JSON 拼全文 ④ 无字幕则降级到简介 |
| `youtube` | timedtext 公开字幕接口，同上降级 |
| `douyin` / `xhs` | 尽力抓 og:meta；失败返回 `needManual: true` |
| `generic` | 正文密度算法（见 4.2） |

### 4.2 正文提取算法（关键，实测 bs4 裸提取不合格）

不引入新依赖，自实现简化 readability：

1. 移除 `script/style/nav/footer/header/aside/form/iframe`
2. 遍历候选容器（`article`、`main`、`div`），计算得分 = `Σ(段落文本长度) / (链接文本长度 + 1)`
3. 取最高分容器为正文
4. 段落级清洗：丢弃长度 < 20 且不含标点的行（导航残留）
5. 截断至 20000 字（LLM token 成本控制）

**验收基线**：新浪财经样本页，导航噪音行数需从当前 100% 降至 < 10%。

### 4.3 三级降级（诚实原则）

| 级别 | 触发 | 行为 |
|---|---|---|
| L1 auto | 抓取成功且正文 > 200 字 | 直接提炼，标 `auto_html`/`auto_subtitle` |
| L2 meta | 仅拿到 og:title/og:description | 用 meta 提炼，卡片标注「仅摘要信息，未取到全文」 |
| L3 manual | 抓取失败/正文过短 | 弹手动粘贴框，标 `manual_paste` |

**红线**：任何级别都**不得编造内容**。抓不到就诚实标注，与项目「整体化数据铁律」一致。

### 4.4 LLM 配置

`.env` 现有变量仅 `PY_PORT` / `PORT` / `CODEBUDDY_API_KEY`，**无 `LLM_API_KEY`** → 当前六关 AI 解读一直在跑规则兜底。

需新增三个变量（代码零改动，`_handle_llm` 已读这三个）：

```
LLM_API_KEY=<免费额度模型的 key>
LLM_BASE_URL=<OpenAI 兼容端点>
LLM_MODEL=<模型名>
```

**符合项目「只用免费公开源」红线的候选**：智谱 GLM-4-Flash（完全免费）、DeepSeek / Kimi（有免费额度）。均为 OpenAI 兼容格式，无需改 `call_llm`。

---

## 五、任务拆解

| 任务 | 内容 | 产出文件 | 人天 |
|---|---|---|---|
| T1 | `/api/extract_url` 端点 + 正文密度算法 + generic 适配器 | `data_server.py`、新建 `url_extract.py` | 1.5 |
| T2 | B站/YouTube 字幕适配器 | `url_extract.py` | 1.0 |
| T3 | 抖音/小红书尽力抓 + `needManual` 兜底 | `url_extract.py` | 0.5 |
| T4 | LLM 提炼 prompt + JSON schema + 解析 | 新建 `js/external_view.js` | 0.5 |
| T5 | 情绪面 `sentExternal` 卡 UI（输入/列表/删除/手动粘贴） | `js/panels_sent.js`、`js/panels.js`、`styles.css` | 1.0 |
| T6 | 存储：归档仓存全文 + user_data 存摘要 | `archive_db.py`、`js/external_view.js` | 0.5 |
| T7 | QA 回归（含锚点顺序守卫、降级路径、XSS 转义） | 新建 `qa/qa_external_view.cjs` | 1.0 |

**合计 6.0 人天**（MVP 仅 T1+T4+T5+T7 = 4.0 人天，先跑通网页文章链路）

---

## 六、验收标准

1. 粘贴一条新浪财经文章链接 → 20s 内出卡片，含摘要 + 3-5 条要点 + 倾向标注
2. 粘贴 B站带字幕视频链接 → 基于字幕全文提炼（非仅标题简介）
3. 粘贴抖音链接 → 抓取失败时弹手动粘贴框，粘正文后照常提炼
4. LLM 未配置 → 卡片仍能保存链接与标题，提示「AI 提炼暂不可用」，不报错不白屏
5. 情绪面顶部锚点菜单出现 ⑥「外部观点」，点击跳转正确、滚动高亮跟随
6. 存 20 条外部观点后 `user_data.json` 增量 < 50 KB（全文在归档仓）
7. 恶意 URL（`javascript:`）与正文中的 `<script>` 均被转义，无 XSS
8. `qa/qa_external_view.cjs` 全绿；`qa/test_tab_nav_spy.cjs` 顺序守卫不报红

## 七、约束与禁止动作

**不变量**
- 不改动现有五面板任何既有功能（加法原则）
- 不引入新 Python 依赖（requests/bs4/lxml 已足够）
- 不引入前端构建工具，保持 no-build 原生多文件
- 红涨绿跌语义色不动

**禁止**
- ❌ 抓不到内容时用 LLM「脑补」摘要 —— 必须诚实降级
- ❌ 全文写入 localStorage —— 必走归档仓
- ❌ 为提高抓取成功率接入任何收费抓取服务（违反数据源红线）
- ❌ 对抖音/小红书做签名逆向 —— 维护成本不可控，且有合规风险
- ❌ 在 `SENT_NAV_ITEMS` 中把新项插到非 DOM 对应位置

## 八、风险

| 风险 | 等级 | 缓解 |
|---|---|---|
| 抖音/小红书签名壁垒，自动抓大概率失败 | 高 | 产品层面明确为「手动粘贴兜底」，不承诺自动 |
| 正文密度算法对非常规站点失效 | 中 | L2/L3 降级 + 用户可手动粘 |
| 免费 LLM 额度耗尽或限流 | 中 | 已有 `_llm_cache` 缓存；失败降级为「仅存链接」 |
| 雪球等站点返回 JS 壳（实测无 title） | 中 | 归入 L2/L3 降级路径 |
| 版权与合规 | 中 | 仅本地个人使用、存原始链接可溯源、不二次分发 |
| 长文 token 成本 | 低 | 正文截断 20000 字 + 缓存 |

## 九、待确认

1. LLM 具体选哪家（智谱 GLM-4-Flash 免费额度最省心），需用户自行申请 key 填入 `.env`
2. 是否先做 MVP（仅网页文章，4 人天）再迭代视频
3. 外部观点是否需要与个股强绑定（当前设计 `symbol` 可空，支持大势类）
