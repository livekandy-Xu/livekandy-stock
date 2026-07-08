# StockInsight 数据层增量架构设计（v1.1 · 数据源接入）

> **架构师**：高见远（software-architect）
> **输入**：`PRD_data_layer.md` + 现有 v1 代码（`panels.js` / `state.js` / `app.js` / `prototype.html` / `real_data.js`）+ `a-stock-data` SKILL（V3.2.1 已验证端点）
> **范围**：数据源接入管道 `fetch_data.py → data_cache.js → merge_cache.js → panels.js 接线`。**加法原则**：`detail.js` / `app.js` / `state.js` 零改动，仅新增文件 + `panels.js` 扩展 + `prototype.html` 加两行。
> **约束**：纯静态 HTML、`file://`、无后端、无构建工具、classic `<script>` 顺序加载、共享全局作用域。

---

## 0. 设计总览与关键决策

### 0.1 已采纳的 8 项 PRD 默认推荐（主理人拍板）
| # | 决策点 | 取值 |
|---|---|---|
| 1 | 财报三表期数 | 请求 `num=8`，缓存保留**最近 4 期** |
| 2 | 新闻条数 | **20 条** |
| 3 | 资金流交易日 | **最近 60 个交易日** |
| 4 | 单只失败处理 | **维度级降级**（该维 `null`），整只保留 |
| 5 | `data_cache.js` 位置 | **项目根目录**（与 `prototype.html` / `real_data.js` 并列） |
| 6 | `volumes` 挂载点 | `s.volumes`（与 PRD §1 槽位一致） |
| 7 | `news.sentiment` | 本次**不计算**，默认 `"中性"` |
| 8 | 新闻时间格式 | 统一 `YYYY-MM-DD HH:mm` |

### 0.2 架构细化决策（本设计新增，需工程师留意）
| 决策点 | 本设计取值 | 理由 |
|---|---|---|
| ① `capital_flow` 形态 | **数组形态**（见 §2），非 PRD §2.1 标量 | 面板需「近5日主力」「单日超大/大/中/小占比」，必须 60 日数组 |
| ② `volumes` 来源 | **东财行情 day-kline**（`push2his.../kline/get`），非 fflow 端点 | fflow daykline **不含成交量**（见 §10 风险 #2） |
| ③ 新浪 source 码 | 采用 **SKILL 验证值** `lrb` / `fzb` / `llb` | PRD §1 写的 `zcbf`/`xjll` 经核对与验证源不符（见 §10 风险 #1） |
| ④ 清单来源 | `fetch_data.py` **解析 `real_data.js`** 取 symbol/market/code | 单一事实源，避免与 14 只清单硬编码分叉 |

### 0.3 数据流总览
```
[real_data.js] ──解析──▶ 14 只清单(symbol,market,code)
        │
        ├─ A股(12): 新浪财报×3 ─┐
        │           百度行业×1  ─┤
        │           东财fflow×1 ─┤(东财串行≥1s+抖动)
        │           东财行情k×1 ─┤
        │           东财新闻×1  ─┘
        └─ 港股(2): 东财新闻×1 ──(东财串行)
                    │
                    ▼
            [fetch_data.py] ──组装──▶ data_cache.js (window.STOCK_DATA_CACHE)
                                  └─▶ fetch_log.json (每只×每维状态)
                    │
   prototype.html  ──<script src="data_cache.js"> (head, real_data 后)
                    └─<script src="js/app.js"> ──init() 同步填充 allStocks
                       └─<script src="js/merge_cache.js"> 同步深合并 → s.*
                    │
                    ▼ 用户点击个股 → showDetail → renderDetail → injectDetailTabs
   panels.js 三面板改读 s.capital_flow / s.volumes / s.industry / s.news（真实值优先，MOCK 留作降级兜底）
```

---

## 1. fetch_data.py 设计

> 落盘位置：**项目根目录** `D:/WorkBuddy/StockInsight/fetch_data.py`（与现有 `fetch_financials.py` 同级，复用工程惯例）。
> 运行方式：`python fetch_data.py` → 生成 `data_cache.js` + `fetch_log.json`（均根目录）。

### 1.1 输入与清单来源
从 `real_data.js` 解析 `REAL_STOCK_DATA`（复用 `fetch_financials.py` 第 131-133 行的去注释/去前缀技巧），取每只的 `symbol` / `market` / `code` / `name`：
```python
# 伪代码：解析 real_data.js
import re, json
raw = open('real_data.js', encoding='utf-8').read()
json_str = re.sub(r'^//.+\n', '', raw)
json_str = json_str.replace('const REAL_STOCK_DATA = ', '', 1).rstrip().rstrip(';')
stocks = json.loads(json_str)
# 每只：symbol("002594.SZ"), market("sz"|"hk"), code("002594"), name
```
> 不内联 14 只清单，避免与 `real_data.js` 分叉。

### 1.2 市场分流与调用时序（含限流）
每只股票按 `market` 分流：

| 市场 | 调用链（单只内顺序） | 东财占比 |
|---|---|---|
| A股 (`sh`/`sz`) | 新浪财报(lrb→fzb→llb，间隔≈0.5s) → 百度行业(≈0.3s) → **东财 fflow**(串行) → **东财行情 kline**(串行) → **东财新闻**(串行) | 3 次东财/只 |
| 港股 (`hk`) | （跳过财报/行业/fflow/volumes，置 `null`）→ **东财新闻**(串行) | 1 次东财/只 |

**限流实现**（核心：东财所有接口统一串行入口 `em_get()`）：
```python
import time, random, requests, threading
_EM_LOCK = threading.Lock()
_EM_LAST = [0.0]   # 模块级上次东财调用时刻

def em_get(url, params=None, referer="https://quote.eastmoney.com/"):
    """东财统一串行入口：内置 ≥1s + 随机抖动(0.3–0.8s)，会话复用，UA 伪装。"""
    with _EM_LOCK:
        gap = time.time() - _EM_LAST[0]
        need = 1.0 + random.uniform(0.3, 0.8)   # 净间隔 1.3–1.8s
        if gap < need:
            time.sleep(need - gap)
        resp = _SESSION.get(url, params=params, headers={UA, Referer}, timeout=15)
        _EM_LAST[0] = time.time()
    return resp

# 新浪/百度走轻量节流（低风险，非东财）
def sina_get(url):
    time.sleep(random.uniform(0.3, 0.6))
    return requests.get(url, headers={UA}, timeout=15)
def baidu_get(url):
    time.sleep(random.uniform(0.2, 0.4))
    return requests.get(url, headers={UA}, timeout=15)
```
> **防封预算估算**：A股 12×3=36 东财 + 港股 2 = **38 次东财调用**，每次 ≥1.3s，总计 ≈ 50–68s。远低于东财「≤5/s、≤200/min」安全线。**禁并发**（`_EM_LOCK` 保证）。

### 1.3 端点构造 + 响应字段路径 + 解析逻辑

#### 1.3.1 新浪财报三表（仅 A股）
- **端点**：`https://quotes.sina.cn/cn/api/openapi.php/CompanyFinanceService.getFinanceReport2022`
- **params**：`paperCode={prefix}{code}`（prefix=`sh`/`sz`，取自 code 首位：`6/9→sh`，其余→`sz`）、`source={lrb|fzb|llb}`、`type=0`、`page=1`、`num=8`
- **响应路径**：`result.data.report_list`（dict，键=报告期字符串如 `"20260331"`，值=`{data:[{item_title, item_value, item_tongbi}, ...]}`）
- **解析**（复用 `fetch_financials.py` 第 36-68 行模式，扩展到三表 + 关键科目映射）：
```python
def sina_report(code, source) -> list[dict]:
    prefix = 'sh' if code[0] in '69' else 'sz'
    url = "https://quotes.sina.cn/cn/api/openapi.php/CompanyFinanceService.getFinanceReport2022"
    params = f"paperCode={prefix}{code}&source={source}&type=0&page=1&num=8"
    try:
        data = sina_get(f"{url}?{params}").json()
        rl = data.get("result",{}).get("data",{}).get("report_list",{}) or {}
    except Exception as e:
        log_fail(...); return None
    rows = []
    for period in sorted(rl.keys(), reverse=True)[:KEEP_PERIODS]:   # 取最近4期
        items = {it["item_title"]: it.get("item_value") for it in rl[period].get("data",[])}
        rows.append(parse_statement(source, period, items))          # 见科目映射表
    return rows or None
```
**关键科目名映射**（新浪 `item_title` 用「子串/兜底」匹配，参考 `fetch_financials.py` 的 `'营业收入' in title` 写法）：

| 报表 | source | 输出字段 | 新浪 `item_title` 匹配（优先→兜底） | 备注 |
|---|---|---|---|---|
| 利润表 | `lrb` | `营业总收入` | `营业总收入` → `营业收入` | |
| 利润表 | `lrb` | `净利润` | `归属于母公司所有者的净利润` → `净利润` | 取母公司口径 |
| 利润表 | `lrb` | `毛利率(%)` | **计算**：`(营业总收入 − 营业成本)/营业总收入×100` | 需 `营业成本` 或 `营业总成本` |
| 利润表 | `lrb` | `ROE(%)` | `加权平均净资产收益率` → `净资产收益率` | 缺失则用 `净利润/平均归母净资产`（取资产负债表归母净资产） |
| 资产负债表 | `fzb` | `资产总计` | `资产总计` | |
| 资产负债表 | `fzb` | `负债合计` | `负债合计` | |
| 资产负债表 | `fzb` | `负债率(%)` | **计算**：`负债合计/资产总计×100` | |
| 资产负债表 | `fzb` | `归母净资产` | `归属于母公司所有者权益合计` → `所有者权益合计` | 供 ROE 计算 |
| 现金流量表 | `llb` | `经营现金流净额` | `经营活动产生的现金流量净额` | 元 |
| 现金流量表 | `llb` | `投资现金流净额` | `投资活动产生的现金流量净额` | 元 |
| 现金流量表 | `llb` | `筹资现金流净额` | `筹资活动产生的现金流量净额` | 元 |
| 现金流量表 | `llb` | `自由现金流(近似)` | `经营净额 − 购建固定资产等支付的现金` | 字段可能缺，缺失置 `null` |

> 报告期统一格式化为 `YYYY-MM-DD`（如 `"20260331" → "2026-03-31"`）。数值字段原值为**元**（`item_value` 字符串 → `float`）；面板展示时再 ÷1e8 转「亿」。解析失败的科目置 `null`（不中断）。

#### 1.3.2 百度行业 / 概念（仅 A股）
- **端点**：`https://finance.pae.baidu.com/api/getrelatedblock?code={code}&market=ab`
- **响应路径**：顶层为 list；每项 `{type, list:[{name, increase, desc}, ...]}`
- **解析**（参考 SKILL §5.3 的 `str(resultCode)` 容错）：
```python
def baidu_industry(code) -> dict|None:
    url = f"https://finance.pae.baidu.com/api/getrelatedblock?code={code}&market=ab"
    try:
        data = baidu_get(url).json()
    except Exception as e:
        log_fail(...); return None
    tags, concept = [], []
    for blk in (data or []):
        items = blk.get("list") or []
        if blk.get("type") == "行业板块":
            tags += [it["name"] for it in items if it.get("name")]
        elif blk.get("type") in ("概念板块", "概念"):
            concept += [it["name"] for it in items if it.get("name")]
    if not tags and not concept:
        return None
    return {"tags": tags, "concept": concept}
```

#### 1.3.3 东财资金流 fflow（仅 A股主；港股跳过）
- **端点**：`https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get`
- **params**：`lmt=60`、`klt=101`(日)、`secid={1|0}.{code}`（`1.`=SH，`0.`=SZ）、`fields1=f1,f2,f3,f4,f5`、`fields2=f51,f52,f53,f54,f55,f56`
- **响应路径**：`data.klines`（list，每元素 `"日期,主力,小单,中单,大单,超大单"` 逗号串）
- **字段映射**（与 SKILL §4.5 一致）：`f51=日期`、`f52=主力净流入(main_net)`、`f53=小单(small)`、`f54=中单(mid)`、`f55=大单(big)`、`f56=超大单(super)`，单位**元**
```python
def em_fflow(code, market) -> dict|None:
    secid = ("1" if market=="sh" else "0") + "." + code
    params = {"lmt":60,"klt":101,"secid":secid,
              "fields1":"f1,f2,f3,f4,f5","fields2":"f51,f52,f53,f54,f55,f56",
              "ut":".news-time"}
    try:
        d = em_get(URL_FFLOW, params).json().get("data",{}) or {}
        kl = d.get("klines") or []
    except Exception as e:
        log_fail(...); return None
    if not kl: return None
    dates,main_net,super_,big,mid,small=[],[],[],[],[],[]
    for line in kl:
        p = line.split(",")
        dates.append(p[0]); main_net.append(f(p[1])); super_.append(f(p[5]))
        big.append(f(p[4])); mid.append(f(p[3])); small.append(f(p[2]))
    return {"dates":dates,"main_net":main_net,"super":super_,"big":big,
            "mid":mid,"small":small,"last_date":dates[-1]}
```
> **数组形态**（决策①）：面板需「近5日主力」与「单日超/大/中/小占比」，故缓存为 60 日数组（见 §2 的 `capital_flow`）。

#### 1.3.4 成交量 `volumes`（仅 A股；港股跳过）★ 见 §10 风险 #2
- **端点**：`https://push2his.eastmoney.com/api/qt/stock/kline/get`（东财行情日 K 线，**同源串行**）
- **params**：`lmt=60`、`klt=101`、`secid={1|0}.{code}`、`fields1=f1,f2,f3,f4,f5`、`fields2=f51,f52,f53,f54,f55,f56,f57`
- **字段映射**：`f51=日期`、`f52=开`、`f53=收`、`f54=高`、`f55=低`、`f56=成交量(手)`、`f57=成交额(元)`
- **解析**：取 `f51`(date) + `f56`(vol) → `[{date, vol}, ...×60]`，`vol` 单位**手**
> 替代方案（若东财调用预算紧张）：百度 K 线 `getstockquotation`（非东财 host，不计入东财限流），但响应解析较繁，故默认用东财行情 kline。

#### 1.3.5 东财新闻（A股 + 港股尽力）
- **端点**：`https://search-api-web.eastmoney.com/search/jsonp`
- **params（内层 JSON）**：`{"uid":"","keyword":code,"type":["cmsArticleWebOld"],"client":"web","pageIndex":1,"pageSize":20}`，外层 `cb=<随机回调名>&param=<urlencode(内层JSON)>`
- **响应路径**：JSONP 包裹 → 去 `cb(`/`)` → `d.result.cmsArticleWebOld`（**直接是列表**，SKILL §5.1 已修正）
- **解析**：
```python
def em_news(code) -> list|None:
    inner = json.dumps({"uid":"","keyword":code,"type":["cmsArticleWebOld"],
                        "client":"web","pageIndex":1,"pageSize":20}, ensure_ascii=False)
    cb = "jsonp_" + str(int(time.time()*1000))
    params = {"cb":cb, "param": inner}
    try:
        txt = em_get(URL_NEWS, params).text
        txt = txt.strip()
        if txt.startswith(cb+"("): txt = txt[len(cb)+1:-1]   # 去 JSONP 包裹
        d = json.loads(txt)
        arts = (d.get("d",{}).get("result",{}).get("cmsArticleWebOld") or [])
    except Exception as e:
        log_fail(...); return None
    out=[]
    for a in arts[:NEWS_COUNT]:   # 20 条
        out.append({
            "title": re.sub(r"<[^>]+>","", a.get("title","") or "").strip(),
            "source": a.get("mediaName") or a.get("source") or "",
            "time": normalize_news_time(a.get("date")),
            "url": a.get("url") or "",
            "sentiment": "中性",          # 决策⑦：本次不计算
        })
    return out   # 命中 0 条也返回 []（非 null，见 §2）

def normalize_news_time(raw):
    # 决策⑧：统一 YYYY-MM-DD HH:mm
    if raw is None: return ""
    s=str(raw).strip()
    if s.isdigit() and len(s)>=13:        #  epoch 毫秒
        return datetime.fromtimestamp(int(s[:13])/1000).strftime("%Y-%m-%d %H:%M")
    if len(s)>=16 and " " in s: return s[:16]      # "2026-05-17 14:30:00"
    if len(s)>=10: return s[:10]+" 00:00"           # "2026-05-17"
    return s
```
> 港股：`code` 取 6 位（`09988`），东财按代码尽力搜；命中填 `news`，未命中填 `[]`。

### 1.4 失败降级与日志
- 每个维度独立 `try/except`：失败 → 该维 `None`/`[]` + `log_fail(stock, dim, err)`，整只继续。
- 港股缺失维度（`financials`/`industry`/`capital_flow`/`volumes`）直接置 `None`（不请求）。
- 日志写入 `fetch_log.json`（结构见 §1.5）。

### 1.5 输出
**(a) `data_cache.js`**（根目录，`window.STOCK_DATA_CACHE = {...};` 形式，详见 §2）。
**(b) `fetch_log.json`**（根目录）：
```json
{
  "generated_at": "2026-07-09 12:00:00",
  "total_em_calls": 38,
  "total_elapsed_s": 62.4,
  "stocks": {
    "002594.SZ": {
      "market": "sz",
      "financials": {"status":"ok","periods":4,"elapsed_s":1.2},
      "industry":  {"status":"ok","tags":3,"concept":5,"elapsed_s":0.3},
      "capital_flow":{"status":"ok","days":60,"elapsed_s":1.1},
      "volumes":    {"status":"ok","days":60,"elapsed_s":1.0},
      "news":       {"status":"ok","count":20,"elapsed_s":1.2}
    },
    "09988.HK": {
      "market":"hk",
      "financials":{"status":"skipped"},
      "industry": {"status":"skipped"},
      "capital_flow":{"status":"skipped"},
      "volumes":   {"status":"skipped"},
      "news":      {"status":"ok","count":7,"elapsed_s":1.3}
    }
  }
}
```
> `status ∈ {ok, fail, skipped}`；`fail` 附 `error` 字段。

### 1.6 依赖说明
- **主依赖**：`requests`（与现有 `fetch_real_data.py` 一致）。安装：`pip install requests`。
- **标准库零依赖**：`json` / `re` / `time` / `random` / `datetime` / `os` / `threading`（均内置）。
- **可选降级**：若环境无 `requests`，可换 `urllib.request`（`fetch_financials.py` 即用此），仅需把 `sina_get/em_get/baidu_get` 内部替换为 `urllib.request.Request` + `urlopen`。设计上建议保留 `requests` 路径。
- **无第三方 key**：全部为公开 HTTP 接口（新浪/百度/东财），零鉴权。

---

## 2. data_cache.js 生成格式（Schema）

与 PRD §2 一致，并按决策①扩展 `capital_flow` 为数组形态。

```js
window.STOCK_DATA_CACHE = {
  // 主键 = s.symbol 原样（"002594.SZ" / "09988.HK"），与 real_data.js 严格一致
  "002594.SZ": {
    symbol: "002594.SZ",          // 必填，合并主键
    market: "sz",                 // 必填：'sh' | 'sz' | 'hk'
    financials: {                 // 财报三表（仅 A 股有值）
      income:  [ { 报告期:"2026-03-31", 营业总收入:..., 净利润:..., 毛利率:..., ROE:..., ... }, ... ×4 ],
      balance: [ { 报告期:"2026-03-31", 资产总计:..., 负债合计:..., 负债率:..., 归母净资产:..., ... }, ... ×4 ],
      cashflow:[ { 报告期:"2026-03-31", 经营现金流净额:..., 投资现金流净额:..., 筹资现金流净额:..., ... }, ... ×4 ]
    },                            // 缺失 → null
    news: [                       // 个股新闻（A 股 + 港股尽力）
      { title, source, time:"YYYY-MM-DD HH:mm", url, sentiment:"中性" }
    ],                            // 未命中 → []（空数组，非 null）
    industry: { tags:["汽车整车",...], concept:["新能源车",...] },  // 仅 A 股
    capital_flow: {               // 资金流向（仅 A 股；数组形态，决策①）
      dates:["2026-07-08",...], main_net:[...], super:[...], big:[...],
      mid:[...], small:[...], last_date:"2026-07-08"
    },                            // 缺失 → null
    volumes: [ { date:"2026-07-08", vol:123456 }, ... ×60 ]  // 单位：手
  },                              // 缺失 → null
  "09988.HK": {                   // 港股示例：仅新闻尽力，其余灰卡
    symbol:"09988.HK", market:"hk",
    financials:null, industry:null, capital_flow:null, volumes:null,
    news:[ {title,source,time,url,sentiment:"中性"}, ... ]   // 或 [] 未命中
  }
}
```

**字段必填 / 缺失表示（Schema 约定）**

| 字段 | 必填 | 缺失表示 | 说明 |
|---|---|---|---|
| `symbol` | 是 | — | 合并主键，必须与 `real_data.js` 的 symbol 完全一致 |
| `market` | 是 | — | 决定港股降级分支 |
| `financials` | A股必填 / 港股 null | `null` | 港股置 null → 面板灰卡 |
| `news` | 否 | `[]` | 未命中填 `[]`（不填 null，避免面板误判「未接入」） |
| `industry` | A股必填 / 港股 null | `null` | 港股置 null → 灰卡 |
| `capital_flow` | A股必填 / 港股 null | `null` | 港股置 null → 灰卡 |
| `volumes` | 否 | `null` | 取不到则 null → 副图灰卡 |
| `news[].sentiment` | 否 | 默认 `"中性"` | 决策⑦ |

---

## 3. merge_cache.js 设计

### 3.1 加载位置
`prototype.html` body 末 `js/app.js` **之后**（详见 §6）。`data_cache.js` 置于 head `real_data.js` 之后（先于所有逻辑脚本，仅挂载 `window.STOCK_DATA_CACHE`）。

### 3.2 合并逻辑（深合并，仅填数据不重渲染）
```js
// js/merge_cache.js  —— 纯加法，零改动 detail/app/state
(function mergeStockDataCache() {
  if (typeof STOCK_DATA_CACHE === 'undefined' || !STOCK_DATA_CACHE) return;
  if (typeof allStocks === 'undefined' || !Array.isArray(allStocks) || allStocks.length === 0) {
    // 时序兜底：若 init() 尚未同步填充，挂 DOMContentLoaded（见 §3.3）
    document.addEventListener('DOMContentLoaded', mergeStockDataCache);
    return;
  }
  const DIMS = ['financials', 'news', 'industry', 'capital_flow', 'volumes'];
  allStocks.forEach(s => {
    const c = STOCK_DATA_CACHE[s.symbol];
    if (!c) return;
    DIMS.forEach(dim => {
      // 缓存有该维（含 [] / null）→ 整体覆盖写入 s；缓存无该键则不动 s
      if (dim in c) s[dim] = c[dim];   // 数组/对象整体替换（real_data 无这些字段，安全）
    });
  });
  if (typeof window !== 'undefined' && window.console)
    console.log('[merge_cache] merged data for', allStocks.length, 'stocks');
})();
```
> **整体替换而非逐字段合并**：`real_data.js` 股票对象经核实**不含** `financials/industry/capital_flow/volumes/news` 字段（已 grep 确认 0 命中），故整体赋值正确且无副作用。

### 3.3 时序正确性论证
`prototype.html` 中 body 脚本**按书写顺序同步执行**，早于 `DOMContentLoaded`：

1. `…→ js/state.js → … → js/app.js`（第 36 行）→ `init()` 在 `app.js` 第 66 行**同步调用**，此时 `allStocks = [...REAL_STOCK_DATA] + 自选股` 已就绪（见 `state.js` 第 84-151 行）。
2. `js/merge_cache.js`（第 37 行，app.js 之后）随即**同步执行**，`allStocks` 已填充 → 立即完成深合并。
3. 首屏 `init()` 仅渲染侧栏 + 列表（`renderSidebar` / `renderStockList`），**不渲染详情面板**；三面板在用户**点击个股**后才经 `showDetail → renderDetail → injectDetailTabs → renderTechPanel/FundamentalPanel/SentimentPanel` 惰性渲染。
4. 点击发生在合并之后 → 面板读到的 `s` 已是合并后真实数据 → **首屏渲染前数据已就绪，无需重渲染**。✓

**兜底依据**：上述为同步链，正常必然就绪。仅当未来 `init()` 改为异步/延迟时，第 3.2 节的 `DOMContentLoaded` 兜底保证在 `init` 之后合并（classic 脚本均在 `DOMContentLoaded` 前跑完，`allStocks` 届时必就绪）。

### 3.4 零改动保证
- `merge_cache.js` 只向 `s` 写入 5 个数据字段，**不调用任何 `render*` / 不修改 `state.js`/`app.js`/`detail.js`**。
- 详情面板渲染时机不变（仍惰性于点击），故买卖测算输入/模式/reset 状态不受影响（沿用 `panels.js` 现有不变量）。

---

## 4. panels.js 改读接线（6 个改读点）

按 PRD §3.3，仅扩展 `panels.js`，不重写 UI。现有函数与读取点（已查 `panels.js`）：

| # | 面板 / 卡 | 现有读取点（panels.js） | 本次改读 | 灰卡条件 |
|---|---|---|---|---|
| 1 | 技术面·买卖资金卡 | `renderCapitalCard()` 读 `MOCK_TECH.capital`（L709, L710-726） | 改读 `s.capital_flow`（真实数组） | `s.capital_flow === null`（港股/失败）→ 保留现有「待接入数据源」灰卡 |
| 2 | 技术面·成交量副图 | `renderTechKline()` 硬编码占位（L540-541, L599-600 指向 `price_history.volumes`） | 改读 `s.volumes`（真实数组） | `s.volumes === null` → 灰卡「成交量·待接入」 |
| 3 | 基本面·行业赛道 | `renderIndustryPlaceholder()` 读 `s.industry.tags/prosperity/comparables`（L882-899） | 改读 `s.industry.tags`/`concept`（真实） | `s.industry === null`（港股）→ 灰卡 |
| 4 | 基本面·政策分析 | `renderPolicyPlaceholder()` 读 `s.policy`（L902-912） | **不改**（保持 v1 灰卡） | — |
| 5 | 情绪面·相关新闻 | `renderSentimentPanel()` 已读 `s.news`（L918-946） | **无需改逻辑**，merge 填 `s.news` 后自动渲染真实流 | `s.news` 为 `[]` → 现有占位（L942） |
| 6 | 情绪面·热度 | `renderSentimentPanel()` 读 `s.heat`（L950-968） | **不改**（保持 v1 灰卡） | — |

**具体改读实现要点（工程师直接动手）**：

**① `renderCapitalCard(s)`**（替换 L709-726 的 `MOCK_TECH.capital` 用法）：
```js
function renderCapitalCard(s) {
  const isHK = isHKStock(s);
  const cf = s.capital_flow;                 // 真实值（可能为 null）
  if (!cf || !Array.isArray(cf.main_net) || cf.main_net.length === 0) {
    // 灰卡：保留原「待接入数据源」+ 北向港股"—" 样式
    return renderPlaceholderCard('买卖资金分析',
      '<div class="cap-row"><span class="cap-label">主力资金净流入</span>' +
      '<span class="cap-val placeholder-text">待接入数据源</span></div>' + ..., {empty:false});
  }
  const last = cf.main_net[cf.main_net.length - 1];           // 最新主力净流入(元)
  const last5 = cf.main_net.slice(-5);                         // 近5日
  // 单日超/大/中/小占比：取最新一日四单净流入，计算占 |合计| 比例
  const i = cf.main_net.length - 1;
  const ss = [cf.super[i], cf.big[i], cf.mid[i], cf.small[i]];
  const tot = ss.reduce((a,b)=>a+Math.abs(b||0),0) || 1;
  const pct = ss.map(v => Math.abs(v||0)/tot*100);
  // 渲染：主力净流入(fmtMoney(last)) + 近5日柱状(last5) + 占比条(pct) + 北向(港股"—"/A股"待接入")
}
```

**② 成交量副图**（替换 `renderTechKline` 中 L599-600 的硬编码占位）：
```js
// 在 renderTechKline 的 volume 变量处：
const vol = s.volumes;
const volumeHTML = (!vol || !vol.length)
  ? '<div class="kline-volume"><div class="cap-sub-label">成交量（副图）</div>' +
    '<div class="placeholder-empty sm">成交量·待接入</div></div>'
  : '<div class="kline-volume"><div class="cap-sub-label">成交量（副图·近60日）</div>' +
    renderVolumeBars(vol) + '</div>';
// renderVolumeBars(vol)：vol=[{date,vol(手)}] → 取 vol 值数组画迷你柱状 SVG（复用 renderMiniTrendSVG 思路或新增内联柱）
```

**③ `renderIndustryPlaceholder(s)`**（L882-899）：
```js
const ind = s.industry;
const hasTags = ind && Array.isArray(ind.tags) && ind.tags.length;
const hasConcept = ind && Array.isArray(ind.concept) && ind.concept.length;
// 行业标签：真实 ind.tags → metric-tag 芯片；无则灰卡
// 概念板块：真实 ind.concept → metric-tag 芯片
// PE/PB分位 & 景气 & 可比公司：缓存未提供 → 保留「待接入」占位（不编造假数）
```

**⑤ 新闻**：`renderSentimentPanel` 现有逻辑已完备（L926-946 处理 `news.length` 与 `sentiment` 分布）。merge 后 `s.news` 为真实数组即自动生效；`s.news=[]` 走现有占位。**无需改动**，仅确认 merge 写入即可。

**MOCK 常量处理**（决策：保留作降级兜底）：
- `panels.js` 仅定义 `MOCK_TECH`（L34-43），无 `MOCK_FUNDAMENTAL`/`MOCK_SENTIMENT`。
- **保留 `MOCK_TECH`**：当 `s.capital_flow === null` 时，灰卡仍引用 `MOCK_TECH.capital.last5Bars.length` 决定骨架柱状数量（L714）。
- 真实字段**优先**：所有卡先判 `s.xxx` 是否存在，存在用真实值，否则回退到 MOCK/占位。
- 建议：在文件头注释标注「MOCK 仅用于港股/失败降级兜底，真实数据优先」。

---

## 5. 港股降级

判定：`isHKStock(s)`（`panels.js` L178-181，已存在，按 `market==='hk'` 或 `symbol` 结尾 `.HK`）。

| 维度 | 09988.HK / 01810.HK 处理 | 实现位置 |
|---|---|---|
| 财报三表 | 源不支持 → `financials: null` | `fetch_data.py` 跳过 + 置 null；面板灰卡 |
| 行业/概念 | 源不支持 → `industry: null` | 同上；面板灰卡 |
| 资金流向 / 成交量 | 源不支持（secid 格式不同）→ `capital_flow: null` / `volumes: null` | 同上；面板灰卡 |
| 新闻 | 东财 search 按 6 位代码尽力搜 | `fetch_data.py` 仍请求；命中填 `news`，未命中 `[]` |

> 降级视觉与逻辑沿用 v1「港股维度缺失 → 灰卡」，不编造假数字。与 v1 港股 sixgate 缺失降级一致。

---

## 6. prototype.html 加载顺序变更（精确插入位置）

当前 `prototype.html`（已读）：

```html
<head>
  <meta charset="UTF-8">
  ...
  <script src="real_data.js"></script>                    <!-- 第 7 行 -->
  <script src="business_segments.js"></script>            <!-- 第 8 行 -->
  <link rel="stylesheet" href="styles.css">
</head>
<body>
  ...
  <script src="js/app.js"></script>                       <!-- 第 36 行（末尾） -->
</body>
```

**变更 1（head，第 7 行后新增第 8 行）**：
```html
  <script src="real_data.js"></script>
  <script src="data_cache.js"></script>                   <!-- 新增：挂载 window.STOCK_DATA_CACHE（无副作用） -->
  <script src="business_segments.js"></script>
```

**变更 2（body 末，第 36 行后新增，作为最后一行）**：
```html
  <script src="js/app.js"></script>
  <script src="js/merge_cache.js"></script>               <!-- 新增：合并 STOCK_DATA_CACHE → allStocks -->
```

> 两处插入均为**纯新增**，不改任何既有行；`data_cache.js` 先于逻辑脚本、`merge_cache.js` 在 `app.js` 之后，时序保证见 §3.3。

---

## 7. 任务分解 T1–T7（有序含依赖）

> 说明：团队主理人明确要求按 T1–T7 顺序分解（数据层为强时序管道），故此处遵循主理人指令，未套用通用「≤5 任务」默认上限。每个任务为可独立验收的单元。

| Task | 名称 | 源文件（新建/产出） | 依赖 | 优先级 |
|---|---|---|---|---|
| **T1** | 编写 `fetch_data.py` | `fetch_data.py`（根目录，新建） | 无（读 `real_data.js`） | P0 |
| **T2** | 运行拉取，生成缓存 | `data_cache.js`（生成）、`fetch_log.json`（生成） | T1 | P0 |
| **T3** | 编写 `merge_cache.js` | `js/merge_cache.js`（新建） | T2（校验格式） | P0 |
| **T4** | `prototype.html` 加两行 | `prototype.html`（改 2 处） | T2, T3 | P1 |
| **T5** | `panels.js` 改读接线 | `js/panels.js`（改 6 点） | T3, T4 | P0 |
| **T6** | 样式微调 | `styles.css`（成交量柱/行业芯片样式） | T5 | P2 |
| **T7** | QA 验证 | QA 脚本 + `fetch_log.json` 复核 | T5, T6 | P0 |

**依赖图（线性管道）**：`T1 → T2 → T3 → T4 → T5 → T6 → T7`

**各任务验收要点**：
- **T1**：`fetch_data.py` 可解析 `real_data.js`、按市场分流、东财串行限流、维级降级、写出 `data_cache.js` + `fetch_log.json`。
- **T2**：`data_cache.js` 含 14 键，A股 5 维有值、港股仅 `news` 尽力其余 `null`；`fetch_log.json` 全 `ok` 或记录 `fail`（无异常中断）。
- **T3**：合并后 `allStocks[i][dim]` 等于 `STOCK_DATA_CACHE[symbol][dim]`；`detail.js`/`app.js`/`state.js` 零改动。
- **T4**：`data_cache.js` 在 `real_data.js` 后、`merge_cache.js` 在 `app.js` 后加载。
- **T5**：技术面资金卡/成交量、基本面行业、情绪面新闻改读真实值；港股灰卡；MOCK 保留兜底。
- **T6**：成交量副图柱状、行业标签芯片样式正常。
- **T7**：见 §9。

---

## 8. 共享约定（跨文件契约）

1. **symbol 主键严格匹配**：`data_cache.js` 主键 = `real_data.js` 的 `s.symbol` 原样（`"002594.SZ"` / `"09988.HK"`）。合并仅按 `s.symbol` 查表，不一致即漏合并。
2. **缺失表示**：整维度缺失 → 该字段 `null`（不写空对象）；单条新闻缺失 → `[]`（非 null）；数值类字段缺失 → `null`。
3. **time 格式统一**：新闻 `time` 一律 `YYYY-MM-DD HH:mm`（决策⑧）；财报报告期 `YYYY-MM-DD`。
4. **限流参数**：东财统一串行 `≥1s + 随机 0.3–0.8s`（净间隔 1.3–1.8s）；新浪 ≈0.3–0.6s；百度 ≈0.2–0.4s；**禁并发**。
5. **日志格式**：`fetch_log.json` 每只 × 每维 `{status, ...命中/耗时}`，`status∈{ok,fail,skipped}`。
6. **单位约定**：财报数值 / 资金流 = **元**（原值，面板展示 ÷1e8 转亿）；成交量 = **手**。
7. **UA 伪装**：所有请求带 `User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64)...`（与现有脚本一致）。
8. **失败不中断**：任一维度异常 → 置 `null`/`[]` + 记日志，整只与其它维继续。
9. **情感默认**：`news[].sentiment` 恒为 `"中性"`（决策⑦），面板分布图将全中性直至后续接情感模型。

---

## 9. QA 验证建议

**A. 单元/数据校验（Node 脚本，无需浏览器）**
```js
// qa_merge.mjs（伪代码）
import fs from 'fs';
const real = JSON.parse(fs.readFileSync('real_data.js','utf8')
                 .replace(/^const REAL_STOCK_DATA = /,'').replace(/;$/,''));
const cache = JSON.parse(fs.readFileSync('data_cache.js','utf8')
                  .replace(/^window.STOCK_DATA_CACHE = /,'').replace(/;$/,''));
const all = real;  // 模拟 allStocks
all.forEach(s=>{ const c=cache[s.symbol]; if(c) ['financials','news','industry','capital_flow','volumes'].forEach(d=>{ if(d in c) s[d]=c[d]; }); });
// 断言
real.filter(s=>!isHK(s)).forEach(s=>{
  assert(s.financials.income.length===4, 'income 4期');
  assert(Array.isArray(s.news), 'news 为数组');
  assert(s.industry && s.industry.tags.length>0, '行业有标签');
  assert(s.capital_flow.main_net.length===60, '资金流60日');
  assert(s.volumes.length===60, '成交量60日');
});
real.filter(isHK).forEach(s=>{
  assert(s.financials===null && s.industry===null && s.capital_flow===null && s.volumes===null);
  assert(Array.isArray(s.news), '港股 news 为数组');
});
```
**B. 浏览器端到端（headless，如 puppeteer）**
1. 加载 `prototype.html`（file://），等待 `DOMContentLoaded`。
2. 点击某 A股 → `switchDetailTab('tech')`：断言买卖资金卡含数值（`主力资金净流入` 非「待接入」）、成交量副图含柱状。
3. `switchDetailTab('fund')`：断言行业赛道卡含 `industry.tags` 真实芯片。
4. `switchDetailTab('sent')`：断言新闻卡含 `s.news` 真实条目（标题/时间）。
5. 点击港股（09988.HK）→ 技术面资金卡/成交量/基本面行业均呈「待接入」灰卡；新闻尽力。

**C. 东财限流未触发封禁**
- 重跑 `fetch_data.py`，复核 `fetch_log.json`：所有东财维度（`capital_flow`/`volumes`/`news`）`status==="ok"`，无 `fail`（403/429）。若个别 `fail`，检查是否触发风控并调高 `em_get` 间隔。
- 监控单次运行总时长（≈50–70s 为正常，远未触限）。

---

## 10. 风险与待确认（Anything UNCLEAR）

**风险 #1 — 新浪 source 码分歧（高，已处理）**
PRD §1 矩阵写 `source=lrb / zcbf / xjll`，但 `a-stock-data` SKILL（V3.2.1 实测有效）使用 `lrb / **fzb** / **llb**`。二者资产负债表/现金流量表码不同。
→ **本设计采用 SKILL 验证值 `fzb` / `llb`**（决策③）。**请 T2 实跑时确认**；若新浪实际返回空，立即切换为 PRD 的 `zcbf`/`xjll`（已在 `fetch_data.py` 中将 `SOURCE_MAP={'lrb':'lrb','fzb':'fzb','llb':'llb'}` 设为常量，便于切换）。建议 PM 同步修订 PRD §1 矩阵。

**风险 #2 — 东财 fflow 不含成交量（中，已处理）**
PRD §1 资金流行注「同日含成交量，可一并取」，但实测 `fflow/daykline` 的 `klines` 列（`f51–f56`）仅为日期+四单净流入，**无原始成交量**。
→ **本设计将 `volumes` 改由同源 `push2his.../kline/get`（行情日 K）取 `f56`**（决策②），并入东财串行组（每 A股 +1 次东财调用，总额 38 次仍安全）。**建议 PM 修订 PRD §1 注脚**以避免工程师误解。

**风险 #3 — 财报数值单位与展示**
新浪返回为**元**，面板现有估值卡用「亿」。资金流亦为元。→ 面板渲染时需 `÷1e8` 转亿、`fmtMoney` 处理，属 T5/T6 实现细节，已写入 §4 与 §8 约定。

**风险 #4 — 毛利率/ROE 非直接科目**
新浪利润表无「毛利率」「净资产收益率」直出项 → 按 §1.3.1 计算；若依赖项缺失则置 `null`（不编造假数）。

**风险 #5 — 港股新闻命中率**
东财 search 按 6 位代码搜，可能返回少量或 0 条；按决策返回 `[]`（非 null），面板走占位，可接受。

**假设**
- `real_data.js` 股票对象不含 `financials/industry/capital_flow/volumes/news`（已 grep 确认 0 命中）→ 合并整体替换安全。
- 运行环境可访问外网（新浪/百度/东财）；`file://` 下前端不直连（由预拉取脚本解决，符合 PRD 硬约束）。
- `requests` 已安装（或改用 `urllib` 降级路径）。

---

## 11. 设计结论

**数据层增量架构已就绪，可进入工程师实现。**

- `fetch_data.py`（T1）端点到字段路径、解析逻辑、限流、降级、日志均已具体到可动手；
- `data_cache.js` Schema（§2）与 `merge_cache.js` 时序（§3）保证零改动接入；
- `panels.js` 6 个改读点（§4）指向确切函数与行；
- 港股降级（§5）、加载顺序（§6）、T1–T7 任务链（§7）、共享约定（§8）、QA（§9）齐备；
- 仅 2 处技术分歧（新浪 source 码、fflow 成交量）已在 §10 给出处理与待 PM 修订建议，不阻塞实现。

---

## 附录 A. 类图（数据模型 + 处理组件）

```mermaid
classDiagram
    class STOCK_DATA_CACHE {
        +Object entries
    }
    class StockEntry {
        +string symbol
        +string market
        +Financials financials
        +NewsItem[] news
        +Industry industry
        +CapitalFlow capital_flow
        +VolumePoint[] volumes
    }
    class Financials {
        +ReportRow[] income
        +ReportRow[] balance
        +ReportRow[] cashflow
    }
    class ReportRow {
        +string 报告期
        +number 营业总收入
        +number 净利润
        +number 毛利率
        +number ROE
        +number 资产总计
        +number 负债合计
        +number 负债率
        +number 经营现金流净额
    }
    class NewsItem {
        +string title
        +string source
        +string time
        +string url
        +string sentiment
    }
    class Industry {
        +string[] tags
        +string[] concept
    }
    class CapitalFlow {
        +string[] dates
        +number[] main_net
        +number[] super
        +number[] big
        +number[] mid
        +number[] small
        +string last_date
    }
    class VolumePoint {
        +string date
        +number vol
    }
    STOCK_DATA_CACHE "1" *-- "14" StockEntry
    StockEntry "1" *-- "0..1" Financials
    StockEntry "1" *-- "0..*" NewsItem
    StockEntry "1" *-- "0..1" Industry
    StockEntry "1" *-- "0..1" CapitalFlow
    StockEntry "1" *-- "0..*" VolumePoint
    Financials "1" *-- "0..4" ReportRow
```

```mermaid
classDiagram
    class FetchData {
        +main()
        -stocks: list
        +run_stock(s)
    }
    class SinaFetcher {
        +sina_report(code, source) ReportRow[]
    }
    class BaiduFetcher {
        +baidu_industry(code) Industry
    }
    class EMFetcher {
        +em_get(url, params) Response
        +em_fflow(code, market) CapitalFlow
        +em_kline_vol(code, market) VolumePoint[]
        +em_news(code) NewsItem[]
    }
    class CacheBuilder {
        +write_data_cache(entries)
        +write_log(log)
    }
    class MergeEngine {
        +mergeStockDataCache()
    }
    class TechPanel {
        +renderCapitalCard(s)
        +renderTechKline(s)
    }
    class FundPanel {
        +renderIndustryPlaceholder(s)
    }
    class SentPanel {
        +renderSentimentPanel(s)
    }
    FetchData ..> SinaFetcher
    FetchData ..> BaiduFetcher
    FetchData ..> EMFetcher
    FetchData ..> CacheBuilder
    CacheBuilder ..> STOCK_DATA_CACHE : 写出 window.
    MergeEngine ..> STOCK_DATA_CACHE : 读取
    MergeEngine ..> allStocks : 写入 s.*
    TechPanel ..> allStocks : 读 s.capital_flow / s.volumes
    FundPanel ..> allStocks : 读 s.industry
    SentPanel ..> allStocks : 读 s.news
```

## 附录 B. 时序图

**B.1 拉取与生成流程**
```mermaid
sequenceDiagram
    participant F as fetch_data.py
    participant Sina as 新浪财报
    participant Baidu as 百度行业
    participant EM as 东财(串行)
    participant FS as 文件系统
    F->>F: 解析 real_data.js 取 14 只(symbol,market)
    loop 每只 A 股
        F->>Sina: lrb/fzb/llb (num=8)
        Sina-->>F: report_list → 最近4期
        F->>Baidu: getrelatedblock(code,ab)
        Baidu-->>F: tags/concept
        F->>EM: fflow daykline (secid, lmt=60)
        EM-->>F: 主力/超/大/中/小 数组
        F->>EM: kline day (secid, lmt=60)
        EM-->>F: 成交量(手)
        F->>EM: search news (code, 20条)
        EM-->>F: title/source/time/url
    end
    loop 每只港股
        F->>EM: search news (6位码)
        EM-->>F: news 或 []
    end
    F->>FS: 写 data_cache.js (window.STOCK_DATA_CACHE)
    F->>FS: 写 fetch_log.json (每只×每维状态)
```

**B.2 原型加载与合并时序（时序正确性）**
```mermaid
sequenceDiagram
    participant HTML as prototype.html
    participant App as js/app.js
    participant State as allStocks(全局)
    participant Merge as js/merge_cache.js
    participant Cache as window.STOCK_DATA_CACHE
    participant User as 用户点击
    participant Panels as panels.js 三面板
    HTML->>HTML: head: real_data.js → data_cache.js
    Note over HTML,Cache: data_cache.js 仅挂载 window.STOCK_DATA_CACHE
    HTML->>App: body 末加载并同步执行
    App->>State: init() 同步填充 allStocks (REAL_STOCK_DATA+自选)
    App->>App: renderSidebar / renderStockList (不渲染详情面板)
    HTML->>Merge: app.js 之后同步执行
    Merge->>State: allStocks 已就绪?
    Merge->>Cache: 按 s.symbol 查表
    Merge->>State: 深合并 financials/news/industry/capital_flow/volumes
    Note over Merge,State: 合并完成，无重渲染
    User->>Panels: 点击个股 → showDetail → injectDetailTabs
    Panels->>State: 读合并后 s.capital_flow / s.volumes / s.industry / s.news
    Panels->>Panels: 渲染真实数据（首屏前数据已就绪）
```

**B.3 面板读取接线（以技术面为例）**
```mermaid
sequenceDiagram
    participant Tab as switchDetailTab('tech')
    participant Tech as renderTechPanel(s)
    participant Cap as renderCapitalCard(s)
    participant Kl as renderTechKline(s)
    participant S as s (合并后)
    Tab->>Tech: 传入 s
    Tech->>Cap: 渲染资金卡
    Cap->>S: 读 s.capital_flow
    alt capital_flow !== null
        Cap->>Cap: 渲染真实主力/近5日/占比
    else null (港股/失败)
        Cap->>Cap: 灰卡「待接入」(MOCK 兜底)
    end
    Tech->>Kl: 渲染K线+副图
    Kl->>S: 读 s.volumes
    alt volumes !== null
        Kl->>Kl: 渲染成交量柱状
    else null
        Kl->>Kl: 灰卡「成交量·待接入」
    end
```
