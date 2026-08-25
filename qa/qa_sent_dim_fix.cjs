'use strict';
/*
 * QA — 情绪面「多维度雷达」维度一致性回归（T2/T3/T4/T6 整改验收）
 * 工程师：寇豆码  |  QA：严过关（Yan）
 *
 * 验收目标（对应 0820 用户诉求「腾讯只有 2 维、阿里有多维」维度参差）：
 *   1. 任一股票（含港股热门股 00700.HK / 09988.HK）均返回【固定 8 轴】，
 *      维度键集合完全一致，绝不因某维度缺源而隐藏轴。
 *   2. 港股(.HK) 无东财股吧 → 股吧热度轴仍保留且 gap=true（诚实 GAP，不冒充）；
 *      A 股无股吧数据亦同理（轴保留），A/H 唯一差异仅为「数据源不同」。
 *   3. 数据齐备时（研报/新闻/换手率均存在），腾讯与阿里维度分值均可计算（非空）。
 *   4. 数据全空的最小样本（03690.HK）仍返回 8 轴（全 null/gap），证明无「缺数据即砍轴」的旧 bug。
 *   5. 无任何个股特判：4 支股票的维度键序列逐字符相同。
 *
 * 范式：Node vm 沙箱加载真实 js/panels_sent.js，注入受控桩数据，调用
 *      getSentimentData → computeSentimentDimensions，断言不变量。
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = process.env.STOCK_ROOT ? path.resolve(process.env.STOCK_ROOT) : path.resolve(__dirname, '..');
const JS_DIR = path.join(ROOT, 'js');
const SENT_SRC = path.join(JS_DIR, 'panels_sent.js');

let pass = 0, fail = 0;
const fails = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; fails.push({ name, detail }); console.log('  ❌ ' + name + (detail ? ' — ' + detail : '')); }
}

// ---------------- 受控桩数据 ----------------
// 造一段 5 年换手率日序列（16 点，含成交额 a），保证 turnover5yStats 可用、rankPct 可算。
function makeDaily(base) {
  const out = [];
  for (let i = 0; i < 16; i++) {
    out.push({ d: '202' + (i < 10 ? '0' : '1') + '-0' + ((i % 9) + 1) + '-15', t: +(base + (i % 5) * 0.3).toFixed(3), a: Math.round((base + i) * 1e8) });
  }
  return out;
}

const TURNOVER_5Y = {
  '00700.HK': { daily: makeDaily(0.5), market: 'hk', src: '腾讯自选股/新浪' },
  '09988.HK': { daily: makeDaily(0.7), market: 'hk', src: '腾讯自选股/新浪' },
  '600519.SH': { daily: makeDaily(0.4), market: 'a', src: '东方财富' }
  // 03690.HK 故意不提供换手率 → 验证 activity/turnover5y 轴仍保留（score=null），用于「全空不砍轴」断言
};

function mkReports(n) {
  const ratings = ['买入', '增持', '中性', '减持'];
  const rs = [];
  for (let i = 0; i < n; i++) rs.push({ title: '测试研报' + i, rating: ratings[i % ratings.length], targetPrice: 100 + i, org: '测试券商' });
  return rs;
}
const RESEARCH_REPORTS = {
  bySymbol: {
    '00700.HK': { reports: mkReports(6) },
    '09988.HK': { reports: mkReports(5) },
    '600519.SH': { reports: mkReports(4) }
    // 03690.HK 故意不提供研报 → 验证 report 轴仍保留（score=null）
  }
};

function mkNews(n) {
  const s = ['利好', '利空', '中性'];
  const items = [];
  for (let i = 0; i < n; i++) items.push({ title: '测试新闻' + i, sentiment: s[i % 3], url: '', time: '', source: '测试' });
  return items;
}
const NEWS_COUNT = {
  bySymbol: {
    '00700.HK': { items: mkNews(9) },
    '09988.HK': { items: mkNews(6) },
    '600519.SH': { items: mkNews(3) }
    // 03690.HK 无新闻 → news 轴保留（score=null）
  }
};

// 运行时后端抓取的个股 news（维度①新闻情绪 的喂入源，含 .sentiment 极性）
function mkRuntimeNews(n) {
  const s = ['利好', '利空', '中性'];
  const arr = [];
  for (let i = 0; i < n; i++) arr.push({ title: '实时新闻' + i, sentiment: s[i % 3] });
  return arr;
}
const RUNTIME_NEWS = {
  '00700.HK': mkRuntimeNews(9),
  '09988.HK': mkRuntimeNews(6),
  '600519.SH': mkRuntimeNews(3)
  // 03690.HK 不提供 → 新闻情绪轴保留（score=null）
};

// 股吧：刻意留空 → 所有股票（含 A 股）gubaFocus 轴均保留且 gap=true（诚实标注，不冒充）
const GUBA_SENTIMENT = {};

const DATA_META = { generatedAt: '2026-08-19' };

// ---------------- vm 沙箱 ----------------
const sandbox = {
  console,
  registerDetailTab: function () {},
  hxProvTag: function (p) { p = p || {}; return '<span>' + (p.type || '?') + '</span>'; },
  hxRenderGap: function () { return '<div class="gap"></div>'; },
  TURNOVER_5Y,
  RESEARCH_REPORTS,
  NEWS_COUNT,
  GUBA_SENTIMENT,
  DATA_META
};
const ctx = vm.createContext(sandbox);
const code = fs.readFileSync(SENT_SRC, 'utf8');
vm.runInContext(code, ctx, { filename: 'panels_sent.js' });

const EXPECTED_KEYS = ['news', 'report', 'trend', 'activity', 'turnover5y', 'gubaFocus', 'celeb', 'manual'];
const STOCKS = ['00700.HK', '09988.HK', '600519.SH', '03690.HK'];

console.log('\n=== T9 回归：情绪多维度固定 8 轴一致性 ===\n');

const results = {};
STOCKS.forEach(function (sym) {
  const s = { symbol: sym, opinion: null, news: RUNTIME_NEWS[sym] || [] };
  const sd = ctx.getSentimentData(s);
  const out = ctx.computeSentimentDimensions(s, sd);
  results[sym] = out;
  const keys = out.dims.map(function (d) { return d.key; });
  console.log('  [' + sym + '] dims=' + out.dims.length + ' keys=' + keys.join('›'));
  check(sym + ' 返回固定 8 轴', out.dims.length === 8, '实际 ' + out.dims.length);
  check(sym + ' 维度键序与基准一致', JSON.stringify(keys) === JSON.stringify(EXPECTED_KEYS), keys.join(','));
});

// 跨股票：维度键序列逐字符相同（无个股特判）
const ref = JSON.stringify(results['00700.HK'].dims.map(function (d) { return d.key; }));
STOCKS.forEach(function (sym) {
  const cur = JSON.stringify(results[sym].dims.map(function (d) { return d.key; }));
  check(sym + ' 与 00700.HK 轴集完全一致（无特判）', cur === ref, cur);
});

// 港股 gubaFocus 必须 gap（诚实标注，不冒充）
['00700.HK', '09988.HK', '03690.HK'].forEach(function (sym) {
  const g = results[sym].dims.find(function (d) { return d.key === 'gubaFocus'; });
  check(sym + ' 股吧热度轴保留且 gap=true（港股无股吧）', g && g.gap === true, g ? ('(score=' + g.score + ',gap=' + g.gap + ')') : '轴缺失');
});
// A 股无股吧数据时同样保留轴（gap=true，源侧事实）
{
  const g = results['600519.SH'].dims.find(function (d) { return d.key === 'gubaFocus'; });
  check('600519.SH 股吧热度轴保留且 gap=true（A股无股吧数据）', g && g.gap === true, g ? ('(score=' + g.score + ',gap=' + g.gap + ')') : '轴缺失');
}

// 数据齐备的港股：report / news / activity / turnover5y 均应算出分值（修复「腾讯只有 2 维」）
['00700.HK', '09988.HK'].forEach(function (sym) {
  const m = {};
  results[sym].dims.forEach(function (d) { m[d.key] = d; });
  check(sym + ' 研报评级轴有分值', m.report && m.report.score != null, 'score=' + (m.report && m.report.score));
  check(sym + ' 新闻情绪轴有分值', m.news && m.news.score != null, 'score=' + (m.news && m.news.score));
  check(sym + ' 成交活跃度轴有分值', m.activity && m.activity.score != null, 'score=' + (m.activity && m.activity.score));
  check(sym + ' 换手率分位轴有分值', m.turnover5y && m.turnover5y.score != null, 'score=' + (m.turnover5y && m.turnover5y.score));
});

// 腾讯 vs 阿里：维度一致性的直接断言（用户原话：腾讯应和阿里一样多维度）
{
  const a = results['00700.HK'].dims.map(function (d) { return d.key; });
  const b = results['09988.HK'].dims.map(function (d) { return d.key; });
  check('00700.HK 与 09988.HK 维度集合相同（修复维度参差）', JSON.stringify(a) === JSON.stringify(b), a.join(',') + ' vs ' + b.join(','));
}

// 最小样本（03690.HK 全空）：仍 8 轴，全部分值 null/ gap（旧 bug 会砍轴）
{
  const m = {};
  results['03690.HK'].dims.forEach(function (d) { m[d.key] = d; });
  const allNull = ['news', 'report', 'trend', 'activity', 'turnover5y', 'celeb', 'manual'].every(function (k) { return m[k].score == null; });
  check('03690.HK 全空时 8 轴全部保留（无砍轴）', results['03690.HK'].dims.length === 8 && allNull, 'dims=' + results['03690.HK'].dims.length);
}

console.log('\n=== 汇总 ===');
console.log('  PASS=' + pass + '  FAIL=' + fail);
if (fail) {
  console.log('\n失败项：');
  fails.forEach(function (f) { console.log('  - ' + f.name + (f.detail ? ' :: ' + f.detail : '')); });
  process.exit(1);
} else {
  console.log('  ✅ 全部通过：情绪多维度固定 8 轴，港股/腾讯与阿里维度一致，缺失数据诚实标注不砍轴。');
  process.exit(0);
}
