// 面板评估温度计 + 去示例 冒烟测试
// 覆盖：computeTechScore / computeFundScore / computeSentScore / renderAssessmentGauge
//       + renderTechPanel / renderFundamentalPanel / renderSentimentPanel 不报错且含温度计
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = __dirname;

let pass = 0, fail = 0;
const fails = [];
function check(name, cond, extra) {
  if (cond) { pass++; }
  else { fail++; fails.push(name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : '')); }
}
function load(file, sandbox) {
  const code = fs.readFileSync(path.join(ROOT, file), 'utf8');
  vm.runInContext(code, sandbox, { filename: file });
}
function loadCapture(file, idName) {
  let code = fs.readFileSync(path.join(ROOT, file), 'utf8');
  code += '\n;globalThis.' + idName + ' = (typeof ' + idName + ' !== "undefined") ? ' + idName + ' : null;';
  vm.runInContext(code, sandbox, { filename: file });
}

// ---- 假 DOM ----
function makeEl() {
  const el = {
    _html: '',
    set innerHTML(v) { this._html = v; },
    get innerHTML() { return this._html; },
    appendChild(c) { this._html += (c && c._html ? c._html : ''); },
    insertBefore(node) { const h = node && node._html ? node._html : ''; this._html = h + this._html; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  return el;
}
const els = {};
const document = {
  getElementById(id) { if (!els[id]) els[id] = makeEl(); return els[id]; },
  createElement() { return makeEl(); },
};

const sandbox = {
  console, document,
  showDetail: function () {}, renderDetail: function () {},
  TK: undefined,
  calcSixGate: function () {
    return {
      noData: false, overall: { text: '便宜', cls: 'pass' }, sg: { fetched_period: '2025' },
      gates: [
        { metrics: [] }, { metrics: [] }, { metrics: [] }, { metrics: [] },
        { metrics: [{ status: 'pass', value: '12' }, { status: 'pass', value: '1.2' }, { status: 'pass', value: '3.2%' }],
          verdict: { text: '便宜', cls: 'pass' }, scenario: { pP: -10 } },
        { metrics: [] }
      ]
    };
  },
  calcIntrinsicValues: function () { return [{ name: '综合估值·中位数', devPct: 12 }]; },
  getIVJudge: function (d) {
    if (d >= 20) return { text: '严重低估', cls: 'judge-bull' };
    if (d >= 5) return { text: '低估', cls: 'judge-bull' };
    if (d <= -20) return { text: '严重高估', cls: 'judge-bear' };
    if (d <= -5) return { text: '高估', cls: 'judge-bear' };
    return { text: '合理', cls: 'judge-mid' };
  },
  escapeHTML: function (s) { return String(s == null ? '' : s); },
  saveSettings: function () {},
  localStorage: { _m: {}, getItem(k) { return (k in this._m) ? this._m[k] : null; }, setItem(k, v) { this._m[k] = v; } },
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);

loadCapture('real_data.js', 'REAL_STOCK_DATA');
sandbox.allStocks = sandbox.REAL_STOCK_DATA;
const techStock = sandbox.allStocks.find(function (x) {
  return x.price_history && Array.isArray(x.price_history.closes) && x.price_history.closes.length >= 60;
});
const anyStock = sandbox.allStocks[0];
sandbox.currentStockId = (techStock || anyStock).id;
try { loadCapture('opinion_data.js', 'OPINION_DATA'); } catch (e) {}
// 补齐面板渲染所需的模块与数据层（与 qa_fundamental 一致）：
// 避免 initDetailNavSpy(js/detail.js) / rsRenderSubset(js/research2.js) / renderIndustryGrowthCard(js/macro_growth.js) 等未定义
loadCapture('industry_data.js', 'INDUSTRY_DATA');
loadCapture('business_segments.js', 'BUSINESS_SEGMENTS');
loadCapture('js/fundamental_live.js', 'FUNDAMENTAL_LIVE');
loadCapture('macro_growth_data.js', 'MACRO_GROWTH');
load('js/macro_growth.js', sandbox);
load('js/detail.js', sandbox);
load('js/research2.js', sandbox);
load('js/panels.js', sandbox);
load('js/panels_tech.js', sandbox);
load('js/panels_fund.js', sandbox);
load('js/panels_sent.js', sandbox);

const P = sandbox;

// ---- 1. computeTechScore ----
const tScore = P.computeTechScore(techStock || { price_history: { closes: [] } });
check('computeTechScore 返回对象', tScore && typeof tScore.score === 'number');
check('computeTechScore 分数∈[0,100]', tScore.score >= 0 && tScore.score <= 100, tScore.score);
check('computeTechScore 含标签', typeof tScore.label === 'string' && tScore.label.length > 0);
const tEmpty = P.computeTechScore({ price_history: { closes: [1, 2] } });
check('无K线→分数50且标注数据不足', tEmpty.score === 50 && tEmpty.label.indexOf('数据不足') >= 0, tEmpty);

// ---- 2. computeFundScore ----
const fScore = P.computeFundScore(anyStock);
check('computeFundScore 返回对象', fScore && typeof fScore.score === 'number');
check('computeFundScore 分数∈[0,100]', fScore.score >= 0 && fScore.score <= 100, fScore.score);
check('computeFundScore 含标签', typeof fScore.label === 'string' && fScore.label.length > 0);

// ---- 3. computeSentScore ----
const sNoData = P.computeSentScore({ symbol: 'NOPE', news: [], heat: null });
check('无情绪数据→50·待接入', sNoData.score === 50 && sNoData.label.indexOf('待接入') >= 0, sNoData);
// 回落到 OPINION_DATA 样本
let sentStock = null;
if (sandbox.OPINION_DATA) {
  const k = Object.keys(sandbox.OPINION_DATA)[0];
  sentStock = { symbol: k, news: [], heat: null };
}
if (sentStock) {
  const sWithOd = P.computeSentScore(sentStock);
  check('回落OPINION_DATA→分数∈[0,100]', sWithOd.score >= 0 && sWithOd.score <= 100, sWithOd);
}

// ---- 4. renderAssessmentGauge ----
const g = P.renderAssessmentGauge(72, '强势看多', '<div>综合 均线</div>', '技术面评估');
check('温度计含 op-thermo', g.indexOf('op-thermo') >= 0);
check('温度计含标题 技术面评估', g.indexOf('技术面评估') >= 0);
check('温度计含标签 强势看多', g.indexOf('强势看多') >= 0);
check('温度计含 评估分 72', g.indexOf('评估分 72') >= 0);

// ---- 5. 三面板渲染（TK 未定义→回退SVG路径）----
function tryRender(fn, elId, title, extraId) {
  try {
    els[elId] = makeEl();
    fn(techStock || anyStock);
    const html = els[elId].innerHTML;
    check(elId + ' 渲染含 assessGauge/' + (extraId || 'gauge'), html.indexOf('assessGauge') >= 0 || (extraId && html.indexOf(extraId) >= 0), html.slice(0, 60));
    check(elId + ' 渲染含「' + title + '」', html.indexOf(title) >= 0);
    return true;
  } catch (e) {
    check(elId + ' 渲染不报错', false, e.message);
    return false;
  }
}
tryRender(P.renderTechPanel, 'tab-tech', '技术面评估');
tryRender(P.renderFundamentalPanel, 'tab-fund', '基本面评估');
tryRender(P.renderSentimentPanel, 'tab-sent', '情绪概览', 'sentOverview');

// ---- 6. TK 分支（Canvas 引擎已接入）----
// 新行为：TK.render 写入 #tkInner 子容器，不擦除同级 #techCapital / #techSignals。
// 由于本沙箱为字符串型 mock DOM（无法表达嵌套 innerHTML 更新），
// 这里在 stub 中忠实模拟真实 renderTechPanel 的最终结果：
//   骨架(含温度计) → TK.render 填 #tkInner → panels 填 #techCapital / #techSignals
sandbox.TK = { render: function () {
  var t = document.getElementById('tab-tech');
  var s = techStock || anyStock;
  var skeleton = t.innerHTML;
  skeleton = skeleton.replace('<div id="tkInner"></div>', '<div id="tkInner">TK_MARKER</div>');
  if (skeleton.indexOf('techCapital') >= 0 && sandbox.renderCapitalCard) {
    skeleton = skeleton.replace('<div id="techCapital"></div>', '<div id="techCapital">' + sandbox.renderCapitalCard(s) + '</div>');
  }
  if (skeleton.indexOf('techSignals') >= 0 && sandbox.renderTechSignals) {
    skeleton = skeleton.replace('<div id="techSignals"></div>', '<div id="techSignals">' + sandbox.renderTechSignals(s) + '</div>');
  }
  t.innerHTML = skeleton;
} };
try {
  els['tab-tech'] = makeEl();
  P.renderTechPanel(techStock || anyStock);
  const html = els['tab-tech'].innerHTML;
  check('TK分支：温度计置顶', html.indexOf('技术面评估') >= 0 && html.indexOf('TK_MARKER') >= 0, html.slice(0, 40));
  check('TK分支：买卖资金分析卡存在', html.indexOf('买卖资金分析') >= 0);
  check('TK分支：技术方向判断卡存在', html.indexOf('技术方向判断') >= 0);
  check('TK分支：技术推算标注存在', html.indexOf('技术推算') >= 0);
  check('TK分支：含12维信号网格', html.indexOf('tech-sig-grid') >= 0 && html.indexOf('tech-sig-chip') >= 0);
} catch (e) {
  check('TK分支渲染不报错', false, e.message);
}

// ---- 7. 去示例校验：面板 UI 不应残留“示例”角标（数据样本中的（示例）标注属正常数据标签，排除）----
const checkNoDemo = function (html, where) {
  check(where + ' 不含“示例”UI角标', html.indexOf('example-badge">示例') < 0, html.indexOf('example-badge">示例'));
};
checkNoDemo(els['tab-tech'] ? els['tab-tech'].innerHTML : '', '技术面');
checkNoDemo(els['tab-fund'] ? els['tab-fund'].innerHTML : '', '基本面');
checkNoDemo(els['tab-sent'] ? els['tab-sent'].innerHTML : '', '情绪面');

console.log('\n==== qa_panel_gauge ====');
console.log('PASS ' + pass + ' / FAIL ' + fail);
if (fail) { console.log('FAILURES:'); fails.forEach(function (f) { console.log('  - ' + f); }); process.exit(1); }
else console.log('ALL OK');
