// 验证：情景版（板块一·分部估值 SOTP）接入财报默认值 + 可编辑 收入/利润率/板块PE + 基准联动
// 模拟最小 DOM，加载 real_data + business_segments + panels + buysell
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const ROOT = __dirname;

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  => ' + JSON.stringify(extra) : '')); }
}

// ---- 最小 DOM 桩 ----
const nodes = {};
function makeNode(id) {
  return {
    id, innerHTML: '', _html: '', classList: { toggle(){}, add(){}, remove(){}, contains(){ return false; } },
    dataset: {}, style: {}, setAttribute(){}, getAttribute(){ return null; },
    querySelector(){ return makeNode('q'); }, querySelectorAll(){ return []; },
    insertAdjacentHTML(pos, html){ this._html += html; }, getElementById(id){ return getNode(id); }
  };
}
function getNode(id){ if (!nodes[id]) nodes[id] = makeNode(id); return nodes[id]; }
const documentStub = { activeElement: null, getElementById: getNode, querySelector(){ return makeNode('main'); } };

const sandbox = {
  console, document: documentStub, window: {},
  localStorage: (() => { const m = new Map(); return { getItem: k => m.has(k)?m.get(k):null, setItem:(k,v)=>m.set(k,String(v)), removeItem:k=>m.delete(k) }; })(),
  alert: () => {},
  showDetail: function(){}, renderDetail: function(){},
  getIVJudge: function (devPct) {
    if (devPct >= 20) return { text: '严重低估', cls: 'judge-negative' };
    if (devPct >= 5)  return { text: '低估', cls: 'judge-negative' };
    if (devPct >= -5) return { text: '合理估值', cls: 'judge-close' };
    if (devPct >= -15) return { text: '高估', cls: 'judge-positive' };
    return { text: '严重高估', cls: 'judge-positive' };
  }
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);

function load(f, bridge) {
  let code = fs.readFileSync(path.join(ROOT, f), 'utf8');
  if (bridge) code += '\n;' + bridge;
  vm.runInContext(code, sandbox, { filename: f });
}
load('real_data.js', 'if (typeof REAL_STOCK_DATA !== "undefined") globalThis.REAL_STOCK_DATA = REAL_STOCK_DATA;');
load('business_segments.js', 'if (typeof BUSINESS_SEGMENTS !== "undefined") globalThis.BUSINESS_SEGMENTS = BUSINESS_SEGMENTS;');
sandbox.allStocks = sandbox.REAL_STOCK_DATA || [];
const P = sandbox;
sandbox.registerDetailTab = sandbox.registerDetailTab || function () {};
load('js/panels.js');
load('js/panels_tech.js');
load('js/panels_fund.js');
load('js/panels_sent.js', 'if (typeof injectDetailTabs !== "undefined") globalThis.injectDetailTabs = injectDetailTabs;');
load('js/buysell.js', [
  'if (typeof bsRenderFragment !== "undefined") globalThis.bsRenderFragment = bsRenderFragment;',
  'if (typeof bsDefaultSegments !== "undefined") globalThis.bsDefaultSegments = bsDefaultSegments;',
  'if (typeof bsLoadModel !== "undefined") globalThis.bsLoadModel = bsLoadModel;',
  'if (typeof bsCalc !== "undefined") globalThis.bsCalc = bsCalc;',
  'if (typeof bsDriverInput !== "undefined") globalThis.bsDriverInput = bsDriverInput;',
  'if (typeof bsInput !== "undefined") globalThis.bsInput = bsInput;',
  'if (typeof bsSegVal !== "undefined") globalThis.bsSegVal = bsSegVal;',
  'globalThis.__bsSetSymbol = function(s){ bsCurrentSymbol = s; };'
].join('\n'));

const byd = sandbox.allStocks.find(x => x.symbol === '002594.SZ');
const symbol = '002594.SZ';
P.__bsSetSymbol(symbol); // 设置内部 bsCurrentSymbol

console.log('--- 情景版 默认数据模型（财报年报真实分部）---');
const def = P.bsDefaultSegments(symbol);
check('bsDefaultSegments 返回数组且有板块', Array.isArray(def) && def.length > 0, def.length);
const s0 = def[0];
check('板块含 收入(亿)/利润率%/板块PE 字段', s0.revenue != null && s0.marginPct != null && s0.pe != null);
const base = +P.bsSegVal(s0.revenue, s0.marginPct, s0.pe).toFixed(2); // 代码对基准估值按 2 位四舍五入（亿元展示）
const baseRaw = P.bsSegVal(s0.revenue, s0.marginPct, s0.pe);
check('基准估值=收入×利润率%×板块PE', Math.abs(s0.revenue * (s0.marginPct/100) * s0.pe - baseRaw) < 1e-6);
check('5 个时间列默认=基准估值', ['0.5','1','2','3','5'].every(k => Math.abs(s0.values[k] - base) < 1e-6), s0.values);
check('5 个时间列 auto 标记均为 true（跟随基准）', ['0.5','1','2','3','5'].every(k => s0.auto[k] === true));
check('板块PE 默认 15（盈利为正时）', s0.pe === 15);

console.log('--- bsCalc 仍按时间列汇总（不崩）---');
const sForCalc = { total_shares_yi: 20, current_price: 100, currency: '¥' };
const calc = P.bsCalc({ segments: def }, sForCalc.total_shares_yi, sForCalc.current_price);
check('bsCalc 返回 5 个情景结果', ['0.5','1','2','3','5'].every(k => calc[k] && typeof calc[k].total === 'number'));
const manualCalcTotal = def.reduce((a, seg) => a + seg.values['1'], 0);
check('1年 情景总估值=各板块 values 之和', Math.abs(calc['1'].total - manualCalcTotal) < 1e-6, [calc['1'].total, manualCalcTotal]);

console.log('--- 基准联动：改 板块PE → 自动刷新未手改的时间列 ---');
const fakePe = { dataset: { seg: '0', field: 'pe' }, value: '20' };
P.bsDriverInput(fakePe);
const after = P.bsLoadModel(symbol).segments[0];
const newBase = +P.bsSegVal(after.revenue, after.marginPct, after.pe).toFixed(2);
const newBaseRaw = P.bsSegVal(after.revenue, after.marginPct, after.pe);
check('改 PE 后模型已保存 pe=20', after.pe === 20);
check('基准估值随 PE 更新', Math.abs(newBaseRaw - after.revenue * (after.marginPct/100) * 20) < 1e-6);
check('所有时间列跟随新基准刷新', ['0.5','1','2','3','5'].every(k => Math.abs(after.values[k] - newBase) < 1e-6), after.values);
check('联动后 auto 仍为 true', ['0.5','1','2','3','5'].every(k => after.auto[k] === true));

console.log('--- 手动覆盖某时间列：标记 auto=false，不再跟随基准 ---');
const fakeH = { dataset: { seg: '0', h: '1' }, value: '999' };
P.bsInput(fakeH);
const after2 = P.bsLoadModel(symbol).segments[0];
check('手填的 1年 列保留 999', after2.values['1'] === 999);
check('1年 列 auto=false（已覆盖）', after2.auto['1'] === false);
check('其余时间列仍跟随基准', after2.values['0.5'] === newBase && after2.values['2'] === newBase);
// 再次改 PE，手动覆盖的 1年 列不动
const fakePe2 = { dataset: { seg: '0', field: 'pe' }, value: '25' };
P.bsDriverInput(fakePe2);
const after3 = P.bsLoadModel(symbol).segments[0];
const newBase2 = +P.bsSegVal(after3.revenue, after3.marginPct, 25).toFixed(2);
check('再改 PE 后 1年 覆盖列保持 999', after3.values['1'] === 999);
check('未覆盖列跟随新基准(pe=25)', after3.values['0.5'] === newBase2 && after3.values['2'] === newBase2);

console.log('--- 兼容旧格式（仅 values，无 revenue/pe/auto）---');
const oldKey = 'stockinsight_buysell_' + '000001.SZ';
sandbox.localStorage.setItem(oldKey, JSON.stringify({ segments: [{ name: '旧板块', values: { '0.5':1,'1':2,'2':3,'3':4,'5':5 } }] }));
const migrated = P.bsLoadModel('000001.SZ').segments[0];
check('旧格式迁移后 revenue/pe 补齐为 0', migrated.revenue === 0 && migrated.pe === 0);
check('旧格式时间列视为手动覆盖（auto 全 false）', ['0.5','1','2','3','5'].every(k => migrated.auto[k] === false));
check('旧格式时间列值保留', migrated.values['1'] === 2);

console.log('--- 渲染含新列（收入/利润率/板块PE/基准估值）---');
const html = P.bsRenderFragment(byd);
check('渲染含 收入(亿) 驱动列', html.indexOf('收入(亿)') >= 0);
check('渲染含 利润率% 驱动列', html.indexOf('利润率%') >= 0);
check('渲染含 板块PE 驱动列', html.indexOf('板块PE') >= 0);
check('渲染含 基准估值(亿) 列', html.indexOf('基准估值(亿)') >= 0);
check('渲染含 5 个情景时间列', html.indexOf('半年') >= 0 && html.indexOf('1年') >= 0 && html.indexOf('5年') >= 0);

console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
