// ============= 财报体检分析层 (report_analysis.js) · #134 =============
// 纯分析层：只消费系统既有真实数据对象，不碰 DOM、不产出 HTML。
// 数据源：
//   REPORT_NARRATIVE  —— 年报五类原文提要（gen_report_narrative.py 抽取，逐句摘录不改写）
//   ANALYST_FORECASTS —— 分析师一致预期净利增速（同花顺/经济通真实聚合）
//   QUARTERLY_FINANCIALS / hxFacts —— 季报三大报表关键指标
//   allStocks         —— 全样本中位数基准（六关 profit_growth / revenue_growth）
// 产出：BEAT/MISS 双基准判定（vs 一致预期 + vs 全样本中位）+ 年报/季报结构化取数。
//
// 护栏（遵循 analysis.js 精神，但本层直接消费「已生成的真实数据文件」——与 ANALYST_FORECASTS
// 在 research2.js 中的用法一致，这些数据文件即系统事实源，无需再经 hxFacts 包裹）：
//   字段存在才用，缺失则回退；绝不编造、绝不近似冒充；抽不到的章节由 UI 层走 hxRenderGap 诚实留空。

(function (global) {
  'use strict';

  // 净利增速全样本中位（全宇宙 sixgate.profit_growth，缓存一次）
  var _pgMedianCache = null;
  function sampleProfitMedian() {
    if (_pgMedianCache) return _pgMedianCache;
    var list = (typeof allStocks !== 'undefined' && Array.isArray(allStocks)) ? allStocks : [];
    var arr = [];
    list.forEach(function (x) {
      if (x && x.sixgate && x.sixgate.profit_growth != null && isFinite(x.sixgate.profit_growth)) {
        arr.push(x.sixgate.profit_growth);
      }
    });
    arr.sort(function (a, b) { return a - b; });
    var n = arr.length, m = Math.floor(n / 2);
    var med = n ? (n % 2 ? arr[m] : (arr[m - 1] + arr[m]) / 2) : null;
    _pgMedianCache = { median: med, n: n };
    return _pgMedianCache;
  }

  // 营收增速全样本中位（复用 computeSampleStats 的 rg 排序数组）
  function sampleRevenueMedian() {
    try {
      if (typeof computeSampleStats === 'function') {
        var st = computeSampleStats();
        if (st && st.rg && st.rg.sorted && st.rg.sorted.length) {
          var s = st.rg.sorted, n = s.length, m = Math.floor(n / 2);
          return { median: n % 2 ? s[m] : (s[m - 1] + s[m]) / 2, n: n };
        }
      }
    } catch (e) {}
    return { median: null, n: 0 };
  }

  // 判定：actual 相对 bench 的偏差（阈值 thr 百分点）
  // 返回 'beat'(超预期) / 'miss'(不及预期) / 'inline'(基本持平) / 'na'(无基准)
  function judge(val, bench, thr) {
    thr = (thr == null) ? 2 : thr;
    if (val == null || bench == null) return 'na';
    var d = val - bench;
    if (d > thr) return 'beat';
    if (d < -thr) return 'miss';
    return 'inline';
  }

  // 年报五类提要（清洗后的 bySymbol 结构）
  function narrative(sym) {
    if (typeof REPORT_NARRATIVE === 'undefined' || !REPORT_NARRATIVE) return null;
    var by = REPORT_NARRATIVE.bySymbol || {};
    return by[sym] || null;
  }

  // 一致预期净利增速
  function analyst(sym) {
    if (typeof ANALYST_FORECASTS === 'undefined' || !ANALYST_FORECASTS) return null;
    var by = ANALYST_FORECASTS.bySymbol || {};
    return by[sym] || null;
  }

  // 最近 n 个季报（hxFacts 优先，回退 QUARTERLY_FINANCIALS）
  function quarterly(sym, n) {
    n = n || 4;
    var rows = null;
    if (typeof hxFacts === 'function') {
      try {
        var f = hxFacts(sym);
        if (f && Array.isArray(f.quarters) && f.quarters.length) {
          rows = f.quarters
            .map(function (q) { return (q && q.value && q.value.raw) ? q.value.raw : null; })
            .filter(Boolean);
        }
      } catch (e) {}
    }
    if (!rows && typeof QUARTERLY_FINANCIALS !== 'undefined' && QUARTERLY_FINANCIALS &&
        QUARTERLY_FINANCIALS.bySymbol && Array.isArray(QUARTERLY_FINANCIALS.bySymbol[sym])) {
      rows = QUARTERLY_FINANCIALS.bySymbol[sym];
    }
    if (!rows || !rows.length) return [];
    // 数据已按降序排列（最近在前），取最近 n 期
    return rows.slice(0, n);
  }

  // BEAT/MISS 双基准
  function beatMiss(s) {
    if (!s) return { hasData: false };
    var six = s.sixgate;
    var actualRev = six ? six.revenue_growth : null;
    var actualProf = six ? six.profit_growth : null;
    if (actualRev == null && actualProf == null) return { hasData: false };

    // 基准期（最新年报年份）
    var baseYear = '';
    if (s.annual_financials) {
      var ys = Object.keys(s.annual_financials).filter(function (y) { return /^\d{4}$/.test(y); });
      if (ys.length) baseYear = ys.sort()[ys.length - 1];
    }

    var cons = analyst(s.symbol);
    var consVal = cons ? cons.net_profit_growth : null;
    var pgMed = sampleProfitMedian();
    var rgMed = sampleRevenueMedian();

    return {
      hasData: true,
      baseYear: baseYear,
      actualRev: actualRev,
      actualProf: actualProf,
      consensus: consVal != null ? {
        value: consVal,
        delta: (actualProf != null ? actualProf - consVal : null),
        verdict: judge(actualProf, consVal),
        source: cons.source,
        asOf: cons.as_of
      } : null,
      profitMedian: pgMed.median != null ? {
        value: pgMed.median,
        delta: (actualProf != null ? actualProf - pgMed.median : null),
        verdict: judge(actualProf, pgMed.median),
        n: pgMed.n
      } : null,
      revenueMedian: rgMed.median != null ? {
        value: rgMed.median,
        delta: (actualRev != null ? actualRev - rgMed.median : null),
        verdict: judge(actualRev, rgMed.median),
        n: rgMed.n
      } : null
    };
  }

  global.ReportAnalysis = {
    sampleProfitMedian: sampleProfitMedian,
    sampleRevenueMedian: sampleRevenueMedian,
    narrative: narrative,
    analyst: analyst,
    quarterly: quarterly,
    beatMiss: beatMiss,
    judge: judge
  };
})(typeof window !== 'undefined' ? window : this);
