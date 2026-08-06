# StockInsight 整体化数据开发检查清单（四步骨架 · Review 三项硬规则 · 落地流程）

> 状态：规范（可执行）｜作者：寇豆码（工程师）｜日期：2026-08-05
> 配套方案：[`docs/stockinsight-holistic-data-plan.md`](./stockinsight-holistic-data-plan.md)（设计依据 · 任务分解 · 模块台账）
> 落地范本：`js/business_structure.js` → `bsgRenderDriver()`（T02 试点，实测研报利用率 8% → 58%）

---

## 0. 适用范围与前置

### 0.1 适用对象

| 场景 | 是否适用本清单 |
|---|---|
| 新增「分析 / 判断 / 结论」类渲染块（个股维度） | ✅ **必须**按第 A 节四步骨架落地 |
| 改造存量渲染块（台账中标「待改造」的模块） | ✅ 必须，改到哪一块按哪一块 |
| 纯展示型 UI（列表、导航、弹层、快捷键） | ⭕ 只需过第 B 节第 3 条（静默降级） |
| 抓取脚本 `fetch_*.py` 及其产出数据文件 | ❌ 不适用（方案 1.2 明确不改动） |
| 宏观 / 市场级模块（`macro.js` / `policy.js` 等） | ⚠️ 部分适用：`hxFacts` 目前**仅个股维度**，宏观级事实包尚未建设，先只对齐空态口径 |

### 0.2 三层地基 API 速查（写代码前先扫一眼）

三个地基文件在 `prototype.html` 中的加载序为 `data_holistic.js` → `analysis.js` → `provenance_ui.js`（第 76-78 行），任何消费方必须排在其后。

**L0 `js/data_holistic.js`（整体化数据层 · 只管取数与信封）**

| API | 签名 | 说明 |
|---|---|---|
| `hxFacts` | `hxFacts(symbol)` | 个股事实包，**惰性构建 + 缓存**。含 `base / segments / quarters / reports / news / roe / holders / user` |
| `hxCompleteness` | `hxCompleteness(facts)` | 完整性评估 `{level:'full'/'partial'/'empty', present, missing, ratio}` |
| `hxStageGuard` | `hxStageGuard(facts, requiredSources)` | 门禁判定 `{ok, missing}`，**不产 HTML** |
| `hxInvalidate` | `hxInvalidate(symbol)` | 缓存失效（行情刷新 / 笔记写入 / 切股时调用） |
| `hxFact` / `hxSrc` | `hxFact(value, source)` / `hxSrc(type, ref, date, url, confidence)` | 构造事实信封与来源 |
| `hxValueOf` / `hxHasValue` | `hxValueOf(fact)` | 信封拆包（传裸值时原样返回） |
| `hxTrendPointsOf` | `hxTrendPointsOf(report)` | 由研报原文抽取趋势点序列（**L0 取数层产出**，供 L3 叙事 / 图表消费；**不在 `analysis.js`**） |
| `HX_KEY_LABEL` | 常量表 | 源类中文名，空态文案统一口径（`reports`→「机构研报」…） |

**事实信封结构（全站唯一形态）**

```js
{ value: <任意值>, source: { type, ref, date, url, confidence } }
// type: 'financial_report' | 'research' | 'news' | 'market' | 'derived' | 'user'
// confidence: 'high' | 'mid' | 'low'（缺省视为 high）
```

**L2/L3 `js/analysis.js`（共享分析层 · 只读 facts，产出带 `basedOn` 的结论）**

| API | 签名 | 产出 |
|---|---|---|
| `hxTrendOf` | `hxTrendOf(facts, metric, opts)` | `{available, label, latest, latestLabel, direction, streak, span, basedOn}` |
| `hxDerive` | `hxDerive(facts, key)` | 事实信封 `{value, source}`；`key ∈ roe / revenue_yoy / profit_yoy / top_segment_ratio / blended_margin` |
| `hxNewsSentiment` | `hxNewsSentiment(facts)` | **只讲关注度 / 热度趋势，不做利好利空定性**，`confidence:'low'` |
| `hxSynthesizeRisks` | `hxSynthesizeRisks(facts, {window, minWeight})` | `[{text, weight, stale, basedOn}]`，多研报归一 → 去重 → 计次 → 排序 |
| `hxSummarizeDrivers` | `hxSummarizeDrivers(facts, {maxResearch})` | `[{route, routeLabel, text, basedOn}]`，研报 / 财报 / 新闻三路合成 |
| `hxConclusion` | `hxConclusion(text, kind, basedOn, extra)` | 结论对象构造器，**`basedOn` 为空即视为无源** |
| `hxCleanNarrative` | `hxCleanNarrative(text, maxLen)` | 研报原文清洗（去 markdown 残渣 / 截断） |

**L1 `js/provenance_ui.js`（来源标注渲染层 · 只管出 HTML）**

| API | 签名 | 产出 |
|---|---|---|
| `hxProvTag` | `hxProvTag(source, opts)` | 单来源 chip；`opts.prefix` 可定制前缀 |
| `hxProvTags` | `hxProvTags(basedOn, maxVisible)` | 多来源折叠 chip「高盛 等2份 ▾」 |
| `hxRenderGap` | `hxRenderGap(missing, opts)` | **统一空态**「数据待补充（缺：XXX）」，`opts.note` 附加说明 |
| `hxRenderStageGuard` | `hxRenderStageGuard(facts, requiredSources, opts)` | `{ok, missing, html}`，门禁 + 现成 HTML |
| `hxRenderCompleteness` | `hxRenderCompleteness(completeness)` | 完整性徽标 |
| `hxIsProvEnabled` / `hxSetProvEnabled` | — | 全局开关，localStorage 键 `stockinsight_provenance`，**默认开** |
| `hxEsc` | `hxEsc(v)` | 转义（与 `bsgEsc` / `noteEscape` 同口径） |

---

## A. 四步骨架模板

### A.1 骨架总览

```
第①步  取全量事实 + 完整性守卫   hxFacts(symbol) → hxRenderStageGuard
              ↓  缺口先亮出来，但不 return —— 已有的部分照常展示
第②步  原样展示（不加工）        有什么显示什么，逐条挂 hxProvTag(f.source)
              ↓
第③步  派生指标（本地计算）      hxDerive / hxTrendOf，结果挂 hxProvTags(tr.basedOn)
              ↓
第④步  叙事结论（整体合成）      hxSynthesizeRisks / hxSummarizeDrivers / hxNewsSentiment
                                每条结论后跟 hxProvTags(c.basedOn)，basedOn 空则不输出
```

**四步不可跳级、不可换序**。理由见方案 4.1「处理次序纪律化」：先知道缺什么，再展示已有的，再算派生的，最后才允许说判断性的话。

### A.2 可直接复制的骨架代码

> 复制后把 `xxx` 换成你的模块前缀（如 `bsg` / `r2` / `fund`），把 `XXX_SOURCES` 换成你真正依赖的源类。
> 全文遵守项目铁律：纯 vanilla、全局 `function` 声明、`typeof` 显式探针、所有动态文本先转义。

```js
// ============= 【模块名】（四步骨架） =============
// 数据来源：hxFacts(symbol) 全量事实包
// 四步骨架：① 完整性守卫 → ② 原样展示 → ③ 派生指标 → ④ 叙事结论
// 每条结论必须携带 basedOn，无源结论不输出；任一源缺失走 hxRenderGap，绝不静默消失。

// —— 本区块声明依赖的源类（第①步守卫用）——
const XXX_SOURCES = ['reports', 'quarters'];   // 按实际依赖填，别多填也别漏填

// ---------- L1 桥接：地基缺席时静默降级，不影响主流程 ----------

function xxxProv(basedOn) {                     // 多来源折叠 chip
  if (typeof hxProvTags !== 'function') return '';
  return hxProvTags(basedOn);
}

function xxxProvOne(source, prefix) {           // 单来源 chip
  if (typeof hxProvTag !== 'function') return '';
  return hxProvTag(source, { prefix: (prefix == null ? '来源：' : prefix) });
}

function xxxGap(missing, note) {                // 统一「数据待补充」空态
  if (typeof hxRenderGap === 'function') return hxRenderGap(missing, note ? { note: note } : null);
  return '';                                    // 兜底也只返回空，不许自造别的文案
}

function xxxUnwrap(fact) {                      // 事实信封拆包
  if (typeof hxValueOf === 'function') return hxValueOf(fact);
  return (fact && typeof fact === 'object' && 'value' in fact) ? fact.value : fact;
}

function xxxEsc(v) {                             // 模块内自有转义，不依赖 L1 hxEsc
  if (typeof hxEsc === 'function') return hxEsc(v);   // L1 在场时复用其实现（与 bsgEsc / noteEscape 同口径）
  // L1 缺席时兜底实现，保证 XSS 基线、绝不抛错（呼应范本 business_structure.js 用 bsgEsc 的路子）
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// ---------- 第②步：原样展示（源数据口径，逐条注明来源） ----------

function xxxRenderRaw(facts) {
  const h = '<div class="xxx-h">机构研报（原始口径）</div>';
  const list = Array.isArray(facts.reports) ? facts.reports : [];
  // 空态：明说缺什么，不写「暂无数据」
  if (!list.length) return '<div class="xxx-block">' + h + xxxGap(['reports']) + '</div>';

  const rows = list.slice(0, 4).map(function (f) {
    const r = xxxUnwrap(f) || {};
    // 只做「取字段 + 转义 + 截断」，不做判断、不做加工
    return '<li class="xxx-raw">' +
      '<span class="xxx-raw-t">' + xxxEsc(r.title || r.institution || '未署名') + '</span>' +
      xxxProvOne(f.source) +                    // ← 逐条来源，不是整块一行
      '</li>';
  }).join('');

  const rest = list.length - Math.min(list.length, 4);
  const more = rest > 0 ? '<div class="xxx-more">另有 ' + rest + ' 份已纳入下方合成</div>' : '';
  return '<div class="xxx-block">' + h + '<ul class="xxx-raw-list">' + rows + '</ul>' + more + '</div>';
}

// ---------- 第③步：派生指标（本地计算，口径收口到 L2） ----------

function xxxRenderDerived(facts) {
  const h = '<div class="xxx-h">派生指标（本地计算）</div>';
  if (typeof hxTrendOf !== 'function') return '';
  if (!Array.isArray(facts.quarters) || !facts.quarters.length) {
    return '<div class="xxx-block">' + h + xxxGap(['quarters']) + '</div>';
  }

  const metrics = ['revenue', 'profit'];
  const rows = [];
  for (let i = 0; i < metrics.length; i++) {
    const tr = hxTrendOf(facts, metrics[i]);    // ← 禁止自己写同比/趋势推导
    if (!tr || !tr.available) continue;         // 算不出就不输出，不填占位数字
    rows.push('<li class="xxx-metric">' +
      '<span class="xxx-m-k">' + xxxEsc(tr.label) + '同比</span>' +
      '<span class="xxx-m-v">' + xxxEsc(tr.latest === null ? '—' : String(tr.latest)) + '</span>' +
      '<span class="xxx-m-x">' + xxxEsc(tr.latestLabel || '') + '</span>' +
      xxxProv(tr.basedOn) +                     // ← 派生也要挂来源（type:'derived'）
      '</li>');
  }
  if (!rows.length) {
    return '<div class="xxx-block">' + h + xxxGap(['quarters'], '季报缺少同比字段，无法计算趋势') + '</div>';
  }
  return '<div class="xxx-block">' + h + '<ul class="xxx-metric-list">' + rows.join('') + '</ul></div>';
}

// ---------- 第④步：叙事结论（整体合成，逐条 provenance） ----------

function xxxRenderConclusion(facts) {
  const h = '<div class="xxx-h">关注风险 / 特点（多研报合成）</div>';
  if (typeof hxSynthesizeRisks !== 'function') return '';
  const list = hxSynthesizeRisks(facts, { window: '12m', minWeight: 1 });
  if (!list.length) {
    // 全空 → 固定空态。绝不 push「未见显著风险」这类无源兜底句
    return '<div class="xxx-block">' + h + xxxGap(['riskPoints']) + '</div>';
  }
  const items = list.slice(0, 12).map(function (c) {
    if (!c.basedOn || !c.basedOn.length) return '';   // ← 无源结论直接丢弃
    return '<li>' +
      '<span class="xxx-c-t">' + xxxEsc(c.text) + '</span>' +
      '<span class="xxx-c-w">提及 ' + (c.weight || 1) + ' 次</span>' +
      xxxProv(c.basedOn) +
      '</li>';
  }).join('');
  return '<div class="xxx-block">' + h + '<ul class="xxx-c-list">' + items + '</ul></div>';
}

// ---------- 主体：四步编排 ----------

function xxxRender(symbol) {
  const head = '<div class="xxx-sub-h">【模块名】</div>';

  // 依赖守卫：L0 未加载 → 回退旧版渲染或返回空，绝不白屏、绝不抛错
  if (typeof hxFacts !== 'function') return xxxRenderLegacy(symbol);
  let facts = null;
  try { facts = hxFacts(symbol); } catch (e) { facts = null; }
  if (!facts) return xxxRenderLegacy(symbol);

  const body = [];

  // ① 完整性守卫：缺口先亮出来，但**不 return** —— 已有的部分仍要展示
  if (typeof hxRenderStageGuard === 'function') {
    const guard = hxRenderStageGuard(facts, XXX_SOURCES, { note: '以下各分块会逐项标明缺口' });
    if (!guard.ok && guard.html) body.push(guard.html);
  }
  if (typeof hxCompleteness === 'function' && typeof hxRenderCompleteness === 'function') {
    const badge = hxRenderCompleteness(hxCompleteness(facts));
    if (badge) body.push('<div class="xxx-badge">' + badge + '</div>');
  }

  // ② → ③ → ④ 严格按序，不可换序
  body.push(xxxRenderRaw(facts));
  body.push(xxxRenderDerived(facts));
  body.push(xxxRenderConclusion(facts));

  const inner = body.filter(function (x) { return !!x; }).join('');
  return '<div class="xxx-section">' + head +
    (inner || '<div class="xxx-empty-sm">暂无可展示内容</div>') + '</div>';
}

// ---------- 降级路径：地基缺席时保持改造前行为，不白屏 ----------

function xxxRenderLegacy(symbol) {
  return '<div class="xxx-section"><div class="xxx-sub-h">【模块名】</div>' +
    '<div class="xxx-empty-sm">数据层未就绪</div></div>';
}
```

> **替换与命名说明**：`xxx` 前缀与 `XXX_SOURCES` 常量名均为占位。范本 `js/business_structure.js` 实际用 `BSG_DRIVER_SOURCES`（同一文件可有多个区块、各自独立 `SOURCES` 常量），请按实际区块命名，不必机械拼成 `BSG_SOURCES`。转义统一走本骨架的 `xxxEsc` 桥接封装（见上方「L1 桥接」段），**不要裸调 `hxEsc`**——`hxEsc` 定义在 L1 `provenance_ui.js`，L1 缺席时裸调会抛 `ReferenceError`；`xxxEsc` 内部已做 `typeof` 探针 + 兜底实现，L1 缺席也不抛错。

### A.3 每一步的「该做 / 不该做」

#### 第①步 · 取全量事实 + 完整性守卫

| ✅ 该做 | ❌ 不该做 |
|---|---|
| 一律 `hxFacts(symbol)` 拿全量，一次拿够 | ❌ 直接读 `RESEARCH_REPORTS[sym]` / `QUARTERLY_FINANCIALS` 等全局 |
| `XXX_SOURCES` 只列**真正依赖**的源类 | ❌ 把所有源类都列进去（导致常年 `partial`，守卫失去意义） |
| `typeof hxFacts !== 'function'` 探针 + `try/catch` | ❌ 假定加载序一定正确（新增 `<script>` 位置可能被他人调整） |
| 守卫不通过时**继续渲染已有部分** | ❌ `if (!guard.ok) return '';` —— 一个源缺失就整块消失 |
| 缺口用 `hxRenderStageGuard` 出 HTML | ❌ 自己拼「暂无数据」 |

#### 第②步 · 原样展示

| ✅ 该做 | ❌ 不该做 |
|---|---|
| 有什么显示什么：条数 / 机构数 / 日期区间 / 明细行 | ❌ 只取 `list[0]` 一条就代表全部（这正是 T02 改掉的 8% 利用率病根） |
| 只做「取字段 → `hxEsc` 转义 → 截断」 | ❌ 在这一步下判断（「表现优异」「风险可控」） |
| 每一行挂 `hxProvTag(f.source)` | ❌ 整块只写一行「来源研报：华泰 · 26Q1」 |
| 展示不下的部分明说「另有 N 份已纳入下方合成」 | ❌ 悄悄丢弃剩余数据，用户不知道系统看没看 |
| 字段缺失显式标「评级未披露」 | ❌ 用 `—` / `0` / `N/A` 冒充有值 |

#### 第③步 · 派生指标

| ✅ 该做 | ❌ 不该做 |
|---|---|
| 口径统一走 `hxDerive(facts,'roe')` / `hxTrendOf` | ❌ 本模块内再写一遍 `pb / pe * 100`（T04 收口的正是这个双口径） |
| `tr.available === false` 时不输出该行 | ❌ 算不出就填 `0` 或 `--` 占位 |
| 派生值同样挂 `hxProvTags(tr.basedOn)` | ❌ 认为「本地算的就不用标来源」——派生源 `type:'derived'` 也是来源 |
| 需要新口径时**加到 `analysis.js`**，不落在渲染层 | ❌ 在渲染函数里现算现用，下次别人又算一遍 |
| 代理值（如 PB/PE 反推 ROE）必须带 `confidence:'low'` | ❌ 把代理值和年报真值混在同一列不作区分 |

#### 第④步 · 叙事结论

| ✅ 该做 | ❌ 不该做 |
|---|---|
| 结论一律由 L2 合成函数产出 | ❌ 在渲染层用 `if/else` 拼判断句 |
| 渲染前检查 `c.basedOn && c.basedOn.length` | ❌ 输出没有 `basedOn` 的句子 |
| 全空 → `hxRenderGap(['riskPoints'])` | ❌ `risks.push('未见显著结构性风险…')` 这类无源兜底 |
| 新闻路措辞限定「关注度 / 热度」，标低置信 | ❌ 由报道量推「利好 / 利空」（`NEWS_COUNT` 无极性字段） |
| 明示未覆盖路径：「未覆盖路径：新闻关注度（对应来源暂缺）」 | ❌ 三路只出一路，却不说另外两路为什么没有 |
| 结论排序按「被提及次数 × 时效」 | ❌ 按数组原序输出，共识风险沉底 |

---

## B. Code Review 检查清单（三项硬规则）

> **三条都是「一票否决」项**：Review 时逐条跑命令，有命中就必须逐个解释或修复，不允许「下次再说」。
> 全部命令在 Git Bash（项目默认 shell）下实测通过，工作目录为仓库根目录 `D:\WorkBuddy\StockInsight`。

### B.0 前置：定义扫描范围 `HX_SRC`

`js/` 下有 9 个由抓取脚本自动生成的数据文件（研报原文、新闻标题等），里面天然含大量「表现优异」「风险可控」之类的**机构原文**，不属于我们写的结论，必须先排除，否则误报刷屏。

```bash
# 只扫描逻辑文件，排除自动生成的数据文件（实测：48 个 → 39 个）
HX_SRC=$(ls js/*.js | grep -vE "(research_reports|news_count|quarterly_financials|margin_data|market_margin_data|roe_history|live_financials|fundamental_live|data_meta)\.js$")
echo "逻辑文件数: $(echo "$HX_SRC" | wc -l)"
```

实测输出：

```
逻辑文件数: 39
```

---

### B.1 规则一 · 无源结论（禁止渲染没有数据来源支撑的判断性文案）

**规则描述**
凡是「判断 / 评价 / 结论 / 风险提示」类文案，必须由 L2 合成函数产出并携带非空 `basedOn`（或单条 `source`），渲染时逐条跟 `hxProvTag` / `hxProvTags`。`basedOn` 为空的条目**直接不输出**，而不是输出后不标来源，更不是编一句兜底话填坑。

**检测方法 A —— 整参数为单个字面量的 `push`（无源兜底句的典型形态）**

```bash
grep -nE "\.push\(\s*(['\"])[^'\"+]*\1\s*\)" $HX_SRC
```

实测输出摘要（35 行命中，需人工判定；下列为**真命中**样本）：

```
js/panels_fund.js:677:    if (v && v.text === '便宜') hl.push('估值处于六关安全边际「便宜」区，价格相对内在价值有缓冲。');
js/panels_fund.js:678:    else if (v && v.text === '偏贵') rk.push('估值偏贵，六关安全边际显示价格已不便宜，注意追高。');
```

其余命中为**假阳性**，判定口径如下（Review 时按此过滤，不必逐条追）：

| 假阳性形态 | 样本 | 为什么放行 |
|---|---|---|
| 推的是**源类 key**，不是结论 | `js/business_structure.js:435  miss.push('reports')` | 供 `hxRenderGap` 用的缺口键名 |
| 推的是**未覆盖路径名** | `js/business_structure.js:453  lack.push('研报观点')` | 正是「明示缺什么」，符合规则三 |
| 推的是**降级原因**（说明为什么算不出） | `js/panels_tech.js:986  res.reasons.push('未接入成交量（price_history.vols 缺失）→ 量比降级「—」')` | 属于诚实标注，不是结论 |
| 推的是**数据自检项** | `js/sidebar.js:96  issues.push('缺少价格数据')` | 数据质量检查，不面向投资判断 |
| 推的是**Markdown 导出模板** | `js/research_track.js:929  lines.push("# 研报原文备份")` | 文件模板，非页面结论 |

**检测方法 B —— 结论型措辞硬编码**

```bash
grep -nE "['\"][^'\"]{0,30}(未见|整体稳健|风险可控|表现优异|基本面良好|无明显)[^'\"]{0,30}['\"]" $HX_SRC
```

实测输出（2 行，均为可解释项）：

```
js/panels_tech.js:543:  let macdDir = 'neutral', macdNote = 'MACD 无明显交叉';
js/research2.js:334:  else archetype = '多元业务组合型（无明显单一主业）';
```

> 判定：两条均由 K 线 / 分部数据实算得出（`macdNote` 由 MACD 序列判定、`archetype` 由分部占比判定），属「有源但来源标注缺失」，记入台账待办，不属新增违规。**新代码若命中此模式，一律要求补 `basedOn`。**

**检测方法 C —— 拼接型无源结论（`'文本' + 变量 + '文本'` 形式 push）**

B.1-A 的正则用了 `[^'\"+]*`，把含 `+` 拼接的 push 全部排除，因此对「拼接型无源结论」存在盲区（QA 实测 `panels_fund.js` 此类约 11+ 条未被覆盖）。补一条检测式抓 `xxx.push('文案' + 变量 + '文案')` 形态：

```bash
grep -nE "\.push\(\s*['\"][^'\"]*['\"]\s*\+" $HX_SRC
```

实测（2026-08-05 全站扫描，30 行命中；判定口径见下）：

```
js/panels_fund.js:684-692, 695-696   亮点/风险块拼接型结论（11 处）
js/panels_fund.js:1158-1163          「盈利与质量」卡片 notes 块拼接型结论（6 处）
js/analysis.js:382-384              报道量描述（由真实 d7/d30/d90 拼接，有源，放行）
js/panels_tech.js:943               降级原因说明（诚实标注，放行）
js/provenance_ui.js:138             chip 标签拼接（非结论，放行）
js/research_track.js:931-942       研报原文 Markdown 导出模板（非页面结论，放行）
```

> **真命中**：`panels_fund.js` 共 **17** 处拼接型无源结论（均缺 `basedOn` / `source`），叠加 B.1-A 已覆盖的 `panels_fund.js:677-678` 字面量 2 处，**该文件规则一真命中合计 19 处**，记入 §12.4 `panels_fund` 待办①（均为 T05 前存量，只记台账、不改代码）。其余 13 处为已解释假阳性（数据描述 / 降级说明 / 导出模板 / chip 标签）。
> ⚠️ 全站其余已改造模块（business_structure / research2 / research_track / sixgate / intrinsic / panels_sent）拼接型检测式为 0 真命中。

**违规示例（T03 已删除的真实代码）**

```js
// ❌ js/research2.js · r2BizNarrative（T03 提交 ddf3fea 前）
const risks = pickRisksFromLatestReport(sym);
if (risks.length === 0) risks.push('未见显著结构性风险，经营与竞争格局相对稳定');   // ← 凭空造结论
return risks.map(function (r) { return '<li>' + esc(r) + '</li>'; }).join('');      // ← 一个来源都没有
```

**正确写法（T03 改造后的形态）**

```js
// ✅ 结论由 L2 合成，逐条带 basedOn；全空走统一空态
const risks = hxSynthesizeRisks(facts, { window: '12m', minWeight: 1 });
if (!risks.length) return hxRenderGap(['riskPoints']);          // 缺就说缺，不编
  return risks.map(function (c) {
  if (!c.basedOn || !c.basedOn.length) return '';               // 无源直接丢弃
  return '<li>' + xxxEsc(c.text) + xxxProv(c.basedOn) + '</li>';  // xxxEsc / xxxProv 见 A.2 桥接封装，L1 缺席也不抛错
}).join('');
```

---

### B.2 规则二 · 裸读全局（L2/L3 分析层禁止直接读全局数据对象）

**规则描述**
`js/analysis.js`（L2/L3 共享分析层）**只能消费 `hxFacts(symbol)` 返回的 facts 包**，不得出现任何全局数据对象名。原因见方案 3.2：全局 `const` 不挂 `window`，动态查表全为 `undefined`；且一旦分析层绕过 L0，provenance 信封就断链，第④步再也无法给出 `basedOn`。
渲染模块（L3）改造时同理：取数一律经 `hxFacts`，不再自己摸全局。

**检测方法**

```bash
# 分析层必须零命中（剔除注释行）
grep -nE "\b(RESEARCH_REPORTS|NEWS_COUNT|QUARTERLY_FINANCIALS|BUSINESS_SEGMENTS|ROE_HISTORY|REAL_STOCK_DATA|allStocks)\b" js/analysis.js \
  | grep -vE "^[0-9]+:\s*(//|\*|/\*)"
echo "命中数 = $(grep -nE "\b(RESEARCH_REPORTS|NEWS_COUNT|QUARTERLY_FINANCIALS|BUSINESS_SEGMENTS|ROE_HISTORY|REAL_STOCK_DATA|allStocks)\b" js/analysis.js | grep -vcE "^[0-9]+:\s*(//|\*|/\*)")"
```

实测输出：

```
命中数 = 0
```

> 对照组：同样的名字在 L0 `js/data_holistic.js` 中命中 **26** 次（`grep -cE "..." js/data_holistic.js`）——这是**正确的**，L0 就是唯一允许碰全局的层。

**扩展检测（改造某个 L3 渲染模块时用）**

```bash
# 把 <file> 换成你正在改的文件；改造完成后该文件应只保留 legacy 降级分支里的全局读取
grep -nE "\b(RESEARCH_REPORTS|NEWS_COUNT|QUARTERLY_FINANCIALS|BUSINESS_SEGMENTS|ROE_HISTORY)\b" <file>
```

**违规示例**

```js
// ❌ 分析层直接摸全局：provenance 断链，且加载序稍变就是 undefined
function hxSynthesizeRisks(symbol) {
  const entry = RESEARCH_REPORTS.bySymbol[symbol];        // ← 裸读全局
  return (entry.reports || []).flatMap(function (r) { return r.riskPoints || []; });
  // 产出的是裸字符串，没有 source，第④步无法标来源
}
```

**正确写法**

```js
// ✅ 只读 facts；每条风险的 basedOn 由 L0 的信封一路带下来
function hxSynthesizeRisks(facts, opts) {
  const reports = Array.isArray(facts.reports) ? facts.reports : [];
  // reports[i] 形如 { value: {...研报字段}, source: {type:'research', ref:'华泰 2026-01-09 研报', ...} }
  ...
}
```

---

### B.3 规则三 · 静默降级（数据缺失禁止显示空白或占位符）

**规则描述**
数据缺失时必须走 `hxRenderGap(missing, opts)` 明示「数据待补充（缺：XXX）」，`missing` 用 `HX_KEY_LABEL` 的源类键。**禁止**三种静默形态：① `return ''` 让整块消失；② 输出「暂无数据」这类不说缺什么的裸文案；③ 用 `0` / `--` / `N/A` 冒充有值。

**检测方法 A —— 有空态但未接入 `hxRenderGap` 的文件**

```bash
for f in $HX_SRC; do
  if grep -qE "placeholder-empty|>暂无|无数据|待接入" "$f"; then
    grep -q "hxRenderGap" "$f" || echo "$f  (空态 $(grep -cE "placeholder-empty|>暂无|无数据|待接入" "$f" || true) 处)"
  fi
done
```

实测输出（23 个文件，即台账「待办：空态未走 hxRenderGap」的依据）：

```
js/app.js  (空态 1 处)          js/observe.js  (空态 4 处)
js/buffett.js  (空态 1 处)      js/panels.js  (空态 9 处)
js/celebrity.js  (空态 2 处)    js/panels_sent.js  (空态 17 处)
js/data.js  (空态 1 处)         js/panels_tech.js  (空态 10 处)
js/detail.js  (空态 1 处)       js/pe_history.js  (空态 6 处)
js/holders.js  (空态 3 处)      js/plan_diff.js  (空态 2 处)
js/intrinsic.js  (空态 1 处)    js/policy.js  (空态 7 处)
js/macro.js  (空态 4 处)        js/research.js  (空态 4 处)
js/notes.js  (空态 1 处)        js/research_track.js  (空态 7 处)
js/section_explain.js  (空态 6 处)  js/sixgate.js  (空态 1 处)
js/sotp.js  (空态 1 处)         js/stocktags.js  (空态 1 处)
js/us_policy.js  (空态 7 处)
```

**检测方法 B —— `return ''` 式静默消失**

```bash
for f in $HX_SRC; do
  n=$(grep -cE "return\s*''\s*;" "$f" || true); [ "$n" -gt 0 ] && printf "%-30s return'' x%s\n" "$f" "$n" || true
done
```

实测输出（全量 15 个文件）：

```
js/analysis.js                 return'' x3     js/panels.js                   return'' x2
js/business_structure.js       return'' x15    js/panels_fund.js              return'' x9
js/celebrity.js                return'' x2     js/panels_tech.js              return'' x10
js/data_holistic.js            return'' x5     js/policy.js                   return'' x1
js/intrinsic.js                return'' x2     js/provenance_ui.js            return'' x11
js/list.js                     return'' x1     js/report_notes.js             return'' x2
js/macro_growth.js             return'' x2     js/research2.js                return'' x3
js/notes.js                    return'' x2
```

> **判定口径（命中数高不等于违规多，必须看位置）**：
> - ✅ **放行** —— 出现在**工具函数 / L1 桥接函数**中。例：`business_structure.js` 的 15 处绝大多数落在 `bsgProv()` / `bsgProvOne()` / `bsgGap()` 等桥接函数里，是「地基缺席时静默降级、不影响主流程」的既定设计；`provenance_ui.js` 的 11 处是开关关闭 / 无来源时不渲染 chip，同理。
> - ❌ **违规** —— 出现在**渲染函数出口**且触发条件是「数据缺失」。重点排查对象：`js/panels_tech.js`（10 处，渲染出口居多）、`js/macro_growth.js:162 / :202`（整卡静默返回空串）、`js/celebrity.js`、`js/notes.js`、`js/report_notes.js`。

**违规示例**

```js
// ❌ 形态一：整块静默消失，用户以为系统没这个功能
function renderIndustryGrowthCard(s) {
  if (!s) return '';                                   // 卡片凭空不见
  ...
}

// ❌ 形态二：说了等于没说，用户不知道缺哪一块、要怎么补
if (!timeline || !timeline.length) return '<div class="placeholder-empty">暂无数据</div>';

// ❌ 形态三：占位符冒充真值，最危险
const roe = computeRoe(s) || 0;                        // 算不出就是 0%？
return '<span>ROE ' + roe + '%</span>';
```

**正确写法**

```js
// ✅ 明示缺什么（HX_KEY_LABEL 统一中文名），必要时附「怎么补」
if (!Array.isArray(facts.quarters) || !facts.quarters.length) {
  return hxRenderGap(['quarters']);                    // →「数据待补充（缺：季度财报）」
}
// ✅ 有源但字段不足时，补一句 note 说明原因
if (!rows.length) {
  return hxRenderGap(['quarters'], { note: '季报缺少同比字段，无法计算趋势' });
}
// ✅ 派生失败不填 0，直接不输出该行
const roe = hxDerive(facts, 'roe');
if (roe.value === null) return hxRenderGap(['roe']);
```

---

### B.4 一键自查（提交前跑一遍，贴进 PR 描述）

> 2026-08-05 起，B.4 的 shell 片段已**固化成可复跑的 Node 脚本** `scripts/hx-selfcheck.cjs`（含基线对比与阈值判定），并经 `core.hooksPath` 接入 `git pre-commit`（可绕过）。下面先给脚本用法，再保留原始片段与基线作对照。

#### B.4.1 固化脚本（推荐）

```bash
# 在仓库根目录（Git Bash）运行
node scripts/hx-selfcheck.cjs                 # 跑检测 + 基线对比 + 打印 B.4 自查报告（退出码 0/1）
node scripts/hx-selfcheck.cjs --precommit     # pre-commit 调用形态（回归即非零退出）
node scripts/hx-selfcheck.cjs --print         # 仅打印 B.4 原始数字（直接贴 PR 描述）
node scripts/hx-selfcheck.cjs --capture       # 输出当前数字草稿，人工审阅后写回基线
HX_SELFCHECK_SKIP=1 node scripts/hx-selfcheck.cjs   # 跳过（等价于 git commit --no-verify）
```

- **基线文件**：`scripts/hx-selfcheck.baseline`（k=v 格式，gated 阈值）。缺失时回退内置默认（ddf3fea 基线）并告警。
- **阈值判定**（gated 指标，超过基线即 FAIL，pre-commit 据此拦截）：

  | 指标 | 基线 | 判定 |
  |---|---|---|
  | R1-A 无源兜底句（字面量 push） | 35 | `now > base` → FAIL（真命中 2，余为假阳性） |
  | R1-B 结论型措辞硬编码 | 2 | `now > base` → FAIL（均为有源缺标注，记台账） |
  | R1-C 拼接型无源结论 | 30 | `now > base` → FAIL（真命中 17，余为假阳性） |
  | R2 分析层裸读全局 | 0 | `now != 0` → FAIL（架构护栏，必须为 0） |
  | R3 有空态但无 hxRenderGap 文件数 | 23 | `now > base` → FAIL |
  | 台账口径（信息项，不计 gated） | — | 仅打印：逻辑文件数 / 已改造(hxFacts) / 部分改造 |

  > **判定口径**：grep 无法区分真命中与假阳性，故以「基线总数」为上限。总数上升 = 潜在真命中上升 = 必须 FAIL 并人工逐条解释（参照 B.1/B.3 判定口径）；总数下降 = 改善，放行。
- **退出码**：`0` 全部通过；`1` 存在回归（gated 指标劣化）；`2` 用法错误 / 基线解析失败 / 运行环境异常（缺必需命令或计数为非整数，防静默通过）。

#### B.4.2 接入 git pre-commit（可绕过）

钩子已提交在 `.githooks/pre-commit`（随仓库版本化，克隆即得），并通过 `git config core.hooksPath .githooks` 接入。每次 `git commit` 会先跑 B.4 自查，gated 指标劣化则拦截提交。

- **接入（克隆后一次性）**：`git config core.hooksPath .githooks`
- **绕过（三种等价方式）**：
  1. `git commit --no-verify`（git 原生跳过所有 hook）；
  2. `HX_SELFCHECK_SKIP=1 git commit ...`（仅跳过本自查，其余 hook 仍跑）；
  3. 更新基线：确认新增命中均为假阳性或真命中已修复后，编辑 `scripts/hx-selfcheck.baseline` 将对应 gated 行改为 `node scripts/hx-selfcheck.cjs --capture` 的当前值，再提交。
  > 注：`.githooks/pre-commit` 为已版本化的钩子本体，无需本地额外安装；旧的未跟踪 `.git/hooks/pre-commit` 已被移除。

#### B.4.3 原始片段（与脚本等价，对照用）

```bash
cd "D:/WorkBuddy/StockInsight"
HX_SRC=$(ls js/*.js | grep -vE "(research_reports|news_count|quarterly_financials|margin_data|market_margin_data|roe_history|live_financials|fundamental_live|data_meta)\.js$")

echo "=== R1-A 无源兜底句（字面量 push）==="
grep -nE "\.push\(\s*(['\"])[^'\"+]*\1\s*\)" $HX_SRC | wc -l
echo "=== R1-B 结论型措辞硬编码 ==="
grep -nE "['\"][^'\"]{0,30}(未见|整体稳健|风险可控|表现优异|基本面良好|无明显)[^'\"]{0,30}['\"]" $HX_SRC | wc -l
echo "=== R1-C 拼接型无源结论（字面量 + 变量拼接 push）==="
grep -nE "\.push\(\s*['\"][^'\"]*['\"]\s*\+" $HX_SRC | wc -l
echo "=== R2 分析层裸读全局（必须为 0）==="
grep -nE "\b(RESEARCH_REPORTS|NEWS_COUNT|QUARTERLY_FINANCIALS|BUSINESS_SEGMENTS|ROE_HISTORY|REAL_STOCK_DATA|allStocks)\b" js/analysis.js | grep -vcE "^[0-9]+:\s*(//|\*|/\*)"
echo "=== R3 有空态但无 hxRenderGap 的文件数 ==="
for f in $HX_SRC; do grep -qE "placeholder-empty|>暂无|无数据|待接入" "$f" && ! grep -q "hxRenderGap" "$f" && echo "$f"; done | wc -l
echo "=== 台账口径：已改造（含 hxFacts 调用）==="
grep -l "hxFacts(" js/*.js | wc -l
echo "=== 台账口径：部分改造（有 hx 辅助但无 hxFacts）==="
comm -13 <(grep -l "hxFacts(" js/*.js | sort) <(grep -lE "hxProvTag|hxRenderGap|hxDerive|hxTrendOf" js/*.js | sort)
```

#### B.4.4 基线（2026-08-05，`ddf3fea` 之后）

```
逻辑文件数: 39
=== R1-A 无源兜底句（字面量 push）===        35     ← 真命中 2（panels_fund.js:677/678）
=== R1-B 结论型措辞硬编码 ===                 2     ← 均为有源但缺标注，记台账
=== R1-C 拼接型无源结论（字面量+变量拼接 push）===  30     ← 真命中 17（均在 panels_fund.js：:684-696 共11 + :1158-1163 共6）；其余13为数据描述/降级说明/导出模板/chip标签（假阳性）
=== R2 分析层裸读全局（必须为 0）===          0     ← ✅ 架构护栏成立
=== R3 有空态但无 hxRenderGap 的文件数 ===   23
=== 台账口径：已改造（含 hxFacts 调用）===    9     ← +provenance_ui.js(L1本体) = 台账 10
=== 台账口径：部分改造（有 hx 辅助但无 hxFacts）===
js/provenance_ui.js                                ← L1 地基本体，纯渲染层不取数，属设计如此
```

**新提交不得让 R2 从 0 变正，不得让 R1-A / R1-B / R1-C / R3 的真命中数增加。**

---

## C. 新增功能落地流程

从「我要加一个新分析块」到「可以提交」的完整步骤。每步末尾的方框是自查项，**全部打钩才算完成**。

### C.1 设计阶段

1. **先问：这个块要说的话，数据支持吗？**
   打开控制台跑 `hxFacts('002594.SZ')`，看你需要的源类在不在 `completeness.present` 里。
   - 不在 → 先扩 L0（`hxProbeXxx` + `hxBuildXxx`），**不要**在渲染层临时摸全局。
   - 在，但字段不足 → 结论降级为「关注度 / 趋势」这类弱判断，并标 `confidence:'low'`（参照 `hxNewsSentiment` 对 `NEWS_COUNT` 无极性字段的处理）。
2. **确定 `XXX_SOURCES`**：只列真正依赖的源类，多列会让守卫常年 `partial`。
3. **确定结论归属层**：任何可复用的推导（同比、趋势、口径换算）写进 `js/analysis.js`；渲染层只负责拼 HTML。

> ☐ 已确认所需源类均可从 `hxFacts` 取得，或已规划 L0 扩展
> ☐ 已确认新推导逻辑落在 `analysis.js`，而非渲染文件

### C.2 编码阶段

4. **复制 A.2 骨架**，替换模块前缀与源类；**四步一步不落、不换序**。
5. **加载序**：若新增文件，`<script>` 标签必须排在 `provenance_ui.js`（`prototype.html:78`）之后。
   > ⚠️ `prototype.html` 常有并发在途改动，插标签前先 `git status` 确认，改动只加一行、不动他人行。
6. **写降级分支**：所有地基 API 前置 `typeof xxx !== 'function'` 探针，L0 缺席时回退旧渲染或返回空块，**不许抛错白屏**。
7. **转义**：优先用模块内既有 `bsgEsc` / `noteEscape`，或骨架的 `xxxEsc` 桥接封装（内部 `typeof hxEsc` 探针 + 兜底实现）；**禁止裸调 `hxEsc` 而不加探针**——L1 缺席时会抛 `ReferenceError`，违反本条「绝不抛错白屏」。`xxxEsc` 保证 L1 在场复用 `hxEsc`、缺席时走兜底，XSS 基线不破。
8. **缓存失效**：若你的功能会写入用户数据（笔记 / 标签 / 点评），写入后调 `hxInvalidate(symbol)`。

> ☐ 四步齐全，且 ①②③④ 顺序未变
> ☐ 每条结论渲染前检查了 `basedOn` 非空
> ☐ 所有空态走 `hxRenderGap`，没有裸「暂无数据」、没有 `return ''`
> ☐ 所有地基 API 有 `typeof` 探针 + 降级分支
> ☐ 所有动态文本已转义

### C.3 自查阶段

9. **跑 B.4 一键自查**，对比基线数字。
10. **真渲染验证**：起本地页面，打开目标个股，逐项肉眼核对：
    - 来源 chip 是否出现（默认开；被隐藏时检查 localStorage `stockinsight_provenance`）；
    - 缺数据的个股（港股常缺六关财务）是否显示「数据待补充（缺：XXX）」而非空白；
    - 同一页面同一指标是否只有一个值（ROE 双口径是 T04 踩过的坑）。
11. **回归脚本**：参照 `qa/qa_holistic_t01t02.cjs` / `qa/qa_holistic_t03t04.cjs`（playwright-core 驱动 Edge，真实渲染断言）为新块补断言，至少覆盖：
    - 块存在且非空；
    - 结论条数 > 0 时每条都有 `.hx-prov` 来源节点；
    - 数据缺失个股出现 `.hx-gap` 空态节点。

> ☐ B.4 各项未劣化于基线
> ☐ 真渲染核对通过（含一只缺数据的个股）
> ☐ 回归断言已补充并全通过

### C.4 提交阶段

12. **只提交自己的文件**。本仓库长期存在并发在途改动，`git add` **禁止用 `-A` / `.`**，逐文件 add。
13. **提交信息**格式沿用既有风格：`feat(holistic): <模块> 接入四步骨架 + 来源标注`。
14. **PR / 提交说明**里贴上 B.4 自查输出与回归断言通过数。
15. **更新台账**：把新模块或改造完成的模块状态同步到
    [`docs/stockinsight-holistic-data-plan.md`](./stockinsight-holistic-data-plan.md) 第 12 节「模块改造台账」。

> ☐ `git status` 确认未夹带他人在途文件
> ☐ 台账已更新（改造状态 + 剩余待办）
> ☐ 自查输出与断言结果已写入提交说明

---

## 附：常见误区速查

| 误区 | 正解 |
|---|---|
| 「本地算出来的不用标来源」 | 派生值来源 `type:'derived'`，同样要标，且代理值必须 `confidence:'low'` |
| 「数据没有就先写句话占位，以后再接」 | 无源结论一律不输出；要占位就占「数据待补充（缺：XXX）」 |
| 「取 `reports[0]` 够用了」 | 单点硬抽是本次改造要根治的病（BYD 研报利用率 8% → 58%） |
| 「新闻多说明利好」 | `NEWS_COUNT` 无极性字段，只能讲关注度，`confidence:'low'` |
| 「守卫没过就整块 return」 | 守卫只负责亮缺口，已有部分照常展示 |
| 「先出文字再补数据」 | 次序反了：完整性 → 展示 → 派生 → 叙事 |
| 「在渲染层再算一遍 ROE 更方便」 | 口径必须唯一，走 `hxDerive(facts,'roe')`（T04 收口后全站 13.24%） |
