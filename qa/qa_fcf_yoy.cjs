'use strict';
/**
 * QA：基本面「自由现金流 FCF 同比变化率%」
 * ---------------------------------------------------------------------------
 * 被测对象：
 *   - js/panels_fund.js  renderFreeCashFlowCard —— 卡片同比标注行：
 *        · 季度分支（单季序列 ≥4 期）：「最新季度 … 较去年同季 … ±x.x%」（单季同比，qtrackDiffSingle YTD 差分）
 *        · 年报回退分支（单季不足 4 期）：「最新年度 … 较上年 … ±x.x%」（年报同比）
 *   - js/analysis.js     hxaFcfAnnualYoy（年报口径）+ HX_METRIC_MAP.fcf.yoyCalc + hxTrendOf 接通
 *
 * 铁律：
 *   ① 口径同源——分析层 hxaFcfAnnualYoy 取年报期（period 末 4 位 == '1231'）FCF 取最近两年；
 *      面板卡片 yoy 与自身图表粒度一致（季度图 → 单季同比；年报图 → 年报同比），二者均经 qtrackDiffSingle 复算，逐位对齐渲染值。
 *   ② 诚实缺失——上年基数为 0 / 样本不足一律 null 或「不计算同比」，绝不编造。
 *   ③ 分析层不裸读全局——hxaFcfAnnualYoy 只从 facts.quarters 取数（hx-selfcheck R2 必须仍为 0）。
 *
 * 测试方式：Node vm 沙箱 + 最小桩，加载真实源码，无网络。
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const ANALYSIS_JS = path.join(ROOT, 'js', 'analysis.js');
const PANELS_FUND_JS = path.join(ROOT, 'js', 'panels_fund.js');
const QF_JS = path.join(ROOT, 'js', 'quarterly_financials.js');

let pass = 0, fail = 0;
const fails = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; fails.push({ name, detail: detail || '' }); console.log('  ❌ ' + name + (detail ? ' — ' + detail : '')); }
}
function near(a, b, eps) { return a != null && isFinite(a) && Math.abs(a - b) <= (eps == null ? 0.01 : eps); }

// ------------------------------------------------------------------ 沙箱 --
// analysis.js：自包含（不碰 DOM、不读全局数据），直接跑。
const anaCtx = { console: { log() {}, warn() {}, error() {} }, Date, Math, JSON, Object, Array, String, Number, isFinite };
anaCtx.window = anaCtx; anaCtx.globalThis = anaCtx;
vm.createContext(anaCtx);
vm.runInContext(
  fs.readFileSync(ANALYSIS_JS, 'utf8') +
  '\n;globalThis.hxaFcfAnnualYoy = hxaFcfAnnualYoy; globalThis.hxTrendOf = hxTrendOf; globalThis.HX_METRIC_MAP = HX_METRIC_MAP;',
  anaCtx, { filename: 'analysis.js' }
);
const { hxaFcfAnnualYoy, hxTrendOf, HX_METRIC_MAP } = anaCtx;

// panels_fund.js：需 fmtNum / tipAttr（panels.js 提供）+ QUARTERLY_FINANCIALS + registerDetailTab 桩。
function buildFundCtx(qfBySymbol) {
  const ctx = {
    console: { log() {}, warn() {}, error() {} },
    Math, JSON, Object, Array, String, Number, Date, isNaN, isFinite, parseFloat, parseInt,
    QUARTERLY_FINANCIALS: { meta: { source: 'QA mock' }, bySymbol: qfBySymbol },
    registerDetailTab() {},
    fmtNum(v) { return (v == null || isNaN(v)) ? '—' : (Math.round(v * 100) / 100).toString(); },
    tipAttr(s) {
      return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    },
  };
  ctx.window = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(
    fs.readFileSync(PANELS_FUND_JS, 'utf8') +
    '\n;globalThis.renderFreeCashFlowCard = renderFreeCashFlowCard; globalThis.qtrackDiffSingle = qtrackDiffSingle;',
    ctx, { filename: 'panels_fund.js' }
  );
  return ctx;
}

// facts 桩：quarters 为 hxFact 信封 {value, source}，按 report_date 降序（与 hxBuildQuarters 一致）
function mkFacts(sym, years) {
  const qs = years.slice().sort(function (a, b) { return a.year < b.year ? 1 : -1; }).map(function (y) {
    return {
      value: {
        period: y.year + '1231', label: y.year + '年报', reportDate: y.year + '-12-31',
        freeCashFlowYi: y.fcf, revenueYi: null, netProfitYi: null
      },
      source: { type: 'financial', ref: y.year + '年报', date: y.year + '-12-31', confidence: 'high' }
    };
  });
  return { symbol: sym, quarters: qs };
}
// 原始行桩（供 renderFreeCashFlowCard 用）
function mkRows(years) {
  return years.slice().sort(function (a, b) { return a.year < b.year ? 1 : -1; }).map(function (y) {
    return { period: y.year + '1231', label: y.year + '年报', report_date: y.year + '-12-31', free_cash_flow_yi: y.fcf };
  });
}

// ================================================== [1] hxaFcfAnnualYoy 口径
console.log('\n[1] hxaFcfAnnualYoy 数值口径');
{
  const r1 = hxaFcfAnnualYoy(mkFacts('T1', [{ year: '2023', fcf: 100 }, { year: '2024', fcf: 130 }]));
  check('正→正增长：100→130 = +30%', near(r1, 30), 'got ' + r1);

  const r2 = hxaFcfAnnualYoy(mkFacts('T2', [{ year: '2023', fcf: -100 }, { year: '2024', fcf: -50 }]));
  check('负→负收窄：-100→-50 = +50%（净流出收窄）', near(r2, 50), 'got ' + r2);

  const r3 = hxaFcfAnnualYoy(mkFacts('T3', [{ year: '2023', fcf: -100 }, { year: '2024', fcf: 120 }]));
  check('负→正：-100→120 = +220%（扭亏为盈）', near(r3, 220), 'got ' + r3);

  const r3b = hxaFcfAnnualYoy(mkFacts('T3b', [{ year: '2023', fcf: 100 }, { year: '2024', fcf: -20 }]));
  check('正→负：100→-20 = −120%（由盈转亏）', near(r3b, -120), 'got ' + r3b);

  const r4 = hxaFcfAnnualYoy(mkFacts('T4', [{ year: '2023', fcf: 0 }, { year: '2024', fcf: 50 }]));
  check('上年基数为 0 → null（不计算，不编造）', r4 === null, 'got ' + r4);

  const r4b = hxaFcfAnnualYoy(mkFacts('T4b', [{ year: '2023', fcf: null }, { year: '2024', fcf: 50 }]));
  check('上年 FCF 缺失 → null（样本不足）', r4b === null, 'got ' + r4b);

  const r5 = hxaFcfAnnualYoy(mkFacts('T5', [{ year: '2024', fcf: 50 }]));
  check('仅 1 年数据 → null（样本不足）', r5 === null, 'got ' + r5);

  check('facts 为空 / quarters 非数组 → null 且不抛错',
    hxaFcfAnnualYoy(null) === null && hxaFcfAnnualYoy({}) === null && hxaFcfAnnualYoy({ quarters: [] }) === null);

  // 季报期不得混入年度口径
  const mixed = mkFacts('T6', [{ year: '2023', fcf: 100 }, { year: '2024', fcf: 130 }]);
  mixed.quarters.unshift({
    value: { period: '20250331', label: '2025一季报', reportDate: '2025-03-31', freeCashFlowYi: 999 },
    source: { type: 'financial', ref: '2025一季报' }
  });
  check('季报期（0331）不参与年度同比：仍为 +30%', near(hxaFcfAnnualYoy(mixed), 30), 'got ' + hxaFcfAnnualYoy(mixed));
  check('传入季报行时返回 null（不把年度同比错挂到季度行）',
    hxaFcfAnnualYoy(mixed, { period: '20250331' }) === null);
  check('传入最新年报行时返回同比值', near(hxaFcfAnnualYoy(mixed, { period: '20241231' }), 30));
}

// ============================================ [2] hxTrendOf 接通 yoyCalc
console.log('\n[2] HX_METRIC_MAP.fcf.yoyCalc 与 hxTrendOf 接通');
{
  check('HX_METRIC_MAP.fcf.yoyCalc 已挂载且为函数', typeof HX_METRIC_MAP.fcf.yoyCalc === 'function');
  check('HX_METRIC_MAP.fcf.yoyKey 仍为 null（数据源确无该字段）', HX_METRIC_MAP.fcf.yoyKey === null);
  check('revenue/profit 未被误伤（仍走 yoyKey，无 yoyCalc）',
    HX_METRIC_MAP.revenue.yoyKey === 'yoyRevenue' && !HX_METRIC_MAP.revenue.yoyCalc &&
    HX_METRIC_MAP.profit.yoyKey === 'yoyProfit' && !HX_METRIC_MAP.profit.yoyCalc);

  const facts = mkFacts('T7', [{ year: '2023', fcf: 100 }, { year: '2024', fcf: 130 }]);
  const t = hxTrendOf(facts, 'fcf');
  const expect = hxaFcfAnnualYoy(facts);
  check('hxTrendOf(fcf).available === true', t.available === true);
  check('hxTrendOf(fcf).latest 非 null 且 == hxaFcfAnnualYoy', near(t.latest, expect), 'latest=' + t.latest + ' expect=' + expect);
  check('hxTrendOf(fcf).latestLabel 指向最新年报（避免年/季错位）', t.latestLabel === '2024年报', 'got ' + t.latestLabel);
  const yoyCnt = t.series.filter(function (p) { return p.yoy !== null; }).length;
  check('series 中仅最新年报一项带 yoy（其余保持 null）', yoyCnt === 1, 'count=' + yoyCnt);
  check('hxTrendOf(fcf).text 含同比百分比', /\+?30\.00%|30\.00%/.test(t.text), t.text);
  check('hxTrendOf(fcf).basedOn 非空（结论带源）', Array.isArray(t.basedOn) && t.basedOn.length > 0);

  const t2 = hxTrendOf(mkFacts('T8', [{ year: '2024', fcf: 50 }]), 'fcf');
  check('样本不足时降级为「仅有最新值 + 同比数据缺失」', t2.available === true && /同比数据缺失/.test(t2.text), t2.text);
}

// ============================================ [3] 面板卡片真实渲染同比行
console.log('\n[3] renderFreeCashFlowCard 同比标注行');
{
  const ctx = buildFundCtx({
    'A.SZ': mkRows([{ year: '2023', fcf: 100 }, { year: '2024', fcf: 130 }]),
    'B.SZ': mkRows([{ year: '2023', fcf: -100 }, { year: '2024', fcf: 120 }]),
    'C.SZ': mkRows([{ year: '2023', fcf: 100 }, { year: '2024', fcf: -20 }]),
    'D.SZ': mkRows([{ year: '2023', fcf: 0 }, { year: '2024', fcf: 50 }]),
    'E.SZ': mkRows([{ year: '2024', fcf: 50 }]),
    'F.SZ': []
  });
  const htmlA = ctx.renderFreeCashFlowCard({ symbol: 'A.SZ' });
  check('含「较上年」标注行', htmlA.indexOf('较上年') >= 0);
  check('同比数值以 <b> 高亮渲染 +30.0%', /<b style="color:var\(--up\)">\+30\.0%<\/b>/.test(htmlA),
    (htmlA.match(/<b[^>]*>[^<]*<\/b>/) || ['(无)'])[0]);
  check('语义词「净流入扩大」', htmlA.indexOf('净流入扩大') >= 0);
  check('同比行位于 legend 之后、note 之前',
    htmlA.indexOf('fq-legend') < htmlA.indexOf('fcf-yoy-line') &&
    htmlA.indexOf('fcf-yoy-line') < htmlA.indexOf('class="note"'));

  const htmlB = ctx.renderFreeCashFlowCard({ symbol: 'B.SZ' });
  check('负转正标「扭亏为盈」且为 --up 色 +220.0%',
    htmlB.indexOf('扭亏为盈') >= 0 && /var\(--up\)">\+220\.0%/.test(htmlB));

  const htmlC = ctx.renderFreeCashFlowCard({ symbol: 'C.SZ' });
  check('正转负标「由盈转亏」且为 --down 色 -120.0%',
    htmlC.indexOf('由盈转亏') >= 0 && /var\(--down\)">-120\.0%/.test(htmlC), 'got ' + (htmlC.match(/<b[^>]*>[^<]*<\/b>/) || [''])[0]);

  const htmlD = ctx.renderFreeCashFlowCard({ symbol: 'D.SZ' });
  check('上年基数为 0 → 如实说明「不计算同比」，不出现百分比',
    htmlD.indexOf('不计算同比') >= 0 && htmlD.indexOf('较上年') < 0);

  const htmlE = ctx.renderFreeCashFlowCard({ symbol: 'E.SZ' });
  check('仅 1 年数据 → 不输出同比行（柱图仍在）',
    htmlE.indexOf('fcf-yoy-line') < 0 && htmlE.indexOf('<svg') >= 0);

  const htmlF = ctx.renderFreeCashFlowCard({ symbol: 'F.SZ' });
  check('无数据 → 仍走「不适用（无现金流量数据）」降级（未被改动破坏）',
    htmlF.indexOf('不适用（无现金流量数据）') >= 0 && htmlF.indexOf('fcf-yoy-line') < 0);
}

// ====================================== [4] 真实数据抽样（js/quarterly_financials.js）
console.log('\n[4] 真实数据抽样（不改数据层，只读校验）');
{
  const qfCtx = { console: { log() {} } };
  qfCtx.window = qfCtx; qfCtx.globalThis = qfCtx;
  vm.createContext(qfCtx);
  vm.runInContext(fs.readFileSync(QF_JS, 'utf8') + '\n;globalThis.__QF = QUARTERLY_FINANCIALS;', qfCtx, { filename: 'quarterly_financials.js' });
  const by = (qfCtx.__QF && qfCtx.__QF.bySymbol) || {};
  const ctx = buildFundCtx(by);

  const syms = Object.keys(by);
  let covered = 0, rendered = 0, mismatch = [];
  // 复刻卡片分支判定（与 renderFreeCashFlowCard 同源）：
  //   单季序列 qData≥4 → 季度分支：单季同比（最新季 vs 去年同季，qtrackDiffSingle YTD 差分）；
  //   qData<4     → 年报分支：年报同比（最新年报 1231 vs 上一年报），该口径与测试原 exp 一致。
  // 两者均经 qtrackDiffSingle 复算，逐位对齐卡片渲染值，杜绝口径漂移。
  function qtrOf(p) { var mm = String(p).slice(4, 8); return ({ '0331': 'Q1', '0630': 'Q2', '0930': 'Q3', '1231': 'Q4' })[mm]; }
  syms.forEach(function (sym) {
    const rows = (by[sym] || []).slice().sort(function (a, b) { return String(a.period) < String(b.period) ? -1 : 1; });
    // 复刻 series / qData（A 股：单季 FCF 可得即入列；港股走 opCF 代理，本测试仅覆盖 A 股）
    const series = [];
    rows.forEach(function (r) {
      if (!qtrOf(r.period)) return;
      const s = ctx.qtrackDiffSingle(rows, r.period);
      // 与卡片同源：A 股取真实单季 FCF；港股 capex 半年度致单季 FCF 不可得 → 透明回退单季经营现金流(opCF) 代理
      let val = null, isProxy = false;
      if (s.fcf != null) { val = s.fcf; isProxy = false; }
      else if (s.opCF != null) { val = s.opCF; isProxy = true; }
      if (val != null) series.push({ period: String(r.period), year: parseInt(String(r.period).slice(0, 4), 10), mmdd: String(r.period).slice(4, 8), val: val, isProxy: isProxy });
    });
    const qData = series.slice(Math.max(0, series.length - 20));
    const html = ctx.renderFreeCashFlowCard({ symbol: sym });

    let exp = null, degraded = false;
    if (qData.length >= 4) {
      // 季度分支：最新季 vs 去年同季
      const last = qData[qData.length - 1];
      const prevS = ctx.qtrackDiffSingle(rows, (last.year - 1) + last.mmdd);
      const prevVal = last.isProxy ? prevS.opCF : prevS.fcf;
      if (prevVal == null || prevVal === 0 || !isFinite(prevVal)) degraded = true;
      else exp = (last.val - prevVal) / Math.abs(prevVal) * 100;
    } else {
      // 年报分支：aData=年报 1231 近 8 期，最新 vs 上一
      const aData = rows
        .filter(function (r) { return String(r.period).slice(-4) === '1231' && r.free_cash_flow_yi != null; })
        .map(function (r) { return { year: String(r.period).slice(0, 4), val: Number(r.free_cash_flow_yi) }; })
        .sort(function (a, b) { return a.year < b.year ? -1 : 1; })
        .slice(Math.max(0, rows.filter(function (r) { return String(r.period).slice(-4) === '1231' && r.free_cash_flow_yi != null; }).length - 8));
      if (aData.length < 2) return; // 年报不足 2 期 → 卡片走「不适用」降级，无同比行
      const cur = aData[aData.length - 1], prev = aData[aData.length - 2];
      if (prev.val === 0 || !isFinite(prev.val)) degraded = true;
      else exp = (cur.val - prev.val) / Math.abs(prev.val) * 100;
    }

    if (degraded) {
      covered++;
      if (html.indexOf('不计算同比') >= 0) rendered++; else mismatch.push(sym + ' 降级但未标不计算同比');
      return;
    }
    if (exp === null) { // 既非降级、亦无同比（理论不出现）：要求无同比行
      covered++;
      if (html.indexOf('fcf-yoy-line') < 0) rendered++; else mismatch.push(sym + ' 意外渲染同比行');
      return;
    }
    covered++;
    const m = html.match(/<b style="color:var\(--(up|down|muted[^)]*)\)">([+-]?[\d.]+)%<\/b>/);
    if (!m) { mismatch.push(sym + ' 未渲染同比'); return; }
    if (Math.abs(Number(m[2]) - exp) > 0.05) { mismatch.push(sym + ' 值不符 got=' + m[2] + ' exp=' + exp.toFixed(1)); return; }
    if ((exp > 0 && m[1] !== 'up') || (exp < 0 && m[1] !== 'down')) { mismatch.push(sym + ' 配色不符 ' + m[1]); return; }
    rendered++;
  });
  check('真实数据中存在 ≥2 年年报 FCF 的个股（覆盖 ' + covered + '/' + syms.length + '）', covered > 0);
  check('全部覆盖个股同比数值与配色均正确（' + rendered + '/' + covered + '）',
    covered > 0 && rendered === covered, mismatch.slice(0, 5).join(' | '));

  // 分析层与面板层口径一致（同一真实个股）
  const sample = syms.filter(function (sym) {
    return by[sym].filter(function (r) { return r.period && String(r.period).slice(-4) === '1231' && r.free_cash_flow_yi != null; }).length >= 2;
  })[0];
  if (sample) {
    const facts = {
      symbol: sample,
      quarters: by[sample].slice().sort(function (a, b) {
        return String(b.report_date || b.period).localeCompare(String(a.report_date || a.period));
      }).map(function (r) {
        return {
          value: { period: r.period, label: r.label || r.period, reportDate: r.report_date || null, freeCashFlowYi: r.free_cash_flow_yi },
          source: { type: 'financial', ref: r.label || r.period, date: r.report_date || null }
        };
      })
    };
    const annual = by[sample]
      .filter(function (r) { return r.period && String(r.period).slice(-4) === '1231' && r.free_cash_flow_yi != null; })
      .map(function (r) { return { year: String(r.period).slice(0, 4), val: Number(r.free_cash_flow_yi) }; })
      .sort(function (a, b) { return a.year < b.year ? -1 : 1; });
    const cur = annual[annual.length - 1], prev = annual[annual.length - 2];
    const exp = ((cur.val - prev.val) / Math.abs(prev.val)) * 100;
    check('分析层 hxaFcfAnnualYoy(' + sample + ') 与面板同源口径一致', near(hxaFcfAnnualYoy(facts), exp, 0.0001),
      'got ' + hxaFcfAnnualYoy(facts) + ' exp ' + exp);
    check('hxTrendOf(' + sample + ", 'fcf').latest 非 null", hxTrendOf(facts, 'fcf').latest !== null);
  }
}

// ====================================== [5] 架构护栏：分析层不裸读全局
console.log('\n[5] 架构护栏');
{
  const kw = /\b(RESEARCH_REPORTS|NEWS_COUNT|QUARTERLY_FINANCIALS|BUSINESS_SEGMENTS|ROE_HISTORY|REAL_STOCK_DATA|allStocks)\b/;
  const comment = /^\s*(\/\/|\*|\/\*)/;
  let bare = 0;
  fs.readFileSync(ANALYSIS_JS, 'utf8').split('\n').forEach(function (ln) { if (kw.test(ln) && !comment.test(ln)) bare++; });
  check('analysis.js 裸读全局行数为 0（hx-selfcheck R2）', bare === 0, 'count=' + bare);
}

console.log('\n==== FCF 同比 QA: ' + pass + ' passed, ' + fail + ' failed ====');
if (fail) { console.log('失败项:'); fails.forEach(function (f) { console.log(' - ' + f.name + (f.detail ? ' :: ' + f.detail : '')); }); }
process.exit(fail ? 1 : 0);
