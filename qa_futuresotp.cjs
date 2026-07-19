// 未来分部估值（SOTP）—— 纯逻辑 + 渲染冒烟 QA
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const ROOT = __dirname;

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  => ' + JSON.stringify(extra) : '')); }
}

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
load('business_segments.js', 'if (typeof BUSINESS_SEGMENTS !== "undefined") globalThis.BUSINESS_SEGMENTS = BUSINESS_SEGMENTS;');
load('js/buysell.js', 'if (typeof BS_HORIZONS !== "undefined") globalThis.BS_HORIZONS = BS_HORIZONS;');

const FS = sandbox;
console.log('--- 1. 未来分部 默认=当前值 ---');
const fsegs = FS.fsDefaultSegments('002594.SZ');
check('比亚迪 分部数 = 4', fsegs.length === 4, fsegs.length);
check('首板块为汽车业务', fsegs[0].name.indexOf('汽车') >= 0, fsegs[0].name);
check('收入(亿) = 6486.46', Math.abs(fsegs[0].revenue - 6486.45636) < 0.01, fsegs[0].revenue);
check('收入占比% = 80.68', Math.abs(fsegs[0].ratioPct - 80.6808) < 0.05, fsegs[0].ratioPct);
check('利润率% = 20.49', Math.abs(fsegs[0].marginPct - 20.4862) < 0.05, fsegs[0].marginPct);
check('板块PE 默认 15（有利润）', fsegs[0].pe === 15, fsegs[0].pe);

console.log('--- 2. fsCalc 板块估值 = 收入×利润率%×PE ---');
const fmodel = { segments: [{ name: 'A', revenue: 100, ratioPct: 0, marginPct: 20, pe: 15, is_auto: true }] };
const fcalc = FS.fsCalc(fmodel.segments, 10, 20);
check('板块估值=100×0.2×15=300', Math.abs(fcalc.rows[0].value - 300) < 1e-9, fcalc.rows[0].value);
check('SOTP总估值=300亿', Math.abs(fcalc.total - 300) < 1e-9, fcalc.total);
check('每股=30 / 偏离+50% → 严重低估', fcalc.perShare === 30 && Math.abs(fcalc.devPct - 50) < 1e-9 && fcalc.verdict.text === '严重低估', fcalc);
const fmulti = FS.fsCalc([{ name:'A', revenue:100, ratioPct:0, marginPct:20, pe:15 }, { name:'B', revenue:50, ratioPct:0, marginPct:10, pe:20 }], 10, 20);
check('多板块汇总 300+100=400', Math.abs(fmulti.total - 400) < 1e-9, fmulti.total);

console.log('--- 3. 无值 → 判定 —（不报错） ---');
const fzero = FS.fsCalc([{ name:'Z', revenue:0, ratioPct:0, marginPct:0, pe:0 }], 10, 20);
check('全 0 时 每股 0 / 判定 —', fzero.perShare === 0 && fzero.verdict.text === '—', fzero);

console.log('--- 4. 存取往返 ---');
const fm = { segments: [{ name:'X', revenue:200, ratioPct:10, marginPct:25, pe:18, is_auto:false }] };
FS.fsSaveModel('FST.SZ', fm);
const flo = FS.fsLoadModel('FST.SZ');
check('保存后读回 板块估值一致', flo.segments[0].revenue === 200 && flo.segments[0].pe === 18, flo.segments[0]);
check('无数据回退默认（不报错）', FS.fsLoadModel('NOPE.SZ').segments !== undefined);

console.log('--- 5. 纯渲染函数 ---');
const s = { currency: '¥', total_shares_yi: 10, current_price: 20, buy_price: 15, sell_price: 35 };
const ftbl = FS.fsSegmentsTableHTML('002594.SZ', { segments: fsegs });
check('table 含 4 个可编辑字段列', ['收入(亿)','收入占比%','利润率%','板块PE','板块估值(亿)'].every(t => ftbl.indexOf(t) >= 0));
check('table 每板块 4 个 fs-in 输入', (ftbl.match(/class="fs-in"/g) || []).length === fsegs.length * 4, (ftbl.match(/class="fs-in"/g) || []).length);
check('table 输入带 data-field', ['data-field="revenue"','data-field="ratioPct"','data-field="marginPct"','data-field="pe"'].every(d => ftbl.indexOf(d) >= 0));
const fsum = FS.fsSummaryHTML(s, fcalc);
check('summary 含 未来分部估值（SOTP）测算结果 / SOTP每股价值', fsum.indexOf('未来分部估值（SOTP）测算结果') >= 0 && fsum.indexOf('SOTP每股价值') >= 0);
const fpies = FS.fsPieHTML(fmodel.segments);
check('pie 含 收入占比', fpies.indexOf('收入占比') >= 0 && fpies.indexOf('bs-bars') >= 0);

console.log('--- 6. 页面渲染冒烟 + 交互重算 ---');
sandbox.allStocks = [{ symbol: '002594.SZ', name: '比亚迪', currency: '¥', current_price: 250, total_shares_yi: 29, buy_price: 200, sell_price: 350 }];
FS.showBuySellCalc('002594.SZ');
check('页面含 未来部分估值（SOTP）测算 块', els['mainContent'].innerHTML.indexOf('未来部分估值（SOTP）测算') >= 0, 'no renamed');
check('页面含 未来分部估值（SOTP）测算结果', els['mainContent'].innerHTML.indexOf('未来分部估值（SOTP）测算结果') >= 0);
check('页面含 收入占比（按你填写的未来收入）', els['mainContent'].innerHTML.indexOf('收入占比（按你填写的未来收入）') >= 0);
check('页面含 收入(亿)/利润率%/板块PE 编辑列', ['收入(亿)','利润率%','板块PE'].every(t => els['mainContent'].innerHTML.indexOf(t) >= 0));
FS.fsRecompute();
check('fsRecompute 后 summary 含 偏离现价', els['fsSummary'].innerHTML.indexOf('偏离现价') >= 0);
check('fsRecompute 后 pie 含 收入占比', els['fsPieWrap'].innerHTML.indexOf('收入占比') >= 0);
// 交互：修改首板块 PE → 模型与汇总应更新
FS.fsInput({ dataset: { seg: '0', field: 'pe' }, value: '30' });
check('fsInput 写入模型（PE=30）', FS.fsLoadModel('002594.SZ').segments[0].pe === 30, FS.fsLoadModel('002594.SZ').segments[0].pe);
check('fsInput 后 summary 重算（偏离现价仍存在）', els['fsSummary'].innerHTML.indexOf('偏离现价') >= 0);

console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
