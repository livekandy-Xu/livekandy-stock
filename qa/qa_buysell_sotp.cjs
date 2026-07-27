// 双 SOTP 合并回归测试（vm + 桩）
// 锁定 buysell.js 合并后的不变量：
//   1) 不再有 fs* 引擎 / showBuySellCalc 死代码符号
//   2) bsRenderFragment 输出含「当前基准 SOTP」块（id=bsBaseline），无 fsSummary/fsPie
//   3) 4 只补全分部利润的股票（09988/01810/002555/300274）当前基准 SOTP > 0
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
const sandbox = {
  console, alert(){}, localStorage,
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
check('含「当前基准 SOTP」块', html.indexOf('当前基准 SOTP（基于最新年报分部数据）') >= 0);
check('含 id="bsBaseline"', html.indexOf('id="bsBaseline"') >= 0);
check('无 fsSummary / fsPie 残留', html.indexOf('fsSummary') < 0 && html.indexOf('fsPie') < 0);
check('无独立 id="fsSection" 块', html.indexOf('id="fsSection"') < 0);
check('bsRerender 为函数', typeof sandbox.bsRerender === 'function');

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

console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
