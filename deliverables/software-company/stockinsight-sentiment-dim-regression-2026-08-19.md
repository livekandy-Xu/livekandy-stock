# 情绪多维度雷达 · 维度一致性整改验收（T2–T6 + T9 回归）

> 主理人：齐活林（Qi）｜工程师：寇豆码（Kou）｜QA：严过关（Yan）
> 分支：`feature/persistence-foundation`｜日期：2026-08-19

## 一、用户原诉求对齐

| 诉求 | 对应整改 | 状态 |
|---|---|---|
| 腾讯(00700.HK)只有「新闻情绪+换手率分位」2维，阿里(09988.HK)有多维 → 维度参差 | T2–T6 维度统一为固定 8 轴 | ✅ 已验证 |
| 所有数据源应一致，只有港股/A股之分，热门股不该缺维 | 固定 8 轴集合 + A/H 仅数据源差异、绝不对个股特判 | ✅ 已验证 |
| 脱水研报不合格需更新/标注 | T5 保留+诚实标注（标题徽标「脱水·无原文链」）+ 说明卡解释「源侧事实非缺陷」 | ✅ 已落地 |
| 数据获取系统整理、缺失特别标注 | T6 gap 机制 + 说明卡 + 后续 T7-T8 后端 orchestrator | ● 前端已就位 / 后端待排期 |

## 二、固定 8 轴集合（顺序固定，缺源不砍轴）

```
①新闻情绪 ②研报评级 ③情绪趋势 ④成交活跃度 ⑤换手率分位 ⑥股吧热度 ⑦名人言论 ⑧我的研判
```

- 港股(.HK) 无东财股吧 → ⑥轴保留且 `gap=true`（诚实 GAP，绝不 A 股口径冒充）。
- 源不可达/暂无数据 → `score=null` 但该轴**始终保留**（消除维度参差根因）。

## 三、回归结果（qa/qa_sent_dim_fix.cjs，Node vm 加载真实 panels_sent.js）

**26 / 26 PASS**

关键断言：
- 00700.HK 与 09988.HK 维度键集合**逐字符相同**（修复「腾讯只有 2 维」）。
- 4 支股票（00700.HK / 09988.HK / 600519.SH / 03690.HK）维度键序列完全一致 → **无个股特判**。
- 港股股吧轴恒 `gap=true`；A 股无股吧数据时同规则保留。
- 数据齐备的港股：研报/新闻/成交活跃度/换手率分位四轴均可算出分值。
- 最小空样本(03690.HK 全无研报/新闻/换手率)：仍 8 轴、全部分值 null → **旧「缺数据即砍轴」bug 已消除**。

## 四、已改动文件（均未提交，等验收）

| 文件 | 改动 |
|---|---|
| `js/panels_sent.js` | T2-T6：固定 8 轴 `computeSentimentDimensions` + `mkSentDim`/`withProv`；report→RESEARCH_REPORTS、trend→sentimentScoreFromNews、activity→activityScoreFromTurnover(TURNOVER_5Y)、港股股吧 GAP |
| `js/research_track.js` | T5：`rtTextKindLabel`「脱水」徽标 + 渲染「脱水·无原文链」诚实标注 |
| `js/section_data_rigor.js` | T5：说明卡「港股脱水=源侧事实非缺陷，评级/目标价仍真实可用」 |
| `qa/qa_sent_dim_fix.cjs` | T9 回归 harness（新增） |

## 五、待办（需用户拍板）

- **T7-T8（后端完整数据 orchestrator）**：扩展 `data_server.fetch_stock_full_data` 覆盖全部模块（研报/融资/股吧/换手率/观察/股东/事件/北向/ROE/名人/业务分部/分析师）并输出缺失报告；`HEAT_DATA` 治理（补 fetch 或退役）。涉及 `data_server.py` 改动，可能需联网 fetch，**建议作为独立阶段排期**，不在已稳定前端上冒险。
- 全局纪律：本轮改动**未提交**（延续工程纪律，等用户独立回归验收）；分支 `feature/persistence-foundation`。

## 六、红线自检

- ✅ 绝不编造：股吧港股恒 GAP、脱水诚实标注、空样本不砍轴。
- ✅ A/H 一视同仁：仅数据源差异，无个股特判/白名单。
- ✅ no-build vanilla JS：`function xxx(){}` + `typeof XXX` 探针，无模块系统。
