// qa/qa_fund_layout.cjs — 验证基本面面板布局重构（用户 5 项指令）
// Part A：renderFundamentalPanel 段顺序（vm + jsdom，stub 所有渲染函数，仅校验装配顺序）
// Part B：research2.js r2EarningsCheck 年报 / 季报 pane 均不再含原文入口（已归集至底部财报原文）
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('✅ ' + name); }
  else { fail++; console.log('❌ ' + name + (extra ? '  → ' + extra : '')); }
}

// ---------- 通用 stub 工厂 ----------
function marker(m) { return function () { return m; }; }

// ============================================================
// Part A：面板装配顺序
// ============================================================
(function partA() {
  const dom = new JSDOM('<!DOCTYPE html><html><body><div id="tab-fund"></div></body></html>');
  const sandbox = {
    console,
    document: dom.window.document,
    window: dom.window,
    setTimeout: (fn) => { try { fn(); } catch (e) {} },
    // 渲染函数 stub → 可定位的标记串
    renderSectionNav: marker('[[NAV]]'),
    renderAssessmentGauge: marker('[[GAUGE]]'),
    renderFundVerdict: marker('[[VERDICT]]'),
    renderFundOverviewCard: marker('[[OVERVIEW]]'),
    renderForwardPECard: marker('[[FPE]]'),
    renderSixgateQualityCard: marker('[[SIXGATE]]'),
    renderDividendCard: marker('[[DIV]]'),
    renderFinancialTrendCard: marker('[[TREND]]'),
    renderRegionSplitCard: marker('[[REGION]]'),
    renderQuarterlyCard: marker('[[QUARTERLY]]'),
    renderProfitQualityCard: marker('[[PROFITQUAL]]'),
    renderIndustryCard: marker('[[INDUSTRY]]'),
    renderPolicyPlaceholder: marker('[[POLICY]]'),
    renderFundHighlightsRisks: marker('[[HIGHRISK]]'),
    renderFreeCashFlowCard: marker('[[FCFCARD]]'),
    // 工具/辅助 stub
    isHKStock: () => false,
    calcSixGate: () => ({ noData: false, overall: { text: 'ok' } }),
    computeFundScore: () => ({ score: 80, label: '良好', detail: '' }),
    rsRenderSubset: () => {},
    loadFundFilings: () => {},
    renderReportNotes: () => {},
    initDetailNavSpy: () => {},
    noteDecorateDetailTab: () => {},
    decorateSectionExplainDetailTab: () => {},
    decorateDataRigorDetailTab: () => {},
    registerDetailTab: () => {},
    FUND_NAV_ITEMS: [['fundOverview', '概览']],
    FUND_MODULES: {},
  };
  vm.createContext(sandbox);
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'panels_fund.js'), 'utf8');
  vm.runInContext(src, sandbox, { filename: 'panels_fund.js' });

  // panels_fund.js 内部定义的渲染函数会覆盖沙箱 stub；加载后统一改回 marker，
  // 仅保留 renderFundamentalPanel 真实（用于校验装配顺序）。
  const OVERRIDE = {
    renderSectionNav: '[[NAV]]',
    renderAssessmentGauge: '[[GAUGE]]',
    renderFundVerdict: '[[VERDICT]]',
    renderFundOverviewCard: '[[OVERVIEW]]',
    renderForwardPECard: '[[FPE]]',
    renderSixgateQualityCard: '[[SIXGATE]]',
    renderDividendCard: '[[DIV]]',
    renderFinancialTrendCard: '[[TREND]]',
    renderRegionSplitCard: '[[REGION]]',
    renderQuarterlyCard: '[[QUARTERLY]]',
    renderProfitQualityCard: '[[PROFITQUAL]]',
    renderIndustryCard: '[[INDUSTRY]]',
    renderPolicyPlaceholder: '[[POLICY]]',
    renderFundHighlightsRisks: '[[HIGHRISK]]',
    renderFreeCashFlowCard: '[[FCFCARD]]',
    rsRenderSubset: null,
    loadFundFilings: null,
    renderReportNotes: null,
    initDetailNavSpy: null,
    noteDecorateDetailTab: null,
    decorateSectionExplainDetailTab: null,
    decorateDataRigorDetailTab: null,
    registerDetailTab: null,
    computeFundScore: { score: 80, label: '良好', detail: '' },
    calcSixGate: { noData: false, overall: { text: 'ok' } },
    isHKStock: false,
  };
  Object.keys(OVERRIDE).forEach(function (k) {
    const v = OVERRIDE[k];
    sandbox[k] = (v === null) ? function () {} : (typeof v === 'string' ? marker(v) : function () { return v; });
  });

  const s = { symbol: '000333.SZ', currency: '¥' };
  sandbox.renderFundamentalPanel(s);
  const html = dom.window.document.getElementById('tab-fund').innerHTML;

  const idxVerdictSeg = html.indexOf('id="fundVerdict"');
  const idxOverviewSeg = html.indexOf('id="fundOverview"');
  const idxTrendSeg = html.indexOf('id="fundTrend"');
  const idxIndustrySeg = html.indexOf('id="fundIndustry"');
  const idxHighRiskSeg = html.indexOf('id="fundHighRisk"');
  const idxDeepSeg = html.indexOf('id="fundDeep"');
  const idxReportNotesSeg = html.indexOf('id="fundReportNotes"');

  const idxFPE = html.indexOf('id="fundForwardPE"');
  const idxConsensus = html.indexOf('id="consensusBox"');
  const idxDiv = html.indexOf('[[DIV]]');
  const idxRegion = html.indexOf('[[REGION]]');
  const idxFCF = html.indexOf('id="freeCashFlowBox"');
  const idxQuarterly = html.indexOf('[[QUARTERLY]]');
  const idxEarn = html.indexOf('id="earningsCheckBox"');
  const idxMetrics = html.indexOf('id="fundMetrics"');
  const idxFilings = html.indexOf('id="fundFilingsBox"');
  const idxIndustryCard = html.indexOf('[[INDUSTRY]]');
  const idxIndustryTrend = html.indexOf('id="industryTrendBox"');
  const idxPeer = html.indexOf('id="peerCompareBox"');
  const idxPolicy = html.indexOf('[[POLICY]]');
  const idxBiz = html.indexOf('id="bizModelBox"');
  const idxSell = html.indexOf('id="sellsideBox"');
  const idxGauge = html.indexOf('[[GAUGE]]');
  const idxVerdict = html.indexOf('[[VERDICT]]');

  ok('A1 合并段 fundVerdict 存在于顶部（位于 ①公司概况之前）',
    idxVerdictSeg >= 0 && idxOverviewSeg >= 0 && idxVerdictSeg < idxOverviewSeg,
    'verdictSeg=' + idxVerdictSeg + ' overview=' + idxOverviewSeg);
  ok('A2 gauge（基本面评估）位于合并段内',
    idxGauge > idxVerdictSeg && idxGauge < idxOverviewSeg);
  ok('A3 verdict（综合评价）位于合并段内',
    idxVerdict > idxVerdictSeg && idxVerdict < idxOverviewSeg);
  ok('A4 fundVerdict id 仅出现 1 次（内层 card 已改名 fundVerdictCard，无重复 id）',
    (html.match(/id="fundVerdict"/g) || []).length === 1);

  // ① 公司概况与估值：盈利一致预期 在 预期市盈率·倒推 下、分红 上
  ok('A5 盈利一致预期(consensusBox) 在 概览段 内、预期市盈率 之后、分红 之前',
    idxOverviewSeg < idxFPE && idxFPE < idxConsensus && idxConsensus < idxDiv,
    [idxOverviewSeg, idxFPE, idxConsensus, idxDiv].join(','));

  // ② 趋势段内顺序：region < FCF < quarterly < 财报体检 < 关键财务指标 < 财报原文
  ok('A6 顺序：region < FCF < quarterly < 财报体检 < 财报原文',
    idxRegion < idxFCF && idxFCF < idxQuarterly && idxQuarterly < idxEarn && idxEarn < idxFilings,
    [idxRegion, idxFCF, idxQuarterly, idxEarn, idxFilings].join(','));
  ok('A7 关键财务指标(fundMetrics) 在 财报体检 之后、财报原文 之前',
    idxEarn < idxMetrics && idxMetrics < idxFilings,
    [idxEarn, idxMetrics, idxFilings].join(','));
  ok('A8 FCF 位于「近5年营收/利润·国内vs海外」（region）之后', idxRegion < idxFCF);
  ok('A9 财报体检（earningsCheckBox）位于 财报原文（fundFilingsBox）之前', idxEarn < idxFilings);
  ok('A10 财报体检 已移出 深度研究（位于 fundDeep 之前）',
    idxEarn >= 0 && idxDeepSeg >= 0 && idxEarn < idxDeepSeg);

  // ⑤ 行业段：行业赛道 < 行业景气 < 同业对比 < 政策分析
  ok('A11 行业赛道(industryCard) 在 行业段 内最前',
    idxIndustrySeg < idxIndustryCard && idxIndustryCard < idxIndustryTrend);
  ok('A12 行业景气(industryTrendBox) 在 政策分析 之前',
    idxIndustryTrend > idxIndustryCard && idxIndustryTrend < idxPolicy,
    [idxIndustryCard, idxIndustryTrend, idxPolicy].join(','));
  ok('A13 同业对比(peerCompareBox) 在 政策分析 上方、且位于 行业段 内',
    idxIndustrySeg < idxPeer && idxPeer < idxPolicy && idxPeer < idxHighRiskSeg,
    [idxIndustrySeg, idxPeer, idxPolicy, idxHighRiskSeg].join(','));

  // ⑨ 深度研究：仅 商业模式 + 卖方（一致预期 / 同业对比 已移出）
  ok('A14 段⑨ 标题已更新为「深度研究（商业模式 / 卖方）」且不含「同业 / 一致预期」',
    html.indexOf('深度研究（商业模式 / 卖方）') >= 0 &&
    html.indexOf('深度研究（商业模式 / 同业 / 一致预期 / 卖方）') === -1,
    'found=' + (html.indexOf('深度研究（商业模式 / 卖方）') >= 0));
  ok('A15 段⑨ 仅含 bizModelBox 与 sellsideBox，不含 consensus/peerCompare 容器',
    idxBiz > idxDeepSeg && idxBiz < idxReportNotesSeg &&
    idxSell > idxDeepSeg && idxSell < idxReportNotesSeg &&
    !(idxConsensus > idxDeepSeg && idxConsensus < idxReportNotesSeg) &&
    !(idxPeer > idxDeepSeg && idxPeer < idxReportNotesSeg),
    'biz=' + idxBiz + ' sell=' + idxSell + ' consensus=' + idxConsensus + ' peer=' + idxPeer);

  // ⑫ 财报&研报点评仍在末尾
  ok('A16 财报&研报点评(fundReportNotes) 位于最末段',
    idxReportNotesSeg > idxDeepSeg);
})();

// ============================================================
// Part B：research2.js 财报体检 原文入口（年报 / 季报 均无）
// ============================================================
(function partB() {
  const sandbox = {
    console,
    document: { getElementById: () => null },
    window: {},
    ReportAnalysis: {
      beatMiss: () => ({ hasData: false }),
      narrative: () => ({ status: 'no_filing' }),
      quarterly: () => [],
    },
    buildDisclosureLink: () => ({ url: '', label: '' }),
    ANALYST_FORECASTS: {},
    allStocks: [],
  };
  vm.createContext(sandbox);
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'research2.js'), 'utf8');
  try {
    vm.runInContext(src, sandbox, { filename: 'research2.js' });
  } catch (e) {
    ok('B0 research2.js 可加载', false, e.message);
    return;
  }
  ok('B0 research2.js 可加载并执行', typeof sandbox.r2EarningsCheck === 'function');
  ok('B0b raRenderSourceLinks 已删除（无死代码）', typeof sandbox.raRenderSourceLinks === 'undefined');

  const html = sandbox.r2EarningsCheck({ symbol: '000333.SZ' });
  const idxAnnual = html.indexOf('id="ecAnnual"');
  const idxQuarterly = html.indexOf('id="ecQuarterly"');
  ok('B1 年报 pane 与 季报 pane 均存在', idxAnnual >= 0 && idxQuarterly >= 0);

  const annualPart = html.slice(0, idxQuarterly);      // ecAnnual（含五类提要，原文入口已剔除）
  const quarterPart = html.slice(idxQuarterly);        // ecQuarterly 之后
  ok('B2 年报 pane 不再含原文入口（ec-src）', annualPart.indexOf('ec-src') === -1,
    'annualPart 含 ec-src=' + (annualPart.indexOf('ec-src') >= 0));
  ok('B3 年报 pane 不再含「原文入口」字样', annualPart.indexOf('原文入口') === -1,
    'annualPart 含 原文入口=' + (annualPart.indexOf('原文入口') >= 0));
  ok('B4 季报(近4) pane 不再含原文入口（ec-src）', quarterPart.indexOf('ec-src') === -1,
    'quarterPart 含 ec-src=' + (quarterPart.indexOf('ec-src') >= 0));
  ok('B5 季报(近4) pane 无「原文入口」字样', quarterPart.indexOf('原文入口') === -1);
})();

console.log('\n结果: PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail ? 1 : 0);
