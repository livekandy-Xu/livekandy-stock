// 基本面 · 近5年 营收/利润 国内 vs 海外 占比（演示/示意拆分）测试（vm + 桩）
// 锁定不变量：
//   1) region_split_demo.js 暴露 RegionSplit.getRegionSplit；按近5年返回 rows
//   2) 占比拆分：海外高敞口股(药明康德 603259.SH) 海外% 远高于国内%；低敞口股(伊利 600887.SH) 相反
//   3) 占比闭合：revDPct+revOPct≈100；profDPct+profOPct≈100
//   4) 绝对额闭合：revD+revO≈该年真实 revenue；profD+profO≈该年真实 profit
//   5) 未配置股 → 默认 15% 海外，isDefault=true
//   6) 缺 annual_financials → getRegionSplit 返回 null；卡片输出「暂不可渲染」占位
//   7) 卡片 HTML 含 国内 vs 海外 标题、演示标、4 列占比表头、堆叠段
// 运行：node qa/qa_region_split.cjs
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + name); }
  else { fail++; console.log('  \u2717 ' + name + (extra !== undefined ? '  => ' + JSON.stringify(extra) : '')); }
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
function tipAttr(s){ return String(s==null?'':s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function escapeHTML(s){ return String(s==null?'':s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function fmtNum(v){ if (v == null) return '\u2014'; var n = Math.round(v * 100) / 100; return n.toLocaleString('en-US'); }
const sandbox = {
  console, alert(){}, localStorage, tipAttr, escapeHTML, fmtNum, Math, Array, Object, JSON, Date, String, Number, parseInt, parseFloat, isNaN, isFinite, Map, Set,
  window: { addEventListener(){} },
  registerDetailTab: function(){},
  document: { getElementById(){ return fakeEl(); }, querySelector(){ return fakeEl(); }, querySelectorAll(){ return []; }, createElement(){ return fakeEl(); }, addEventListener(){} },
  navigator:{ sendBeacon(){ return false; } },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

function run(code, label, bridge){
  try { vm.runInContext(code + (bridge ? '\n;' + bridge : ''), sandbox, { filename: label }); }
  catch(e){ console.error('LOAD FAIL ' + label + ': ' + e.message); process.exit(1); }
}

// 加载顺序与 prototype.html 一致：real_data → region_split_demo → panels_fund
run(read('real_data.js'), 'real_data.js',
  'if (typeof REAL_STOCK_DATA !== "undefined") globalThis.REAL_STOCK_DATA = REAL_STOCK_DATA;');
run(read('js/region_split_demo.js'), 'js/region_split_demo.js',
  'if (window.RegionSplit) globalThis.RegionSplit = window.RegionSplit;');
run(read('js/panels_fund.js'), 'js/panels_fund.js',
  'if (typeof renderRegionSplitCard !== "undefined") globalThis.renderRegionSplitCard = renderRegionSplitCard;');

console.log('\n[基本] 模块与样例股');
check('RegionSplit.getRegionSplit 已暴露', typeof sandbox.RegionSplit === 'object' && typeof sandbox.RegionSplit.getRegionSplit === 'function');
check('REAL_STOCK_DATA 已加载', Array.isArray(sandbox.REAL_STOCK_DATA) && sandbox.REAL_STOCK_DATA.length === 14);

const bySym = {};
sandbox.REAL_STOCK_DATA.forEach(function (s) { bySym[s.symbol] = s; });
const wuxi = bySym['603259.SH'];   // 药明康德：海外高敞口
const yili = bySym['600887.SH'];   // 伊利股份：海外低敞口
check('取到药明康德/伊利样本', !!wuxi && !!yili);

console.log('\n[拆分] 高/低 海外敞口');
const wd = sandbox.RegionSplit.getRegionSplit(wuxi, 5);
const yl = sandbox.RegionSplit.getRegionSplit(yili, 5);
check('药明康德返回近5年 rows（<=5）', wd && wd.rows.length > 0 && wd.rows.length <= 5, wd && wd.rows.length);
check('药明康德 海外利润% > 国内利润%', wd.rows.every(function (r) { return r.profOPct > r.profDPct; }));
check('药明康德 海外收入% > 60%', wd.rows.every(function (r) { return r.revOPct > 60; }), wd.rows.map(function(r){return r.revOPct.toFixed(1);}));
check('伊利 国内收入% > 海外收入%', yl.rows.every(function (r) { return r.revDPct > r.revOPct; }));
check('伊利 海外收入% < 15%', yl.rows.every(function (r) { return r.revOPct < 15; }), yl.rows.map(function(r){return r.revOPct.toFixed(1);}));

console.log('\n[闭合] 占比与绝对额');
function closesPct(rows) {
  return rows.every(function (r) {
    return Math.abs((r.revDPct + r.revOPct) - 100) < 0.5 &&
           Math.abs((r.profDPct + r.profOPct) - 100) < 0.5;
  });
}
check('药明康德 占比闭合 100%', closesPct(wd.rows));
check('伊利 占比闭合 100%', closesPct(yl.rows));
// 绝对额闭合：revD+revO ≈ 该年真实 revenue
function absClose(stock, split) {
  return split.rows.every(function (r) {
    var rev = stock.annual_financials[r.year].revenue;
    var prof = stock.annual_financials[r.year].profit;
    return Math.abs((r.revD + r.revO) - rev) < 0.5 && Math.abs((r.profD + r.profO) - prof) < 0.5;
  });
}
check('药明康德 绝对额闭合（拆分和≈真实）', absClose(wuxi, wd));
check('伊利 绝对额闭合（拆分和≈真实）', absClose(yili, yl));

console.log('\n[默认] 未配置股 → 默认 15%');
const synth = { symbol: '999999.SZ', annual_financials: { '2023': { revenue: 100, profit: 10 } } };
const sd = sandbox.RegionSplit.getRegionSplit(synth, 5);
check('未配置股 isDefault=true', sd && sd.isDefault === true);
check('未配置股 海外收入%≈15', sd && Math.abs(sd.rows[0].revOPct - 15) < 2, sd && sd.rows[0].revOPct);

console.log('\n[缺数据] 无 annual_financials');
const none = sandbox.RegionSplit.getRegionSplit({ symbol: 'X.SZ' }, 5);
check('缺 annual_financials → null', none === null);
const cardNone = sandbox.renderRegionSplitCard({ symbol: 'X.SZ' }, '¥');
check('卡片对缺数据输出占位', typeof cardNone === 'string' && cardNone.indexOf('区域拆分暂不可渲染') >= 0);

console.log('\n[卡片] HTML 结构');
const card = sandbox.renderRegionSplitCard(wuxi, '¥');
check('标题含 国内 vs 海外', card.indexOf('国内 vs 海外') >= 0);
check('含 演示·示意拆分 标', card.indexOf('src-tag-demo') >= 0 && card.indexOf('演示') >= 0);
check('含 4 列占比表头', card.indexOf('营收国内') >= 0 && card.indexOf('营收海外') >= 0 && card.indexOf('利润国内') >= 0 && card.indexOf('利润海外') >= 0);
check('含 堆叠段 rs-for/rs-dom', card.indexOf('rs-for') >= 0 && card.indexOf('rs-dom') >= 0);
check('含 营收结构/利润结构 两块', card.indexOf('营收结构') >= 0 && card.indexOf('利润结构') >= 0);

console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
