// 综合研判评分 · 四模块合成回归测试
// 验证 rsCalcOverall 现由「基本面 + 技术面 + 情绪面 + 买卖测算」四块综合评分加权合成，
// 不再使用旧的「基本面+估值+趋势动能」三因素；并验证 rsGaugeHTML 渲染四模块与权重。
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = __dirname;

let pass = 0, fail = 0; const fails = [];
function check(n, c, e) { if (c) pass++; else { fail++; fails.push(n + (e !== undefined ? ' :: ' + JSON.stringify(e) : '')); } }

function makeEl() { return { _html: '', set innerHTML(v) { this._html = v; }, get innerHTML() { return this._html; }, appendChild() {}, querySelector() { return null; }, querySelectorAll() { return []; } }; }
const els = {};
const document = { getElementById(id) { if (!els[id]) els[id] = makeEl(); return els[id]; }, createElement() { return makeEl(); } };
const sb = { console, document, showDetail: function () {}, renderDetail: function () {}, getIVJudge: function () { return { text: '', cls: '' }; }, localStorage: { _m: {}, getItem(k) { return (k in this._m) ? this._m[k] : null; }, setItem(k, v) { this._m[k] = v; } }, escapeHTML: s => String(s == null ? '' : s) };
sb.window = sb; sb.globalThis = sb; vm.createContext(sb);

function load(file) { vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), sb, { filename: file }); }
function loadCapture(file, id) { let code = fs.readFileSync(path.join(ROOT, file), 'utf8'); code += '\n;globalThis.' + id + ' = (typeof ' + id + ' !== "undefined") ? ' + id + ' : null;'; vm.runInContext(code, sb, { filename: file }); }
loadCapture('real_data.js', 'REAL_STOCK_DATA'); sb.allStocks = sb.REAL_STOCK_DATA;
['js/detail.js', 'js/intrinsic.js', 'js/sixgate.js', 'js/macro_growth.js', 'js/fundamental_live.js', 'js/panels.js', 'js/panels_tech.js', 'js/panels_fund.js', 'js/panels_sent.js', 'js/research.js'].forEach(load);

const stocks = sb.allStocks;
const samples = stocks.slice(0, 6);

samples.forEach(s => {
  let o;
  try { o = sb.rsCalcOverall(s); } catch (e) { check('rsCalcOverall(' + s.symbol + ') 不抛错', false, '' + e); return; }
  check('rsCalcOverall(' + s.symbol + ') 返回对象', o && typeof o === 'object');
  check('score ∈ [0,10] (' + s.symbol + ')', o.score >= 0 && o.score <= 10, o.score);
  ['fb', 'tc', 'se', 'tr'].forEach(k => check('parts.' + k + ' ∈ [0,100] (' + s.symbol + ')', o.parts[k] >= 0 && o.parts[k] <= 100, o.parts[k]));
  const wsum = o.weights.fb + o.weights.tr + o.weights.tc + o.weights.se;
  check('四权重和 = 1 (' + s.symbol + ')', Math.abs(wsum - 1) < 1e-9, wsum);
  // 旧三因素残留检查：parts 不应再有 fundamentals/valuation/trend
  check('无旧三因素字段 (' + s.symbol + ')', !('fundamentals' in o.parts) && !('valuation' in o.parts) && !('trend' in o.parts));
  const t = sb.computeTradeScore(s);
  check('computeTradeScore ∈ [0,100] (' + s.symbol + ')', t >= 0 && t <= 100, t);
});

// 渲染层：rsGaugeHTML 应展示四模块 + 权重说明
const html = sb.rsGaugeHTML(samples[0]);
check('gauge 含「综合研判」', html.indexOf('综合研判') >= 0);
check('gauge 含「买卖测算」模块', html.indexOf('买卖测算') >= 0);
check('gauge 含「技术面」模块', html.indexOf('技术面') >= 0);
check('gauge 含「情绪面」模块', html.indexOf('情绪面') >= 0);
check('gauge 含「权重」标注', html.indexOf('权重') >= 0);
check('gauge 不再含旧「趋势动能」', html.indexOf('趋势动能') < 0);

console.log('=== qa_overall ===');
console.log('PASS', pass, '/ FAIL', fail);
if (fail) console.log('FAILS:', fails);
process.exit(fail ? 1 : 0);
