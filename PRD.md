# StockInsight — 个人股票价值测算工具 PRD

> 版本：v0.1 | 日期：2026-06-30 | 状态：待确认

---

## 一、项目概述

### 1.1 定位

StockInsight 是一款面向 A 股和港股的**个人股票价值测算工具**，主要用于投资复盘（非即时行情交易）。它提供两大核心能力：

- **投资测算 UI**：手动设定参数 + 自动计算展示，覆盖买卖定价、股息回报、胜率赔率、仓位建议
- **AI Agent 聊天顾问**：基于 CodeBuddy Agent SDK，可与 AI 对话讨论股票分析，自动注入当前股票上下文

### 1.2 本期范围

本次仅开发**「投资测算」**板块，其余三个板块（价值面、技术面、热度面）暂缓，UI 中显示"即将上线"占位。

### 1.3 技术栈

| 层级 | 技术 |
|------|------|
| 前端 | React 18 + TDesign React UI + ECharts |
| 后端（Node） | Express + better-sqlite3 + @tencent-ai/agent-sdk + http-proxy-middleware |
| 后端（Python） | FastAPI + AKShare（A股数据） + Tushare（港股数据） |
| 数据库 | SQLite（单文件，WAL 模式） |
| 数据源 | A 股 → AKShare | 港股 → Tushare（已有 token + 积分） |
| 桌面封装 | Electron（Phase 8，Web 稳定后） |

---

## 二、目标用户与使用场景

### 2.1 目标用户

- 个人投资者，偏好中长期价值投资
- 注重复盘而非追涨杀跌
- 需要量化辅助决策（胜率、赔率、仓位）

### 2.2 核心场景

```
设定买卖目标价 → 评估胜率赔率 → 计算建议仓位 → 预估股息回报 → 决策参考
```

典型流程：
1. 用户添加一只自选股（如贵州茅台 600519.SH）
2. 设定目标买入价（直接输入 1500 元，或设定目标 PE=25 反算）
3. 设定目标卖出价（同上）
4. 系统自动计算：当前价距买入/卖出价的偏离度、不同窗口下的胜率、赔率
5. 凯利公式输出建议下注比例（半凯利推荐）
6. 查看 5 年股息率历史 + 预估 1/2 年股息回报
7. 参考数据：5 年分红日的 PE 和股息率，以及当前设定买卖价反算的 PE/股息率

---

## 三、功能清单（本期）

### 3.1 首页 — 股票列表页

| 功能 | 说明 |
|------|------|
| 自选股列表 | 展示已添加的股票卡片，每只显示关键参数 |
| 添加股票 | 弹窗搜索（支持 A 股/港股），选择后添加 |
| 删除股票 | 卡片操作按钮 |
| 关键参数展示 | 目标买入价、目标卖出价、当前价格、偏离度（%）、胜率 |
| 数据刷新 | 手动触发"刷新数据"按钮，从数据源抓取最新收盘数据 |
| 排序 | 支持按胜率、偏离度等排序 |

**股票卡片展示字段**：

```
[股票名称 代码] | 当前价 ¥XXX | 买入价 ¥XXX (偏离 -X%) | 卖出价 ¥XXX (偏离 +X%) | 胜率 XX%
```

偏离度颜色规范：偏贵 → 红色，便宜 → 绿色（中国股市惯例）

### 3.2 单股详情页 — 投资测算 Tab

#### 3.2.1 买卖价格设定

**买入价设定（三种方式可切换）**：

| 方式 | 输入 | 计算 | 说明 |
|------|------|------|------|
| 直接设定 | 输入股价 | 直接使用 | 最简单 |
| 目标 PE 反算 | 输入目标 PE | Price = EPS_TTM × Target_PE | 需有 EPS 数据 |
| 目标股息率反算 | 输入目标股息率% | Price = DPS / (Target_Yield/100) | 需有最近年度分红数据 |

**卖出价设定**：同买入价，支持三种方式

**联动逻辑**：
- 切换方式时，自动用当前数据反算并填充价格
- 手动修改价格时，同步反算并显示对应的 PE 和股息率
- 偏离度实时计算并显示颜色

#### 3.2.2 股息回报预估

**输入**：近 5 年股息率历史数据

**输出**：

| 项目 | 说明 |
|------|------|
| 5 年股息率表格 | 每年：分红金额、股息率、除权日 |
| 预估 1 年回报 | 保守（5 年均值） / 趋势（线性回归预测） |
| 预估 2 年回报 | 同上，持有 2 年 |

**计算方法**：
- 保守预估：avg_rate × current_price × 持有年数
- 趋势预估：线性回归预测第 6/7 年股息率 × current_price × 持有年数

#### 3.2.3 胜率与赔率计算

**胜率（历史频率法）**：

数据窗口 × 持有期 的矩阵：

| 数据窗口 | 持有半年 | 持有 1 年 | 持有 2 年 |
|----------|----------|----------|----------|
| 近 2 年 | win_rate | win_rate | win_rate |
| 近 3 年 | win_rate | win_rate | win_rate |
| 近 5 年 | win_rate | win_rate | win_rate |

**算法**：
1. 取 N 年日线收盘价（N = 2/3/5）
2. 对每一天 i（排除最后 horizon 天），向前看 horizon 个交易日
3. 若窗口内存在 close ≥ sell_price → 记为"可达卖出价"
4. win_rate = 可达卖出价天数 / 有效总天数

**赔率**：

```
赔率 b = (Sell - Buy) / Buy
含义：每投入 1 元买入价，卖出时净赚 b 元
```

**可视化**：
- 胜率仪表盘（环形进度图）
- 价格走势图（ECharts 折线图，标注买入线/卖出线/当前价）
- 矩阵表格（9 个胜率数值，颜色编码）

#### 3.2.4 凯利公式下注比例

**公式**：

```
f* = (b × p - q) / b    其中 p = 胜率, q = 1 - p, b = 赔率
半凯利 = f* / 2          ← 推荐策略
四凯利 = f* / 4          ← 极度保守
```

**展示**：
- 输入：胜率（可从胜率面板选取）+ 赔率（自动从买卖价计算）
- 输出：f*、半凯利、四凯利
- f* ≤ 0 时显示"不建议投入"（红色警示）
- 安全提示：凯利公式为理论参考，实际应结合个人风险承受能力

#### 3.2.5 参考数据展示

**5 年分红日回顾表**：

| 年份 | 除权日 | 每股分红 | 当日收盘价 | 当日 PE | 当日股息率 |
|------|--------|----------|-----------|---------|-----------|

**反算表**（基于当前设定的买卖价）：

| 价格 | 反算 PE | 反算股息率 |
|------|---------|-----------|
| 买入价 | Buy_Price / EPS_TTM | DPS / Buy_Price × 100 |
| 卖出价 | Sell_Price / EPS_TTM | DPS / Sell_Price × 100 |
| 当前价 | Current / EPS_TTM | DPS / Current × 100 |

---

## 四、非功能需求

| 项目 | 要求 |
|------|------|
| 数据刷新 | 每日收盘后手动触发，不支持实时行情 |
| 响应时间 | 纯测算计算 < 200ms，数据抓取 < 5s/只 |
| 浏览器兼容 | Chrome / Edge / Safari 最新版 |
| 颜色规范 | 涨红跌绿（中国股市惯例） |
| 数据存储 | 全部本地 SQLite，不依赖云端 |
| 离线可用 | 已有数据可离线查看，抓取需联网 |

---

## 五、数据模型

数据库文件：`data/stockinsight.db`（单文件管理，WAL 模式允许 Express + Python 并发读写）

### 5.1 stocks — 用户自选股

| 字段 | 类型 | 说明 |
|------|------|------|
| id | TEXT PK | UUID |
| symbol | TEXT UNIQUE | AKShare 格式：'600519.SH' / '00700.HK' |
| name | TEXT | 股票名称 |
| market | TEXT | 'A' 或 'HK' |
| current_price | REAL | 最新收盘价（缓存） |
| buy_price | REAL | 目标买入价 |
| buy_price_method | TEXT | 'direct' / 'pe' / 'dividend_yield' |
| buy_target_pe | REAL | 目标买入 PE |
| buy_target_dividend_yield | REAL | 目标买入股息率（%） |
| sell_price | REAL | 目标卖出价 |
| sell_price_method | TEXT | 同买入 |
| sell_target_pe | REAL | 目标卖出 PE |
| sell_target_dividend_yield | REAL | 目标卖出股息率（%） |
| notes | TEXT | 用户备注 |
| sort_order | INTEGER | 手动排序 |
| created_at | TEXT | 创建时间 |
| updated_at | TEXT | 更新时间 |

### 5.2 stock_daily_prices — 日线行情

| 字段 | 类型 | 说明 |
|------|------|------|
| id | INTEGER PK AUTO | |
| symbol | TEXT | 股票代码 |
| trade_date | TEXT | YYYY-MM-DD |
| open / close / high / low | REAL | OHLC |
| volume | REAL | 成交量 |
| turnover | REAL | 成交额 |
| created_at | TEXT | |
| UNIQUE | | (symbol, trade_date) |

### 5.3 stock_dividends — 分红历史

| 字段 | 类型 | 说明 |
|------|------|------|
| id | INTEGER PK AUTO | |
| symbol | TEXT | |
| year | INTEGER | 分红年度 |
| ex_dividend_date | TEXT | 除权日 |
| dividend_per_share | REAL | 每股分红（元/港元） |
| dividend_yield | REAL | 股息率（%） |
| dividend_type | TEXT | 类型 |
| created_at | TEXT | |
| UNIQUE | | (symbol, year, ex_dividend_date) |

### 5.4 stock_pe_history — PE 历史

| 字段 | 类型 | 说明 |
|------|------|------|
| id | INTEGER PK AUTO | |
| symbol | TEXT | |
| year | INTEGER | |
| date | TEXT | 日期 |
| pe_ttm | REAL | PE（TTM） |
| eps | REAL | EPS |
| close_price | REAL | 当日收盘价 |
| created_at | TEXT | |
| UNIQUE | | (symbol, year, date) |

### 5.5 stock_financial — 关键财务指标

| 字段 | 类型 | 说明 |
|------|------|------|
| id | INTEGER PK AUTO | |
| symbol | TEXT | |
| report_date | TEXT | 报告期 |
| eps_basic / eps_diluted | REAL | 基本EPS / 稀释EPS |
| total_shares | REAL | 总股本 |
| revenue / net_profit | REAL | 营收 / 净利润 |
| roe | REAL | ROE |
| dividend_per_share | REAL | 每股分红 |
| created_at | TEXT | |
| UNIQUE | | (symbol, report_date) |

### 5.6 data_refresh_log — 数据刷新日志

| 字段 | 类型 | 说明 |
|------|------|------|
| id | INTEGER PK AUTO | |
| symbol | TEXT | |
| data_type | TEXT | daily / dividend / pe / financial |
| start_date / end_date | TEXT | 抓取日期范围 |
| rows_fetched | INTEGER | 获取行数 |
| status | TEXT | success / error |
| error_message | TEXT | 错误信息 |
| refreshed_at | TEXT | 刷新时间 |

---

## 六、API 设计

### 6.1 Express 路由（Node 端）

**保留原模板路由**：health, chat SSE, sessions, permission 等

**新增 — 股票管理（Express 直接操作 SQLite）**：

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | /api/stocks | 自选股列表（含偏离度 + 胜率） |
| POST | /api/stocks | 添加自选股 |
| PATCH | /api/stocks/:id | 更新买卖价设定 |
| DELETE | /api/stocks/:id | 删除自选股 |

**新增 — 代理到 Python FastAPI**：

| 方法 | 路径 | 代理到 |
|------|------|--------|
| POST | /api/stock-data/refresh/:symbol | → /internal/refresh/:symbol |
| POST | /api/stock-data/refresh/:symbol/:type | → /internal/refresh/:symbol/:type |
| GET | /api/stock-data/refresh-status/:symbol | → /internal/refresh-status/:symbol |
| GET | /api/stock-data/daily/:symbol | → /internal/daily/:symbol |
| GET | /api/stock-data/dividends/:symbol | → /internal/dividends/:symbol |
| GET | /api/stock-data/pe-history/:symbol | → /internal/pe-history/:symbol |
| GET | /api/stock-data/financial/:symbol | → /internal/financial/:symbol |
| GET | /api/stock-data/current-price/:symbol | → /internal/current-price/:symbol |
| POST | /api/stock-calc/win-rate | → /internal/calc/win-rate |
| POST | /api/stock-calc/kelly | → /internal/calc/kelly |
| POST | /api/stock-calc/dividend-return | → /internal/calc/dividend-return |
| GET | /api/stock-calc/summary/:symbol | → /internal/calc/summary/:symbol |
| GET | /api/stock-search | → /internal/search |

### 6.2 Python FastAPI 路由（内部 localhost:8000）

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | /internal/refresh/:symbol[:type] | 从 AKShare/Tushare 抓取数据，写入 SQLite |
| GET | /internal/daily/:symbol | 查询日线行情 |
| GET | /internal/dividends/:symbol | 查询分红历史 |
| GET | /internal/pe-history/:symbol | 查询 PE 历史 |
| GET | /internal/financial/:symbol | 查询财务指标 |
| GET | /internal/current-price/:symbol | 获取最新收盘价 |
| POST | /internal/calc/win-rate | 胜率计算 |
| POST | /internal/calc/kelly | 凯利公式计算 |
| POST | /internal/calc/dividend-return | 股息回报预估 |
| GET | /internal/calc/summary/:symbol | 综合测算汇总 |
| GET | /internal/search | 股票搜索（关键词 + 市场） |

---

## 七、UI 页面结构

### 7.1 页面路由

| 路径 | 页面 |
|------|------|
| / | 股票列表首页 |
| /stock/:symbol | 单股详情（默认投资测算 Tab） |
| /stock/:symbol/calc | 投资测算（显式路由） |
| /chat | AI Agent 聊天 |
| /chat/:sessionId | 具体会话 |
| /settings | 设置页 |

### 7.2 组件树

```
App
├── Sidebar（双模式：自选股 / 聊天）
│   ├── 自选股模式：添加按钮 + 股票缩略列表 + AI聊天入口
│   └── 聊天模式：原模板会话列表
│
├── Header（标题 + 搜索栏 + 主题切换）
│
├── StockListPage
│   ├── StockCard[]（名称+代码 | 当前价 | 买入价+偏离度 | 卖出价+偏离度 | 胜率 | 操作按钮）
│   └── AddStockDialog（搜索 → 选择 → 添加）
│
├── StockDetailPage
│   ├── StockDetailHeader（名称+价格+涨跌）
│   ├── TabBar（投资测算 ✓ | 价值面 🔒 | 技术面 🔒 | 烢度面 🔒）
│   ├── CalcTab
│   │   ├── PriceSettingSection（买入/卖出三模式切换 + 偏离度）
│   │   ├── DividendReturnSection（5年股息率表 + 1/2年预估卡片）
│   │   ├── WinRateSection（窗口选择 + 胜率仪表盘 + 赔率 + 价格走势图）
│   │   ├── KellySection（胜率赔率输入 → f*输出 + 半/四凯利 + 安全提示）
│   │   └── ReferenceDataSection（5年分红日PE+股息率表 + 反算PE/股息率）
│   └── ChatTab（AI顾问，自动注入股票上下文）
│
├── ChatPage（独立聊天，原模板）
└── SettingsPage（原模板）
```

---

## 八、计算算法规格

### 8.1 买卖价反算

| 方式 | 公式 | 数据来源 |
|------|------|----------|
| 目标 PE 反算 | Price = EPS_TTM × Target_PE | stock_financial.eps_basic（TTM：最近 4 季度之和） |
| 目标股息率反算 | Price = DPS / (Target_Yield / 100) | stock_dividends.dividend_per_share（最近年度） |

### 8.2 偏离度

```
买入偏离度 = (Current - Buy) / Buy × 100%
  负值 = 当前价低于买入目标（便宜，接近买点）
  正值 = 当前价高于买入目标（偏贵）

卖出偏离度 = (Sell - Current) / Sell × 100%
  正值 = 当前价距卖出价还有空间
  负值 = 当前价已超过卖出目标

颜色：偏贵 → 红色，便宜 → 绿色
```

### 8.3 胜率（历史频率法）

```
1. 取 N 年日线收盘价（N = 2 / 3 / 5）
2. 对每一天 i（排除最后 horizon 天）：
   向前看 horizon 个交易日（半年 ≈ 120天 / 1年 ≈ 240天 / 2年 ≈ 480天）
   若该窗口内存在 close ≥ sell_price → 记为"可达卖出价"
3. win_rate = 可达卖出价天数 / 有效总天数

输出格式：
{
  "2y": { "win_rate_6m": 0.15, "win_rate_1y": 0.28, "win_rate_2y": 0.42 },
  "3y": { ... },
  "5y": { ... }
}
```

### 8.4 赔率

```
赔率 b = (Sell - Buy) / Buy
含义：每投入 1 元买入价，在卖出价卖出时净赚 b 元
```

### 8.5 凯利公式

```
f* = (b × p - q) / b    其中 p = 胜率, q = 1 - p, b = 赔率
半凯利 = f* / 2          ← 推荐策略
四凯利 = f* / 4          ← 极度保守

f* ≤ 0 时显示"不建议投入"（红色警示）
```

### 8.6 股息回报预估

```
1. 取近 5 年股息率 [r1, r2, r3, r4, r5]
2. avg_rate = mean(r1..r5)
3. trend_rate = 线性回归预测 year6 / year7
4. 预估回报：
   保守 = avg_rate × current_price × 持有年数
   趋势 = trend_rate × current_price × 持有年数
```

### 8.7 参考数据反算

```
Buy_PE  = Buy_Price  / EPS_TTM
Buy_Yield = DPS / Buy_Price × 100
Sell_PE = Sell_Price / EPS_TTM
Sell_Yield = DPS / Sell_Price × 100
Current_PE = Current / EPS_TTM
Current_Yield = DPS / Current × 100
```

---

## 九、架构设计

```
┌────────────── Browser (React 18 + TDesign + ECharts) ────────┐
│  StockListPage | StockDetailPage | ChatPage | SettingsPage    │
│                     Vite dev proxy → /api                      │
└───────────────────────────┬───────────────────────────────────┘
                            │
          ┌─────────────────▼──────────────────┐
          │  Express (Port 3000)               │
          │  ├ /api/stocks CRUD    → SQLite    │ ← better-sqlite3
          │  ├ /api/chat SSE       → Agent SDK │ ← @tencent-ai/agent-sdk
          │  ├ /api/sessions       → SQLite    │ ← 原模板
          │  ├ Proxy → Python                  │ ← http-proxy-middleware
          └─────────────────┬──────────────────┘
                            │ HTTP localhost:8000
          ┌─────────────────▼──────────────────┐
          │  Python FastAPI (Port 8000)        │
          │  ├ /internal/refresh → AKShare/Tushare 抓取
          │  ├ /internal/daily等 → SQLite 查询
          │  ├ /internal/calc    → 计算引擎
          │  ├ /internal/search  → 股票搜索
          └─────────────────┬──────────────────┘
                            │
          ┌─────────────────▼──────────────────┐
          │  SQLite (data/stockinsight.db)     │
          │  sessions | messages | stocks      │
          │  stock_daily_prices | dividends    │
          │  stock_pe_history | financial      │
          │  data_refresh_log                  │
          └───────────────────────────────────┘
```

---

## 十、开发阶段

| Phase | 内容 | 预估 |
|-------|------|------|
| **0** | PRD（腾讯文档）+ 交互原型（HTML） | ✅ 当前 |
| **1** | 基础架构：init-cbc-sdk-web → 骨架 + FastAPI 骨架 + 代理 + 新表 | 3-4 天 |
| **2** | Python 数据层：AKShare/Tushare 抓取 + 查询 + 搜索 | 3-4 天 |
| **3** | 计算引擎：反算 + 胜率 + 赔率 + 凯利 + 股息 + 单元测试 | 2-3 天 |
| **4** | 前端股票列表：Sidebar 改造 + StockCard + AddDialog | 3-4 天 |
| **5** | 前端单股测算：5 个 Section 组件 + ECharts 图表 | 4-5 天 |
| **6** | Agent 集成：单股详情 ChatTab + 上下文注入 | 1-2 天 |
| **7** | 整合测试与打磨 | 2-3 天 |
| **8** | Electron 桌面封装（Web 稳定后） | 2-3 天 |

---

## 十一、风险与应对

| 风险 | 应对策略 |
|------|----------|
| AKShare/Tushare 接口不稳定 | 重试机制 + 错误日志 + 手动刷新按钮 |
| 港股数据字段与 A 股有差异 | A 股用 AKShare / 港股用 Tushare / 统一适配层 |
| SQLite 并发读写冲突 | WAL 模式 + Express 写操作用事务 |
| 新股历史数据不足 | 最低数据量校验，不足时提示而非显示 |
| 凯利公式 f* ≤ 0 | 显示"不建议投入"红色警示 |
| Electron 打包 Python 服务 | PyInstaller 打包为 exe，随 Electron 启动 |
