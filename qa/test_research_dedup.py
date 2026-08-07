#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""研报去重语义一致性单测（Bug 修复回归）。

背景：`fetch_research_reports.py` 中「存储的 dedupKey」与「dedup_reports 实际合并键」
语义不一致——前者用 period（财报覆盖期，如 "26Q1"），后者用 publishTime（实际发布日）
且多带 reportType，导致同一篇研报在不同代码路径下「是否算重复」结论不同。

修复后三处次级键统一为：`机构|发布日(publishTime)|类型(reportType)|归一标题`，
唯一定义在模块级函数 `_dedup_secondary_key()`。主键 docId 逻辑保持不变。

运行：
    C:/Users/honor/.workbuddy/binaries/python/versions/3.13.12/python.exe qa/test_research_dedup.py
"""

import os
import sys
import unittest

# 让测试可独立运行：把仓库根目录（本文件父目录的父目录）加入 sys.path
_REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

import fetch_research_reports as frr  # noqa: E402


def make_report(institution="中信证券",
                period="26Q1",
                report_type="深度报告",
                publish_time="2026-04-20",
                title="公司深度：AI 算力景气延续",
                doc_id=None,
                rating=None,
                target_price=None,
                core_view=None,
                risk_points=None):
    """构造一条最小可用的研报记录（结构与 build_report 输出一致的子集）。

    Args:
        institution: 机构名。
        period: 财报覆盖期（如 "26Q1"）——修复后不应参与去重键。
        report_type: 研报类型。
        publish_time: 实际发布日字符串（"YYYY-MM-DD"）或 None。
        title: 研报标题。
        doc_id: 文档主键；None 表示走次级键兜底。
        rating: 评级，参与完整度打分。
        target_price: 目标价数值，参与完整度打分。
        core_view: 核心观点文本，参与完整度打分。
        risk_points: 风险点列表，参与完整度打分。

    Returns:
        dict: 研报记录。
    """
    return {
        "institution": institution,
        "period": period,
        "reportType": report_type,
        "rating": rating,
        "targetPrice": {"value": target_price, "currency": "¥",
                        "confidence": "high" if target_price is not None else "low",
                        "raw": None},
        "coreView": {"text": core_view, "confidence": "mid"} if core_view else None,
        "riskPoints": list(risk_points or []),
        "valuationMethod": None,
        "source": {
            "title": title,
            "docId": doc_id,
            "url": None,
            "publishTime": publish_time,
            "broker": institution,
            "rawText": None,
        },
    }


class TestDedupSecondaryKey(unittest.TestCase):
    """`_dedup_secondary_key` 本身的语义验证。"""

    def test_key_format_is_inst_publishtime_type_title(self):
        """键格式为 机构|发布日|类型|归一标题，共 4 段。"""
        r = make_report(institution="中信证券", publish_time="2026-04-20",
                        report_type="深度报告", title="公司深度：AI 算力景气延续")
        key = frr._dedup_secondary_key(r)
        parts = key.split("|")
        self.assertEqual(len(parts), 4, "次级键应为 4 段：机构|发布日|类型|归一标题")
        self.assertEqual(parts[0], "中信证券")
        self.assertEqual(parts[1], "2026-04-20")
        self.assertEqual(parts[2], "深度报告")
        self.assertEqual(parts[3], frr.normalize_title("公司深度：AI 算力景气延续"))

    def test_period_not_in_key(self):
        """period 变化不应改变次级键（period 不参与去重）。"""
        a = frr._dedup_secondary_key(make_report(period="26Q1"))
        b = frr._dedup_secondary_key(make_report(period="25Q4"))
        self.assertEqual(a, b, "period 不应参与次级去重键")

    def test_missing_publish_time_becomes_empty_segment(self):
        """publishTime 缺失时该段为空字符串，不报错。"""
        key = frr._dedup_secondary_key(make_report(publish_time=None))
        self.assertEqual(key.split("|")[1], "")

    def test_missing_report_type_becomes_empty_segment(self):
        """reportType 缺失时该段为空字符串，不报错。"""
        key = frr._dedup_secondary_key(make_report(report_type=None))
        self.assertEqual(key.split("|")[2], "")

    def test_handles_empty_and_none_input(self):
        """空输入不抛异常，返回全空 4 段键。"""
        self.assertEqual(frr._dedup_secondary_key(None), "|||")
        self.assertEqual(frr._dedup_secondary_key({}), "|||")


class TestDedupReports(unittest.TestCase):
    """`dedup_reports` 的合并行为验证（A/B/C/D 场景）。"""

    def test_A_same_everything_but_period_merges_to_one(self):
        """A：inst/title/reportType/publishTime 全同、仅 period 不同 → 合并为 1 条。"""
        r1 = make_report(period="26Q1", doc_id="DOC_A1")
        r2 = make_report(period="25Q4", doc_id="DOC_A2")
        out = frr.dedup_reports([r1, r2])
        self.assertEqual(len(out), 1,
                         "仅 period 不同不应被拆开——period 不是规范次级键的一部分")

    def test_B_same_period_different_publish_time_keeps_two(self):
        """B：同 inst + 同 period 但 publishTime 不同 → 保留 2 条。"""
        r1 = make_report(period="26Q1", publish_time="2026-04-20", doc_id="DOC_B1")
        r2 = make_report(period="26Q1", publish_time="2026-04-25", doc_id="DOC_B2")
        out = frr.dedup_reports([r1, r2])
        self.assertEqual(len(out), 2,
                         "publishTime 不同应视为两篇——publishTime 是规范次级键")
        self.assertEqual({x["source"]["publishTime"] for x in out},
                         {"2026-04-20", "2026-04-25"})

    def test_C_same_day_same_title_different_type_keeps_two(self):
        """C：同 inst + 同 publishTime + 同标题但 reportType 不同 → 保留 2 条。"""
        r1 = make_report(report_type="深度报告", doc_id="DOC_C1")
        r2 = make_report(report_type="财报点评", doc_id="DOC_C2")
        out = frr.dedup_reports([r1, r2])
        self.assertEqual(len(out), 2, "reportType 不同应视为两篇——reportType 参与次级键")
        self.assertEqual({x["reportType"] for x in out}, {"深度报告", "财报点评"})

    def test_D_same_doc_id_merges_and_keeps_more_complete(self):
        """D：同 docId 两条 → 合并为 1 条，且保留字段更完整者（主键逻辑回归）。"""
        sparse = make_report(doc_id="DOC_D", title="公司深度：AI 算力景气延续")
        rich = make_report(doc_id="DOC_D", title="公司深度：AI 算力景气延续",
                           rating="买入", target_price=188.0,
                           core_view="算力需求超预期", risk_points=["需求不及预期", "竞争加剧"])
        out = frr.dedup_reports([sparse, rich])
        self.assertEqual(len(out), 1, "同 docId 必须合并为 1 条")
        self.assertEqual(out[0]["rating"], "买入", "应保留字段更完整的那份")
        self.assertEqual(out[0]["targetPrice"]["value"], 188.0)

        # 顺序无关：反向输入结果一致
        out_rev = frr.dedup_reports([rich, sparse])
        self.assertEqual(len(out_rev), 1)
        self.assertEqual(out_rev[0]["rating"], "买入", "合并结果不应依赖输入顺序")

    def test_D2_same_doc_id_wins_over_different_secondary_key(self):
        """D 补充：docId 是主键——即使次级键不同，同 docId 仍合并为 1 条。"""
        r1 = make_report(doc_id="DOC_D2", publish_time="2026-04-20")
        r2 = make_report(doc_id="DOC_D2", publish_time="2026-04-21")
        out = frr.dedup_reports([r1, r2])
        self.assertEqual(len(out), 1, "docId 相同时次级键差异不应导致拆分")

    def test_no_doc_id_falls_back_to_secondary_key(self):
        """无 docId 时用规范次级键兜底：同键合并、异键保留。"""
        same_a = make_report(doc_id=None, period="26Q1")
        same_b = make_report(doc_id=None, period="25Q4")  # 仅 period 不同 → 同键
        diff = make_report(doc_id=None, publish_time="2026-05-01")  # 发布日不同 → 异键
        out = frr.dedup_reports([same_a, same_b, diff])
        self.assertEqual(len(out), 2, "无 docId 应按 机构|发布日|类型|归一标题 兜底去重")

    def test_empty_input_returns_empty_list(self):
        """空输入返回空列表，不抛异常。"""
        self.assertEqual(frr.dedup_reports([]), [])
        self.assertEqual(frr.dedup_reports(None), [])

    def test_title_normalization_merges_subtitle_variants(self):
        """标题归一生效：副标题 / 半角 / 全角括号差异视为同一篇（其余键相同）。

        Issue 1 修复后 `normalize_title` 同时剥离半角 `(...)` 与全角 `（...）`
        括号内容，故「XX（更新版）」与「XX」被判为同一标题。
        """
        r1 = make_report(doc_id=None, title="公司深度：AI 算力景气延续")
        r2 = make_report(doc_id=None, title="公司深度(更新版)")
        out = frr.dedup_reports([r1, r2])
        self.assertEqual(len(out), 1, "去副标题 / 去半角括号后应视为同一标题")

        # 全角括号内容现在也被剥离 → 视为同一标题（Issue 1 修复）
        r3 = make_report(doc_id=None, title="公司深度（更新版）")
        out2 = frr.dedup_reports([r1, r3])
        self.assertEqual(len(out2), 1,
                         "normalize_title 修复后剥离全角括号内容——「XX（更新版）」与「XX」应合并")


class TestStoredKeyMatchesSecondaryKey(unittest.TestCase):
    """E：存储的 dedupKey 与 `_dedup_secondary_key` 完全一致（核心一致性断言）。"""

    def test_enrich_report_type_uses_canonical_key(self):
        """enrich_report_type 补算的 dedupKey == _dedup_secondary_key。"""
        r = make_report(report_type=None, publish_time="2026-04-20",
                        title="公司深度报告：AI 算力景气延续")
        r.pop("dedupKey", None)
        out = frr.enrich_report_type(r)
        self.assertEqual(out["dedupKey"], frr._dedup_secondary_key(out),
                         "enrich_report_type 的 dedupKey 必须与规范次级键一致")
        parts = out["dedupKey"].split("|")
        self.assertEqual(len(parts), 4)
        self.assertEqual(parts[1], "2026-04-20", "第二段必须是 publishTime 而非 period")
        self.assertNotIn("26Q1", out["dedupKey"], "period 不应出现在 dedupKey 中")

    def test_stored_key_groups_same_as_dedup_reports(self):
        """存储键的分组结果与 dedup_reports 的合并结果条数一致（端到端一致性）。"""
        reports = [
            make_report(doc_id=None, period="26Q1", publish_time="2026-04-20",
                        report_type="深度报告"),
            make_report(doc_id=None, period="25Q4", publish_time="2026-04-20",
                        report_type="深度报告"),   # 仅 period 不同 → 同组
            make_report(doc_id=None, period="26Q1", publish_time="2026-04-25",
                        report_type="深度报告"),   # 发布日不同 → 另一组
            make_report(doc_id=None, period="26Q1", publish_time="2026-04-20",
                        report_type="财报点评"),   # 类型不同 → 另一组
        ]
        for r in reports:
            r["dedupKey"] = frr._dedup_secondary_key(r)

        distinct_stored_keys = {r["dedupKey"] for r in reports}
        deduped = frr.dedup_reports(reports)
        self.assertEqual(len(distinct_stored_keys), len(deduped),
                         "存储 dedupKey 的去重粒度必须与 dedup_reports 的合并粒度一致")
        self.assertEqual(distinct_stored_keys,
                         {frr._dedup_secondary_key(r) for r in deduped})


class TestNormalizeTitleFullWidthParens(unittest.TestCase):
    """Issue 1：`normalize_title` 全角括号归一（新增回归）。"""

    def test_F1_fullwidth_parens_stripped(self):
        """F1：全角括号内容被剥离——「XX深度（更新版）」== 「XX深度」，且不含「更新版」。"""
        a = frr.normalize_title("XX公司深度（更新版）")
        b = frr.normalize_title("XX公司深度")
        self.assertEqual(a, b, "全角括号内容应被剥离，两者归一后应相等")
        self.assertNotIn("更新版", a, "归一结果不应残留全角括号内的文字")

    def test_F2_halfwidth_parens_still_stripped(self):
        """F2（回归）：半角括号内容仍被剥离——「XX(2024)季报」不含 2024。"""
        t = frr.normalize_title("XX(2024)季报")
        self.assertNotIn("2024", t, "半角括号内容应继续被剥离（回归）")

    def test_F2b_mixed_parens_stripped(self):
        """F2 补充：半角/全角括号混用也应被剥离。"""
        self.assertNotIn("更新版", frr.normalize_title("XX深度(更新版）"),
                         "半角开+全角闭 应被剥离")
        self.assertNotIn("更新版", frr.normalize_title("XX深度（更新版)"),
                         "全角开+半角闭 应被剥离")

    def test_F4_dedup_merges_fullwidth_update_variant(self):
        """F4（可选）：全角标题下「XX（更新版）」与「XX」合并为 1 条。"""
        base = make_report(doc_id=None, title="龙头深度")
        variant = make_report(doc_id=None, title="龙头深度（更新版）")
        out = frr.dedup_reports([base, variant])
        self.assertEqual(len(out), 1, "全角括号变体应与原标题合并为 1 条")


class TestEnrichUnconditionalRefresh(unittest.TestCase):
    """Issue 2：`enrich_report_type` 无条件刷新旧三段 dedupKey（新增回归）。"""

    def test_F3_legacy_three_segment_key_refreshed(self):
        """F3：带旧三段键（机构|期|归一标题）的 report 经 enrich 后刷新为四段规范键，且不等于旧值。"""
        r = make_report(institution="中信证券", period="26Q1",
                        report_type="深度报告", publish_time="2026-04-20",
                        title="公司深度：AI 算力景气延续")
        # 构造存量旧三段键：机构|期|归一标题
        legacy_key = "|".join([
            r["institution"], r["period"], frr.normalize_title(r["source"]["title"]),
        ])
        r["dedupKey"] = legacy_key
        self.assertEqual(len(legacy_key.split("|")), 3, "构造前提：旧键应为 3 段")

        out = frr.enrich_report_type(r)
        parts = out["dedupKey"].split("|")
        self.assertEqual(len(parts), 4, "刷新后应为 4 段规范键")
        self.assertNotEqual(out["dedupKey"], legacy_key, "旧三段键应被无条件覆盖")
        self.assertEqual(out["dedupKey"], frr._dedup_secondary_key(out),
                         "刷新后 dedupKey 必须与规范次级键一致")
        self.assertEqual(parts[1], "2026-04-20", "第二段应为发布日 publishTime 而非期")
        self.assertEqual(parts[2], "深度报告", "第三段应为 reportType")
        self.assertNotIn("26Q1", out["dedupKey"], "period 不应出现在刷新后的键中")


if __name__ == "__main__":
    unittest.main(verbosity=2)
