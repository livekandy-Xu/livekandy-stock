# StockInsight 历史数据加载盘点

- **日期**：2026-08-13
- **范围**：运行实例全量宇宙 `universe.py → load_full_universe()` = **65 只**（53 A + 12 港）
- **数据源**：
  - 运行时快照：`stockinsight.db → user_state.stockinsight_full_data`（每只股票含 `price_history` / `annual_financials` / `sixgate` / `dividends` 等完整载荷，共 65 只）
  - 离线 js 模块：`js/quarterly_financials.js`(QUARTERLY_FINANCIALS)、`js/live_financials.js`(LIVE_FINANCIALS)、`js/margin_data.js`(MARGIN_DATA)、`industry_data.js`(INDUSTRY_DATA)

## 盘点口径

| 类别 | 维度 | 说明 |
|---|---|---|
| 历史时间序列 | price_history / annual_financials / quarterly_financials / sixgate / live_financials / dividends / annual_dividends | 本报告核心"历史数据" |
| 非时间序列（单列标注） | industry（行业归属）、margin（融资融券）、holders（股东户数） | 结构性/实时类，不计入"未加载历史数据"主清单，但列出供补全 |

> 注：`holders_data.js` 为**合成 fallback 演示数据**（文件注释明确"合成，非真实，仅用于原型离线展示，akshare 实时数据缺失时回退"），运行时由 akshare 实时股东户数替代，**不计入缺口**。

---

## 一、已完整加载（65/65 全覆盖，无缺口）

| 维度 | 覆盖 | 校验标准 |
|---|---|---|
| 历史行情 price_history | 65/65 ✓ | `closes` 数组 ≥ 20 交易日 |
| 历史年报 annual_financials | 65/65 ✓ | 非空对象 |
| 历史季报 quarterly_financials | 65/65 ✓ | 单季(20期) + FCF 历史 |
| 六关 sixgate | 65/65 ✓ | Berkshire 六关 Checklist |
| 实时财报 live_financials | 65/65 ✓ | LIVE_FINANCIALS |

**结论**：核心历史时间序列数据在运行实例已 100% 覆盖，不存在"历史行情/财报未加载"风险。

---

## 二、缺口清单

### 1) 分红历史 `dividends` — 缺 7 只

| 代码 | 名称 | 性质判断 |
|---|---|---|
| 01810.HK | 小米集团-W | 2024 才启动分红，近期列表可能为空（合理） |
| 02097.HK | 蜜雪集团 | 上市较新（合理） |
| 03690.HK | 美团-W | 2023 才首次分红（合理） |
| 09863.HK | 零跑汽车 | 未分红（合理） |
| 09880.HK | 优必选 | 未分红（合理） |
| **600519.SH** | **贵州茅台** | **A 股高分红龙头却缺 `dividends`（却有 `annual_dividends`）→ 疑抓取缺口，建议核查** |
| **688981.SH** | **中芯国际** | 缺 `dividends` 与 `annual_dividends` 两者 → 港股分红数据疑未抓，建议核查 |

### 2) 年度分红 `annual_dividends` — 缺 6 只

与 1) 相同，除贵州茅台外：小米 / 蜜雪 / 美团 / 零跑 / 优必选 / 中芯国际。

### 3) 融资融券 `margin` — 缺 1 只

| 代码 | 名称 | 性质判断 |
|---|---|---|
| 09880.HK | 优必选 | 港股，原无融资融券数据（合理，可忽略） |

### 4) 行业归属 `industry` — 缺 51 只（仅覆盖 14 只种子）

`industry_data.js` 为**手工维护的真实行业归属 + 景气度锚点**（含真实 anchors 来源），仅覆盖内置 14 只种子股。其余 51 只（全部自选/导入股）无行业归属 → 行业对比卡 / 景气度为空。属真实缺口，建议接入自动行业分类（如 akshare `sw_industry`）补全。

---

## 三、逐只缺失维度明细（共 52 只，任一维度缺失即列入）

| 代码 | 名称 | 缺失维度 |
|---|---|---|
| 01810.HK | 小米集团-W | dividends, annual_dividends |
| 02097.HK | 蜜雪集团 | dividends, annual_dividends, industry |
| 03690.HK | 美团-W | dividends, annual_dividends, industry |
| 06049.HK | 保利物业 | industry |
| 09633.HK | 农夫山泉 | industry |
| 09863.HK | 零跑汽车 | dividends, annual_dividends, industry |
| 09880.HK | 优必选 | dividends, annual_dividends, margin, industry |
| 09961.HK | 携程集团-S | industry |
| 09992.HK | 泡泡玛特 | industry |
| 600519.SH | 贵州茅台 | dividends, industry |
| 688981.SH | 中芯国际 | dividends, annual_dividends, industry |
| 000333.SZ | 美的集团 | industry |
| 000538.SZ | 云南白药 | industry |
| 000725.SZ | 京东方A | industry |
| 000726.SZ | 鲁 泰A | industry |
| 000895.SZ | 双汇发展 | industry |
| 002043.SZ | 兔宝宝 | industry |
| 002293.SZ | 罗莱生活 | industry |
| 002327.SZ | 富安娜 | industry |
| 002352.SZ | 顺丰控股 | industry |
| 002415.SZ | 海康威视 | industry |
| 002475.SZ | 立讯精密 | industry |
| 002714.SZ | 牧原股份 | industry |
| 00700.HK | 腾讯控股 | industry |
| 01585.HK | 雅迪控股 | industry |
| 300750.SZ | 宁德时代 | industry |
| 300760.SZ | 迈瑞医疗 | industry |
| 600028.SH | 中国石化 | industry |
| 600036.SH | 招商银行 | industry |
| 600048.SH | 保利发展 | industry |
| 600066.SH | 宇通客车 | industry |
| 600309.SH | 万华化学 | industry |
| 600585.SH | 海螺水泥 | industry |
| 600600.SH | 青岛啤酒 | industry |
| 600660.SH | 福耀玻璃 | industry |
| 600795.SH | 国电电力 | industry |
| 600900.SH | 长江电力 | industry |
| 600941.SH | 中国移动 | industry |
| 600989.SH | 宝丰能源 | industry |
| 601012.SH | 隆基绿能 | industry |
| 601088.SH | 中国神华 | industry |
| 601138.SH | 工业富联 | industry |
| 601398.SH | 工商银行 | industry |
| 601615.SH | 明阳智能 | industry |
| 601668.SH | 中国建筑 | industry |
| 601717.SH | 中创智领 | industry |
| 601766.SH | 中国中车 | industry |
| 601899.SH | 紫金矿业 | industry |
| 601919.SH | 中远海控 | industry |
| 603288.SH | 海天味业 | industry |
| 688017.SH | 绿的谐波 | industry |
| 688256.SH | 寒武纪 | industry |
| 689009.SH | 九号公司-WD | industry |

---

## 四、结论与建议

1. **核心历史数据无风险**：行情 / 年报 / 季报 / 六关 / 实时财报在运行实例 65 只全部完整，"未加载历史数据"不指向这些维度。
2. **真正需补全**：
   - **分红维度**：优先核查 **贵州茅台(600519)** 与 **中芯国际(688981)**（疑抓取缺口）；其余 5 只港股新经济股缺失多属合理（未分红），建议 UI 标注"上市以来未分红"而非留空。
   - **行业归属**：51 只缺失，建议接入自动行业分类补全 `industry_data.js`（当前仅手工覆盖 14 只种子）。
   - **融资融券**：仅优必选缺失（港股无该数据），可忽略。
3. **holders（股东户数）**：当前为合成 fallback，运行时依赖 akshare 实时，不在离线缺口范畴；如需离线保全量，可纳入 fetch 管线。
