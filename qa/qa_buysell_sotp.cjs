// 双 SOTP 合并回归测试（vm + 桩）
// 锁定 buysell.js 合并后的不变量：
//   1) 不再有 fs* 引擎 / showBuySellCalc / bsStatsHTML 死代码符号
//   2) bsRenderFragment 输出无「总股本/当前价格」汇总卡 / 「当前基准 SOTP」单行表 / 「收入占比」柱图
//      （2026-07-29 全部删除：与情景表重复 / 用户决议）
//   3) 4 只补全分部利润的股票（09988/01810/002555/300274）经 bsBaselineCalc 计算后基准估值 > 0
//   4) 增删板块后仅重渲染 SOTP 块（bsRerender 存在且不抛错）
// 运行：node qa/qa_buysell_sotp.cjs
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  => ' + JSON.stringify(extra) : '')); }
}

function fakeEl() {
  return {
    innerHTML: '', className: '', style: {}, scrollTop: 0,
    classList: { toggle(){}, add(){}, remove(){}, contains(){ return false; } },
    querySelectorAll(){ return []; }, querySelector(){ return null; },
    insertAdjacentHTML(){}, getAttribute(){ return null; }, addEventListener(){},
    outerHTML: '', dataset: {}, value: '',
  };
}
const store = new Map();
const localStorage = {
  getItem(k){ return store.has(k)?store.get(k):null; },
  setItem(k,v){ store.set(k,String(v)); },
  removeItem(k){ store.delete(k); },
  get length(){ return store.size; }, key(i){ return Array.from(store.keys())[i]||null; },
};
function getIVJudge(devPct){
  if (devPct > 20) return { text:'显著低估', cls:'judge-low' };
  if (devPct > 0) return { text:'低估', cls:'judge-low' };
  if (devPct > -20) return { text:'高估', cls:'judge-high' };
  return { text:'显著高估', cls:'judge-high' };
}
function escapeHTML(str){ return String(str==null?'':str).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }
const sandbox = {
  console, alert(){}, localStorage, escapeHTML,
  window: { addEventListener(){} },
  document: { getElementById(){ return fakeEl(); }, querySelector(){ return fakeEl(); }, createElement(){ return fakeEl(); }, addEventListener(){} },
  getIVJudge, tipAttr:(s)=>s, navigator:{ sendBeacon(){ return false; } },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

function run(code, label, bridge){
  try { vm.runInContext(code + (bridge ? '\n;' + bridge : ''), sandbox, { filename: label }); }
  catch(e){ console.error('LOAD FAIL ' + label + ': ' + e.message); process.exit(1); }
}
run(read('business_segments.js'), 'business_segments.js', 'if (typeof BUSINESS_SEGMENTS !== "undefined") globalThis.BUSINESS_SEGMENTS = BUSINESS_SEGMENTS;');
run(read('js/buysell.js'), 'js/buysell.js', 'if (typeof bsRenderFragment !== "undefined") globalThis.bsRenderFragment = bsRenderFragment; if (typeof bsBaselineCalc !== "undefined") globalThis.bsBaselineCalc = bsBaselineCalc; if (typeof bsLoadModel !== "undefined") globalThis.bsLoadModel = bsLoadModel; if (typeof bsRerender !== "undefined") globalThis.bsRerender = bsRerender; if (typeof bsSegVal !== "undefined") globalThis.bsSegVal = bsSegVal;');

const BS = sandbox.BUSINESS_SEGMENTS;
const TARGETS = ['09988.HK','01810.HK','002555.SZ','300274.SZ'];

console.log('--- 1. 死代码已移除 ---');
check('无 showBuySellCalc 符号', typeof sandbox.showBuySellCalc === 'undefined');
check('无 fs* 引擎符号（fsCalc/fsLoadModel/fsSummaryHTML/fsPieHTML/fsRenderSection 等）',
  ['fsCalc','fsLoadModel','fsSummaryHTML','fsPieHTML','fsRenderSection','fsStorageKey','fsDefaultSegments','fsSegValue','fsSegmentsTableHTML','fsSaveModel','fsInput','fsRecompute','fsAddSegment','fsDeleteSegment']
    .every(n => typeof sandbox[n] === 'undefined'));

console.log('--- 2. bsRenderFragment 输出结构 ---');
const s = { symbol:'09988.HK', name:'阿里巴巴', currency:'¥', total_shares_yi:200, current_price:80, buy_price:0, sell_price:0 };
const html = sandbox.bsRenderFragment(s);
check('已移除「总股本 + 当前价格」汇总卡（重复）', html.indexOf('总股本') < 0 && html.indexOf('当前价格') < 0);
check('已移除 id="bsStats" 容器', html.indexOf('id="bsStats"') < 0);
check('已移除「当前基准 SOTP」单行表', html.indexOf('当前基准 SOTP（基于最新年报分部数据）') < 0);
check('已移除「收入占比」柱图', html.indexOf('收入占比（按最新年报分部收入）') < 0);
check('无 fsSummary / fsPie 残留', html.indexOf('fsSummary') < 0 && html.indexOf('fsPie') < 0);
check('无独立 id="fsSection" 块', html.indexOf('id="fsSection"') < 0);
check('bsRerender 为函数', typeof sandbox.bsRerender === 'function');
check('bsStatsHTML 函数已删除（无引用）', typeof sandbox.bsStatsHTML === 'undefined');

console.log('--- 3. 补全后 4 股当前基准 SOTP > 0 ---');
const expectMin = { '09988.HK': 1000, '01810.HK': 1000, '002555.SZ': 100, '300274.SZ': 1000 };
TARGETS.forEach(sym=>{
  const m = sandbox.bsLoadModel(sym);
  const base = sandbox.bsBaselineCalc(m);
  const anyNull = m.segments.some(seg => seg.cost === null || seg.profit === null || seg.profit_margin === null);
  check(sym + ' 分部数据无 null（cost/profit/profit_margin 已补全）', !anyNull);
  check(sym + ' 当前基准 SOTP > 0（=' + base.toFixed(0) + '亿）', base > (expectMin[sym] || 0), base);
});

console.log('--- 4. 负利润（亏损）分部不计入基准估值（pe 自动为 0） ---');
const srcSegs = BS['09988.HK'].by_product;
const lossSrc = srcSegs.find(seg => seg.profit_margin < 0);
check('阿里巴巴源数据存在亏损分部（如 AIDC/本地生活/大文娱，profit_margin<0）', !!lossSrc, lossSrc && lossSrc.name);
const alibaba = sandbox.bsLoadModel('09988.HK').segments;
const lossModelSeg = lossSrc ? alibaba.find(seg => seg.name === lossSrc.name) : null;
check('亏损分部在默认模型中 pe 自动为 0 → 基准估值贡献 = 0', lossModelSeg && lossModelSeg.pe === 0, lossModelSeg && lossModelSeg.pe);
if (lossModelSeg) {
  const baseIfCounted = sandbox.bsSegVal(lossModelSeg.revenue, lossModelSeg.marginPct, lossModelSeg.pe);
  check('亏损分部基准估值 = 0', baseIfCounted === 0, baseIfCounted);
}

console.log('--- 5. v2 公式：bsCalc 用「营收 × 利润率% × PE」实时算估值 ---');
// 构造自定义模型：单板块 rev=100, margin=20%, pe=15 → 半年/1年/2年/3年/5年估值 = 100×0.2×15 = 300亿
const fakeModel = { segments: [
  { name:'测试', revenue:100, marginPct:20, pe:15, values:{'0.5':100,'1':100,'2':100,'3':100,'5':100}, auto:{'0.5':true,'1':true,'2':true,'3':true,'5':true} }
]};
const fakeShares = 10; // 10亿股
const fakePrice = 30;  // 当前价 30 元
const fakeCalc = sandbox.bsCalc(fakeModel, fakeShares, fakePrice);
check('v2 bsCalc 半年情景总估值 = 100×0.2×15 = 300亿', fakeCalc['0.5'] && Math.abs(fakeCalc['0.5'].total - 300) < 0.01, fakeCalc['0.5']);
check('v2 bsCalc 5年情景总估值 = 300亿（5 列同营收同因子）', fakeCalc['5'] && Math.abs(fakeCalc['5'].total - 300) < 0.01, fakeCalc['5']);
check('v2 bsCalc 每股价值 = 300/10 = 30', fakeCalc['1'] && Math.abs(fakeCalc['1'].perShare - 30) < 0.01, fakeCalc['1']);
// 改时间列营收 → 估值同比变化
fakeModel.segments[0].values['5'] = 200; // 5年营收 200亿
const fakeCalc2 = sandbox.bsCalc(fakeModel, fakeShares, fakePrice);
check('改 5 年营收到 200 → 5年估值 = 200×0.2×15 = 600亿', fakeCalc2['5'] && Math.abs(fakeCalc2['5'].total - 600) < 0.01, fakeCalc2['5']);
check('半年/1年估值未受影响（仍是 300 亿）', fakeCalc2['0.5'] && Math.abs(fakeCalc2['0.5'].total - 300) < 0.01, fakeCalc2['0.5']);
// 亏损板块（margin=0 或 pe=0）估值=0
const lossModel2 = { segments: [
  { name:'亏损', revenue:100, marginPct:-5, pe:0, values:{'0.5':100,'1':100,'2':100,'3':100,'5':100}, auto:{'0.5':true,'1':true,'2':true,'3':true,'5':true} }
]};
const lossCalc = sandbox.bsCalc(lossModel2, fakeShares, fakePrice);
check('亏损板块（pe=0）估值=0', lossCalc['1'] && lossCalc['1'].total === 0, lossCalc['1']);

console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
