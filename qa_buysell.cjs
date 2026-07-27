// 买卖测算 · SOTP 情景估值 —— 纯逻辑 + 渲染冒烟 QA
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const ROOT = __dirname;

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  => ' + JSON.stringify(extra) : '')); }
}

// ---- 沙箱：localStorage / document / allStocks / getIVJudge ----
function mkStorage() {
  const m = new Map();
  return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
}
function fakeEl() {
  return { innerHTML: '', classList: { add(){}, remove(){}, contains(){ return false; } }, style: {}, dataset: {}, setAttribute(){}, getAttribute(){ return null; }, getElementById(){ return fakeEl(); } };
}
const els = {};
function getEl(id) { if (!els[id]) els[id] = fakeEl(); return els[id]; }

const sandbox = {
  console,
  localStorage: mkStorage(),
  document: { getElementById: getEl },
  alert: () => {},
  allStocks: [],
  getIVJudge: function (devPct) {
    if (devPct >= 20) return { text: '严重低估', cls: 'judge-negative' };
    if (devPct >= 5)  return { text: '低估', cls: 'judge-negative' };
    if (devPct >= -5) return { text: '合理估值', cls: 'judge-close' };
    if (devPct >= -15) return { text: '高估', cls: 'judge-positive' };
    return { text: '严重高估', cls: 'judge-positive' };
  }
};
vm.createContext(sandbox);

function load(f, bridge) {
  let code = fs.readFileSync(path.join(ROOT, f), 'utf8');
  if (bridge) code += '\n;' + bridge;
  vm.runInContext(code, sandbox, { filename: f });
}
// business_segments.js 用 const 声明，桥接为 globalThis 以便 buysell.js 读取
load('business_segments.js', 'if (typeof BUSINESS_SEGMENTS !== "undefined") globalThis.BUSINESS_SEGMENTS = BUSINESS_SEGMENTS;');
load('js/buysell.js', 'if (typeof BS_HORIZONS !== "undefined") globalThis.BS_HORIZONS = BS_HORIZONS;');

const BS = sandbox;
console.log('--- 1. 默认分部（半年/1年/2年/3年/5年均由 当前利润×15 预填） ---');
const segs = BS.bsDefaultSegments('002594.SZ');
check('比亚迪分部数 = 4', segs.length === 4, segs.length);
check('首板块为汽车业务', segs[0].name.indexOf('汽车') >= 0, segs[0].name);
check('五列预填齐全', BS.BS_HORIZONS.every(h => segs[0].values[h.key] != null));
const expect0 = +(segs[0].revenue * (segs[0].marginPct / 100) * 15).toFixed(2);
check('首板块预填值 = 收入×利润率%×15（利润率取 2 位四舍五入）', Math.abs(segs[0].values['1'] - expect0) < 0.01, segs[0].values['1']);

console.log('--- 2. bsCalc 汇总 ---');
const mdl = { segments: [{ name: 'A', values: { '0.5': 100, '1': 200, '2': 300, '3': 400, '5': 500 }, is_auto: true }] };
const calc = BS.bsCalc(mdl, 10, 20);
check('半年: 总100亿/股10/偏离-50%', calc['0.5'].total === 100 && calc['0.5'].perShare === 10 && Math.abs(calc['0.5'].devPct + 50) < 1e-9, calc['0.5']);
check('1年: 股20/偏离0% → 合理估值', calc['1'].perShare === 20 && calc['1'].verdict.text === '合理估值', calc['1']);
check('5年: 股50/偏离150% → 严重低估', calc['5'].perShare === 50 && calc['5'].verdict.text === '严重低估', calc['5']);

console.log('--- 3. 无值情景 → 判定为 —（非报错） ---');
const zero = BS.bsCalc({ segments: [{ name: 'Z', values: { '0.5': 0, '1': 0, '2': 0, '3': 0, '5': 0 } }] }, 10, 20);
check('全 0 时 每股 — / 判定 —', zero['0.5'].perShare === 0 && zero['0.5'].verdict.text === '—', zero['0.5']);

console.log('--- 4. 存取往返 ---');
const sm = { segments: [{ name: 'X', values: { '0.5': 1, '1': 2, '2': 3, '3': 4, '5': 5 }, is_auto: false }] };
BS.bsSaveModel('TEST.SZ', sm);
const loaded = BS.bsLoadModel('TEST.SZ');
check('保存后读回段数一致', loaded.segments.length === 1 && loaded.segments[0].values['5'] === 5, loaded);
check('无数据时回退默认（不报错）', BS.bsLoadModel('NOPE.SZ').segments !== undefined);

console.log('--- 5. 纯渲染函数 ---');
const s = { currency: '¥', total_shares_yi: 10, current_price: 20, buy_price: 15, sell_price: 35 };
const sumHTML = BS.bsSummaryHTML(s, calc);
check('summary 含 SOTP总估值 / SOTP每股价值', sumHTML.indexOf('SOTP总估值') >= 0 && sumHTML.indexOf('SOTP每股价值') >= 0);
check('summary 含 严重低估 判定', sumHTML.indexOf('严重低估') >= 0);
const barsHTML = BS.bsBarsHTML(s, calc);
check('bars 含 情景对比 / 现价标记', barsHTML.indexOf('情景对比') >= 0 && barsHTML.indexOf('bs-price-mark') >= 0);
check('bars 含 买入/卖出参考 图例', barsHTML.indexOf('买入参考') >= 0 && barsHTML.indexOf('卖出参考') >= 0);
const tableHTML = BS.bsSegmentsTableHTML('002594.SZ', { segments: segs });
check('table 含 可编辑输入 bs-in', tableHTML.indexOf('class="bs-in"') >= 0 && tableHTML.indexOf('oninput="bsInput(this)"') >= 0);
check('table 含 五列 horizon data-h', BS.BS_HORIZONS.every(h => tableHTML.indexOf('data-h="' + h.key + '"') >= 0));

console.log('--- 6. 页面渲染冒烟（含交互重算） ---');
sandbox.allStocks = [
  { symbol: '002594.SZ', name: '比亚迪', currency: '¥', current_price: 250, total_shares_yi: 29, buy_price: 200, sell_price: 350 }
];
const frag = BS.bsRenderFragment(sandbox.allStocks[0]);
check('bsRenderFragment 渲染含 比亚迪汽车分部', frag.indexOf('汽车') >= 0, 'no seg');
check('bsRenderFragment 含 SOTP 情景测算结果 / 当前基准 SOTP', frag.indexOf('SOTP 情景测算结果') >= 0 && frag.indexOf('当前基准 SOTP') >= 0);
// 交互重算：bsRecompute 通过 getElementById 拿到 bsSummary/bsBars 容器并刷新
BS.bsRecompute();
check('bsRecompute 后 summary 覆盖 5 个情景', ['半年','1年','2年','3年','5年'].every(l => els['bsSummary'].innerHTML.indexOf(l) >= 0));
check('bsRecompute 后 summary 含 偏离现价 表头', els['bsSummary'].innerHTML.indexOf('偏离现价') >= 0);
check('bsRecompute 后 bars 含 现价标记', els['bsBars'].innerHTML.indexOf('bs-price-mark') >= 0);

console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
