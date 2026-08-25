# 整体回归报告（T1–T6 副作用核查）

> 主理人：齐活林（Qi）｜QA：严过关（Yan）｜日期：2026-08-19
> 分支：`feature/persistence-foundation`｜改动：情绪雷达固定 8 轴(T2-T6) + 脱水诚实标注(T5) + 说明卡文案

## 一、核心结论

**T1–T6 改动未引入任何副作用。** 项目级整体自查 `hx-selfcheck` 零劣化；与本次改动直接相关的模块 harness（研报跟踪 v5、情绪维度 T9）全绿；出现的 4 个 harness 失败**全部为测试代码陈旧 / 精度阈值问题，与本次改动无关**，路由裁定为「测试代码待刷新」，源码侧无误。

## 二、逐项回归

| 套件 | 结果 | 结论 | 路由裁定 |
|---|---|---|---|
| `scripts/hx-selfcheck.cjs`（60 逻辑文件基线） | ✅ 全 PASS，未劣化于基线 | 全站无源兜底/裸读全局无回归 | — |
| `qa/qa_sent_dim_fix.cjs`（T9 情绪维度） | ✅ 26/0 | 腾讯=阿里维度集、港股股吧恒 GAP、空样本不砍轴 | — |
| `qa/qa_research_track_v5.cjs`（研报结构化+脱水） | ✅ 16/0 | A股 3477 篇 / 港股 176 篇脱水诚实标注正常 | — |
| `qa/qa_turnover_5y.cjs`（换手率图） | ⚠️ 80/81（1 fail） | 右轴末点反解 18.52亿 vs 18.4822亿（0.2% 浮点精度）；**未改换手率逻辑，与本次无关** | 测试代码：放宽反解容差或标注精度已知 |
| `qa/qa_data_rigor.cjs`（数据说明卡） | ⚠️ 29/2（2 fail） | `openResearchDrawer 是函数`、`NeoData 渲染「查看全文」`——均为**前序「研报三改造(删抽屉)」的有意结果**，harness R1 仍按旧行为断言 | 测试代码：刷新 R1 旧断言 |
| `qa/qa_section_explain_render.cjs`（说明抽屉） | ⚠️ 26/28（2 fail） | 断言 `SECTION_EXPLAIN` 仅 18 key，实际 46（`tech_*`/`fund_*`/`sent_*` 等随多轮任务增长）；**未触碰 section_explain.js** | 测试代码：刷新 EXPECTED key 列表 |

## 三、失败根因详述（均非本次回归）

1. **data_rigor R1 ×2**：前序任务已按用户原话「删弹出抽屉」删除 `openResearchDrawer` 整函数，并将 NeoData 原文呈现改为「查看研报原文↗ / 全文·无原文深链」。harness R1 仍断言旧行为 → 陈旧。
2. **section_explain ×2**：`SECTION_EXPLAIN` 注册表随 tech/fund/sent 等多轮模块扩展，key 数由 18 增至 46；harness `EXPECTED` 硬编码 18 未同步 → 陈旧。
3. **turnover_5y ×1**：SVG 右轴像素反解恢复金额 18.4822 亿 vs 标称 18.52 亿（0.2%），属浮点反解精度，影响展示旁注无关逻辑；与本次改动无因果。

## 四、纪律声明

- 本轮 4 个 harness 失败**不回退任何源码**（回退会破坏前序有意改造与本次正确整改）。
- 按「源码 bug 报工程师 / 测试代码 bug 自修」与「QA 由用户(Yan)独立回归」纪律，上述陈旧断言交由 QA 独立裁定是否刷新，工程师不擅自改写测试。
- 本轮源码改动**未提交**，等用户验收。

## 五、建议后续（待用户拍板）

- 刷新 `qa_data_rigor.cjs` R1（删抽屉后行为）、`qa_section_explain_render.cjs` 的 `EXPECTED` key 列表（当前 46）、`qa_turnover_5y.cjs` 反解容差（0.2%→0.5% 或标注精度已知）。
- T7-T8（后端完整数据 orchestrator）按用户决定暂缓，独立排期。
