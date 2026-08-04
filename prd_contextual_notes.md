# 增量 PRD：StockInsight 上下文笔记系统

> 范围：仅描述「上下文笔记系统」相关变更，不重写既有产品。语言：简体中文。技术栈：原生 JS 单页应用（无框架），以下只描述数据模型、功能与交互，不假定任何 UI 框架。

## 1. 产品目标

当前 StockInsight 的笔记（`js/notes.js`）是「全局 + 个股」两级：用户只能在独立「投资笔记」页按股票/类型写，且笔记**没有模块维度**——同一只股票在不同功能卡片（估值/技术/政策…）上产生的思考无法就地记录、就地回看，使用路径长、上下文割裂。

本次增量目标：把笔记能力**下沉到每一张功能卡**，让用户在任意模块、任意功能卡片上都能「随手记、就地查」，每张笔记自动归属到「该股 + 该模块」上下文；同时保留并升级独立集中页为「全部笔记」总览 + 跨模块/跨股票搜索入口。最终让「买卖点逻辑、估值判断、政策解读、技术形态感悟」等思考过程沉淀在它产生的地方，降低记录摩擦、强化复盘价值。

## 2. 用户故事

1. **卡片内随手写（估值）**：作为持有腾讯的散户，在「内在估值」卡片看到估值偏离时，想直接在该卡点「写笔记」记下「当前 PE 偏低、假设 15% 增长对应 PEG 0.8」，无需跳到独立笔记页。
2. **卡片内就地查（技术）**：作为技术分析用户，在「技术面」卡片想回看两周前对该股「头肩底形态」的判断，点开卡片内笔记浮层即可看到只属于该股+技术面的历史笔记，不被其它模块干扰。
3. **集中页跨模块搜索**：作为复盘型用户，想在「全部笔记」页用关键字「分红率」一次性搜出所有模块里提到分红率的笔记，并按股票/模块筛选收敛。
4. **跨重启不丢**：作为长期使用用户，以 file:// 双击打开或在 localhost 间切换，关掉浏览器再打开，所有卡片笔记仍在——与行情/买卖价一样靠后端 `user_data.json` 持久化 + localStorage 兜底。
5. **模块间上下文隔离**：作为严谨投资者，在「政策」模块给某股写的笔记不应污染「技术面」视图；进入任一模块卡只显示对应上下文的笔记。
6. **一键回到上下文（P1）**：作为笔记重度用户，在集中页搜到一条「SOTP」笔记，点击即可跳回该股详情并定位到 SOTP 卡片，继续在那个上下文补充。

## 3. 需求池

### P0（Must have）

- **N1 数据模型增加 `module` 字段**：每条笔记在现有字段（`id` / `type` / `symbol` / `stockName` / `tag` / `tags` / `content` / `createdAt` / `updatedAt`）基础上新增 `module`，取值见 N2。保留 `type`（stock/market/thought）语义：`type=stock` 时 `module` 为具体模块、`symbol` 必填；`type=market/thought` 时 `module='global'`（不绑定个股）。
- **N2 模块枚举（建议）**：`valuation` / `policy` / `us_policy` / `tech` / `fundamental` / `sentiment` / `sixgate` / `sotp` / `buysell` / `macro` / `macro_growth` / `observe` / `buffett` / `celebrity` / `holders` / `overview` / `global`。各功能卡片在渲染时携带自己的 `module` 标识。
- **N3 每张卡片「写笔记」入口**：所有 `panel-card`（及详情页各模块盒子）标题栏挂载常驻「✍️ 写笔记」按钮，点击打开**卡片内笔记抽屉/浮层**，自动预填 `symbol=currentStockId`、`module=该卡 module`，保存即写入上下文。
- **N4 卡片内「显示本上下文笔记」列表**：同一入口展开时列出 `module===M && symbol===S` 的笔记（含旧数据 `module` 为空且 `type=stock` 的该 symbol 笔记），按 `updatedAt` 倒序；支持卡片内直接编辑/删除。
- **N5 后端持久化（复用既有机制）**：笔记继续存于 `localStorage` 键 `stockinsight_notes`——`js/data.js` 的 `setupServerSync()` 已拦截 `localStorage.setItem` 并把所有 `stockinsight_*` 键防抖推送到 `data_server.py` 的 `/api/save_user_data`（落盘 `user_data.json`）。**即现有键已自动后端同步，无需新增独立 notes 键或新接口**；重启 / file://↔localhost 切换均不丢（localStorage 兜底 + 后端优先）。迁移：旧笔记缺 `module` 字段 → 视为「该 symbol 任意模块」，在「该股全部」与各模块视图中均可见。
- **N6 集中页升级为「全部笔记」总览**：原 `showNotes()` 升级，新增①股票筛选（现有）②**模块筛选条**（枚举下拉/胶囊）③**关键字搜索框**（匹配 `content` + `tags`）。视图分三档由筛选组合表达：仅选股→「该股全部」；选股+模块→「本上下文」；全空→「全局全部」。

### P1（Should have）

- **N7 跳转到所属上下文**：集中页每条笔记提供「跳转」操作——`type=stock` 调用 `showDetail(symbol)` 后滚动定位到该 `module` 对应 Tab/盒子（如 `sotp`→SOTP 卡片、`tech`→技术面 Tab）；`type=global` 跳集中页或对应模块首页。
- **N8 写笔记自动预填 module+symbol**：从任一卡片入口打开编辑器时，`noteEditor` 默认 `symbol=currentStockId`、`module=来源卡 module`；集中页入口则保持手工选股/选模块（沿用现 `noteShowEditor` 的 preset 逻辑）。
- **N9 卡片计数徽标**：每个 `panel-card` 标题栏显示「📝 N」徽标，N = 该 `(symbol, module)` 笔记数；N>0 高亮，0 时弱化或隐藏。更新时机：笔记增删改后重渲染当前卡片徽标。

### P2（Nice to have）

- **N10 导出/导入随备份**：`js/data.js` 的 `buildExportPayload()` 已含 `notes` 字段、`applyImportPayload()` 已还原——**确认保留即可**，无需改动（见 §5）。
- **N11 编辑/删除**：集中页与卡片浮层均支持编辑、删除（删除带确认，复用 `deleteNote`）。
- **N12 空状态引导**：卡片浮层与集中页无结果时给出引导文案（如「这个上下文还没有笔记，点 ✍️ 记录第一条」）。

## 4. UI / 交互设计要点

**卡片内入口（浮层式）**
- 位置：每张 `panel-card` 的 `.panel-card-title` 行右侧追加「✍️ 写笔记」按钮 + 「📝 N」计数徽标；点击按钮在卡片下方就地展开笔记抽屉（不离开当前模块）。
- 抽屉内容：①本上下文笔记列表（卡片式，含日期/标签/内容/编辑·删除）②底部「✍️ 写一条」内联输入框（聚焦即写；满血编辑器复用 `noteShowEditor`）。

```
┌─ 内在估值  [📝 3]  [✍️写笔记] ───────────┐
│  ... 卡片原本内容 ...                      │
├─ 笔记抽屉（点击展开） ────────────────────┤
│  📈 腾讯(00700) · 模块:估值               │
│  ┌ 03-12  PEG 0.8 合理        ▸编辑·删除 ┐ │
│  ┌ 03-05  假设15%增长...      ▸编辑·删除 ┐ │
│  [ 写一条新笔记…______________ ] [保存]    │
└───────────────────────────────────────────┘
```

**集中页（升级后 `showNotes`）**
- 顶部：搜索框（占位「搜索笔记内容/标签」） + 股票筛选（现有 select） + 模块筛选胶囊/下拉。
- 列表：复用现有 `noteCardHTML`，每条新增「模块」徽标与「跳转」链接；排序保持 `updatedAt` 倒序。
- 视图语义由筛选组合表达：仅选股→「该股全部」；选股+模块→「本上下文」；全空→「全局全部」。

```
┌─ 📝 全部笔记 ───────────────────────────┐
│ [🔍 搜索内容/标签…]  [股票▾]  [模块▾]      │
│ 模块胶囊: 全部 | 估值 | 技术 | 政策 | …    │
│ ┌ 腾讯 · 估值 · 03-12 · PEG0.8  [跳转] ┐  │
│ ┌ 茅台 · 政策 · 03-10 · 消费税... [跳转] ┐ │
└───────────────────────────────────────────┘
```

**Mermaid：笔记上下文视图关系**

```mermaid
graph TD
  A[功能卡片 / 模块] -->|写/查| B[(上下文: symbol + module)]
  C[集中页] -->|筛选 股票+模块+关键字| D[全部笔记]
  D -->|跳转| A
  B -->|同步| E[localStorage: stockinsight_notes]
  E -->|setItem 拦截 防抖| F[/data_server.py -> user_data.json/]
  F -->|load_user_data| E
```

## 5. 架构复用提示（供架构师参考，避免重复造轮子）

- **持久化已具备**：`stockinsight_notes` 经 `setupServerSync()` 已自动同步到后端 `user_data.json`，P0-N5 的「后端同步」无需新增接口或独立键。
- **备份导出已含 notes**：`buildExportPayload()` / `applyImportPayload()` 已覆盖 `notes`，N10 基本零成本。
- **迁移低成本**：仅新增可选 `module` 字段，旧笔记 `module` 为空按「该股任意模块」处理即可平滑升级，无破坏性 schema 变更（当前 `STOCKINSIGHT_SCHEMA_VERSION = 1`）。

## 6. 待确认问题（≤5）

1. **模块 key 最终清单**：N2 枚举是否完全对齐现有模块注册（如 `research` 是否独立成模块、`sotp`/`sixgate` 是否合并、宏观是否拆 `macro`/`macro_growth`）？建议以 `detail.js` 的 `DETAIL_TABS` 与各 `js/*.js` 的 `registerDetailTab`/渲染入口为权威清单再校准。
2. **`type` 与 `module` 关系**：`market`/`thought` 两类无个股的笔记，是否一律归 `module='global'`，还是允许 `market` 绑定 `macro` 等具体模块？
3. **卡片内编辑器形态**：轻量内联输入（仅 content）即可，还是每次都拉起完整 `noteShowEditor`（含类型/标签/关联股）？
4. **富文本 vs 纯文本**：笔记内容是否维持纯文本（现有 `noteEscape` + 换行），还是需要粗体/列表等轻量富文本？
5. **计数徽标性能**：卡片级实时计数在笔记量较大时是否需节流/缓存（按 `(symbol,module)` 预聚合），还是沿用现有 `loadNotes().filter` 即时计算即可？
