// qa/qa_tech_price_fund_quarterly.cjs — 验证技术面「价格 vs 营收/净利润」改为 5 年季度口径
// 加载：quarterly_financials.js(QUARTERLY_FINANCIALS) + panels_fund.js(getQuarterlyRows/qtrackDiffSingle)
//      + panels_tech.js(renderTechPriceFundChart/tpfRenderQuarterly)
// 验证：季度路径渲染近 20 期单季、股价按季均值对齐、单季值来自 YTD 差分、年度回退路径、缺失占位。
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

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>');
const sandbox = {
  console,
  document: dom.window.document,
  window: dom.window,
  setTimeout: (fn) => { try { fn(); } catch (e) {} },
  STOCK_LISTING: {},
  // tipAttr 仅用于生成 data-tip 属性；测试里 stub 为转义函数
  tipAttr: (s) => String(s == null ? '' : s).replace(/"/g, '&quot;'),
  // 防止潜在未定义全局导致加载失败
  MacroGrowth: undefined,
  hxFacts: undefined,
  hxProvTag: undefined,
  registerDetailTab: function () {},
};
vm.createContext(sandbox);

function load(rel) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', rel), 'utf8');
  vm.runInContext(src, sandbox, { filename: rel });
}
load('quarterly_financials.js');
load('panels_fund.js');
load('panels_tech.js');

const QF = vm.runInContext('QUARTERLY_FINANCIALS', sandbox);
const qtrackDiffSingle = vm.runInContext('qtrackDiffSingle', sandbox);
const rows002594 = (QF && QF.bySymbol && QF.bySymbol['002594.SZ']) || [];

// 构造 price_history：用 002594 的季度报告期生成对应季度的收盘价（每季 1 个采样点）
function buildPriceHistory(sym) {
  const rows = (QF.bySymbol && QF.bySymbol[sym]) || [];
  const dates = [], closes = [];
  let seed = 100;
  rows.forEach(function (r) {
    const p = String(r.period);
    const y = p.slice(0, 4), mm = p.slice(4, 6);
    dates.push(y + '-' + mm + '-15');
    seed += 7 * (rows.indexOf(r) % 3 + 1); // 单调但带波动的伪价格
    closes.push(seed);
  });
  return { dates: dates, closes: closes };
}

// ---------- Part A：季度路径 ----------
(function partA() {
  const sym = '002594.SZ';
  const s = { symbol: sym, currency: '¥', price_history: buildPriceHistory(sym) };
  const html = sandbox.renderTechPriceFundChart(s);

  ok('A1 卡片标题与 id 正确', html.indexOf('id="techPriceFund"') >= 0 &&
    html.indexOf('价格 vs 营收 / 净利润') >= 0);
  ok('A2 走季度口径（src-tag 含「真实·单季」）', html.indexOf('真实·单季') >= 0);
  ok('A3 不再标注年报口径', html.indexOf('真实·年报') < 0);

  const m = html.match(/近 (\d+) 期/);
  const nPeriods = m ? parseInt(m[1], 10) : -1;
  ok('A4 展示近 20 期（5 年季度）', nPeriods === 20, 'nPeriods=' + nPeriods);

  // 期望柱数 = 单季营收非空的季度数（数据缺口季诚实置空，不画柱）
  const sel = rows002594.slice().sort(function (a, b) {
    var pa = String(a.period), pb = String(b.period);
    return pa < pb ? -1 : (pa > pb ? 1 : 0);
  }).slice(-20);
  let expBars = 0;
  sel.forEach(function (r) { var sgl = qtrackDiffSingle(rows002594, r.period); if (sgl.revenue != null) expBars++; });
  const barCount = (html.match(/class="tpf-bar"/g) || []).length;
  ok('A5 营收柱数量 == 单季营收非空季度数（' + expBars + '）', barCount === expBars, 'bars=' + barCount);

  ok('A6 净利单季折线存在', html.indexOf('tpf-line tpf-line-prof') >= 0);
  const priceSegs = (html.match(/class="tpf-line tpf-line-price"/g) || []).length;
  ok('A7 股价季均分段连线存在（≥1 段）', priceSegs >= 1, 'segs=' + priceSegs);

  // 期望 tooltip 数 = 营收柱 + 净利圆点 + 股价圆点（每项非空才生成）
  let profN = 0, priceN = 0;
  sel.forEach(function (r) {
    var sgl = qtrackDiffSingle(rows002594, r.period);
    if (sgl.netProfit != null) profN++;
  });
  priceN = sel.length; // 合成 price_history 每季均有采样价
  var expTips = expBars + profN + priceN;
  const tipCount = (html.match(/data-tip=/g) || []).length;
  ok('A8 交互 tooltip 数 == 营收柱+净利点+股价点（' + expTips + '）', tipCount === expTips, 'tips=' + tipCount);

  // 单季值来自 YTD 差分：手算 2025Q2 = rev(20250630) − rev(20250331)
  const byPeriod = {};
  rows002594.forEach(function (r) { byPeriod[String(r.period)] = r; });
  const revH1 = byPeriod['20250630'] ? byPeriod['20250630'].revenue_yi : null;
  const revQ1 = byPeriod['20250331'] ? byPeriod['20250331'].revenue_yi : null;
  const expQ2 = (revH1 != null && revQ1 != null) ? Math.round((revH1 - revQ1) * 1e6) / 1e6 : null;
  const single = sandbox.qtrackDiffSingle(rows002594, '20250630');
  ok('A9 qtrackDiffSingle 单季营收 == YTD 差分', single.revenue != null && Math.abs(single.revenue - expQ2) < 1e-6,
    'single=' + single.revenue + ' exp=' + expQ2);

  // 股价按季对齐：25Q2 报告期 20250630 → 价格采样 '2025-06-15' 的 close（标签用 2 位年 "25Q2"）
  const idxH1 = rows002594.findIndex(function (r) { return String(r.period) === '20250630'; });
  const expPrice = buildPriceHistory(sym).closes[idxH1];
  // 从 svg 抽取 25Q2 标签附近的股价 tooltip（row.label 为 2 位年）
  const re = /25Q2 股价季均 ([\d.]+)/;
  const pm = html.match(re);
  ok('A10 股价季均对齐到对应季度', pm && Math.abs(parseFloat(pm[1]) - expPrice) < 1e-6,
    'got=' + (pm ? pm[1] : null) + ' exp=' + expPrice);

  // X 轴首/末标签应为升序（最早→最新）
  const labels = [];
  const xlRe = /class="tpf-xl">([^<]+)<\/text>/g;
  let xm; while ((xm = xlRe.exec(html)) !== null) labels.push(xm[1]);
  ok('A11 X 轴标签数 == 季度数（20）', labels.length === 20, 'labels=' + labels.length);
  ok('A12 X 轴首标签早于末标签（升序）', labels.length === 20 && labels[0] < labels[19],
    labels[0] + '..' + labels[19]);
})();

// ---------- Part B：年度回退路径 ----------
(function partB() {
  // 一个不在 QUARTERLY_FINANCIALS 里、但有年报 annual_financials 的股票 → 走 tpfRenderAnnual
  const s = {
    symbol: '999999.SZ', currency: '¥',
    annual_financials: {
      '2022': { revenue: 100, profit: 10 },
      '2023': { revenue: 120, profit: 15 },
      '2024': { revenue: 140, profit: 20 },
      '2025': { revenue: 160, profit: 25 },
      '2026': { revenue: 180, profit: 30 },
    },
    price_history: {
      dates: ['2022-06-01', '2023-06-01', '2024-06-01', '2025-06-01', '2026-06-01'],
      closes: [10, 12, 14, 16, 18],
    },
  };
  const html = sandbox.renderTechPriceFundChart(s);
  ok('B1 无季度数据→回退年报口径', html.indexOf('真实·年报') >= 0, html.indexOf('真实·年报') < 0 ? '仍走季度?' : '');
  ok('B2 年报路径展示近 5 年', /近 5 年/.test(html));
  ok('B3 年报路径渲染营收柱(5)', (html.match(/class="tpf-bar"/g) || []).length === 5);
})();

// ---------- Part C：双双缺失 → 占位 ----------
(function partC() {
  const s = { symbol: '000000.SZ', currency: '¥', price_history: { dates: [], closes: [] } };
  const html = sandbox.renderTechPriceFundChart(s);
  ok('C1 双双缺失→占位提示', html.indexOf('年报财务数据缺失') >= 0);
})();

console.log('\n=== 结果：' + pass + ' 通过 / ' + fail + ' 失败 ===');
process.exit(fail ? 1 : 0);
