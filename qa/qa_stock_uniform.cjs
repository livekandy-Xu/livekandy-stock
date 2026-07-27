/*
 * qa/qa_stock_uniform.cjs
 * ----------------------------------------------------------------------------
 * StockInsight「个股一视同仁」原则回归（独立 vm 沙箱 · 严过关）
 *
 * 验证用户在 2026-07-27 确立的原则：现有的 14 只内置样本股、48 只自选股、
 * 以及后续新增股票，在数据处理与分析上必须一视同仁，不得按来源做特别区分。
 *
 * 覆盖：
 *   1) 统一宇宙：init() 后 allStocks 同时包含内置股与自选股（来自 watchlist 的自定义股）。
 *   2) 分析不分来源：computeSampleStats 对 allStocks 全量统计，自定义股的指标被纳入分位。
 *   3) 内置股可真正移除且跨重启保留：removeStock(内置股) → 写入 stockinsight_removed，
 *      新会话 init() 后该股仍缺席；普通自选股的移除行为一致。
 *   4) 重新添加恢复：清除 removed 集合后，该股在 init() 后重新出现。
 *   5) 文案去硬编码：panels_fund.js / research2.js / list.js / detail.js / sidebar.js
 *      不再含「项目内置 / 内置样本 / 14 只 / 自添加 / 自选」等来源区分文案。
 *
 * 运行：托管 node qa/qa_stock_uniform.cjs
 * ----------------------------------------------------------------------------
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const NODE = process.execPath;

const REAL_STOCK_DATA = [
  { symbol: '000001.SZ', name: '内置股A', market: 'sz', code: '000001', currency: '¥',
    current_price: 10, prev_close: 10, pe_ttm: 9, pb: 1, total_market_cap_yi: 100,
    total_shares_yi: 10, eps_ttm: 1.1, dividend_yield: 2, dps_ttm: 0.2,
    buy_price: 8.5, buy_method: 'direct', sell_price: 13, sell_method: 'direct',
    buy_source: 'auto', sell_source: 'auto' },
  { symbol: '000002.SZ', name: '内置股B', market: 'sz', code: '000002', currency: '¥',
    current_price: 20, prev_close: 20, pe_ttm: 0, pb: 2, total_market_cap_yi: 200,
    total_shares_yi: 20, eps_ttm: 0, dividend_yield: 0, dps_ttm: 0,
    buy_price: 17, buy_method: 'direct', sell_price: 26, sell_method: 'direct',
    buy_source: 'auto', sell_source: 'auto' }
];

function makeEl(id) {
  return {
    id: id || '', _innerHTML: '',
    classList: { _s: new Set(), add(c){this._s.add(c);}, remove(c){this._s.delete(c);},
      contains(c){return this._s.has(c);},
      toggle(c,f){ if(f===undefined){this._s.has(c)?this._s.delete(c):this._s.add(c);} else {f?this._s.add(c):this._s.delete(c);} return this._s.has(c);} },
    style: {}, dataset: {}, scrollTop: 0, value: '', textContent: '',
    get innerHTML(){return this._innerHTML;}, set innerHTML(v){this._innerHTML=String(v);},
    appendChild(){}, removeChild(){}, remove(){}, setAttribute(){}, getAttribute(){return null;},
    addEventListener(){}, querySelector(){return makeEl('q');}, querySelectorAll(){return [];},
    getContext(){return new Proxy({},{get:()=>()=>{},set:()=>true});}
  };
}
function makeDocumentStub() {
  const store = new Map();
  return {
    getElementById(id){ if(!store.has(id)) store.set(id, makeEl(id)); return store.get(id); },
    querySelector(sel){ const k='sel:'+sel; if(!store.has(k)) store.set(k, makeEl(k)); return store.get(k); },
    querySelectorAll(){return [];}, createElement(){return makeEl('created');}, addEventListener(){},
    body: makeEl('body')
  };
}
const STUBS = {
  renderSidebar(){}, renderStockList(){}, renderDetail(){}, showHomeOverview(){},
  showNationalPolicy(){}, showUSPolicy(){}
};
function freshSession(localStorageMap, preload) {
  const ls = {
    getItem(k){ return localStorageMap.has(k) ? localStorageMap.get(k) : null; },
    setItem(k,v){ localStorageMap.set(k, String(v)); },
    removeItem(k){ localStorageMap.delete(k); }
  };
  const sandbox = {
    console, document: makeDocumentStub(), window: null, localStorage: ls,
    REAL_STOCK_DATA, setTimeout: ()=>0, clearTimeout: ()=>{}, alert: ()=>{},
    confirm: ()=> true, encodeURIComponent, decodeURIComponent,
    JSON, Math, Date, Number, String, Array, Object, isNaN, parseInt, parseFloat
  };
  Object.keys(STUBS).forEach(k => { sandbox[k] = STUBS[k]; });
  const context = vm.createContext(sandbox);
  context.window = context; context.globalThis = context;
  ['js/data.js', 'js/state.js', 'js/sixgate.js', 'js/panels.js'].forEach(f => {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), context, { filename: f });
  });
  if (preload) vm.runInContext(preload, context);
  return context;
}
const getAll = ctx => vm.runInContext('allStocks', ctx);
const syms = ctx => getAll(ctx).map(s => s.symbol);

const results = [];
function check(name, cond, detail) { results.push({ name, pass: !!cond, detail: detail || '' }); return !!cond; }

// ===================== 1) 统一宇宙 + 2) 分析不分来源 =====================
const ls1 = new Map();
// 模拟“48 只自选股”中的一只：写入 watchlist(is_custom) + custom_stocks
ls1.set('stockinsight_watchlist', JSON.stringify([
  { symbol:'600519.SH', name:'自选股X', market:'sh', code:'600519', currency:'¥', is_custom:true }
]));
ls1.set('stockinsight_custom_stocks', JSON.stringify({
  '600519.SH': { current_price:100, prev_close:100, pe_ttm:15, pb:5, eps_ttm:6.6,
    total_market_cap_yi:1000, total_shares_yi:10, dps_ttm:1, dividend_yield:1 }
}));

const ctx1 = freshSession(ls1);
vm.runInContext('init()', ctx1);
const all1 = getAll(ctx1);
check('T1 统一宇宙：内置股+自选股同在 allStocks', all1.length === 3, 'len=' + all1.length);
check('T2 内置股在宇宙内', syms(ctx1).indexOf('000001.SZ') >= 0);
check('T3 自选股在宇宙内（无来源隔离）', syms(ctx1).indexOf('600519.SH') >= 0);

const stats = vm.runInContext('computeSampleStats()', ctx1);
// 000001 pe=9, 600519 pe=15 应被纳入；000002 pe=0 被排除 → pe.n 应为 2（自定义股必须被统计）
check('T4 分析不按来源分支：自定义股 pe 进入样本分位', stats.pe.n === 2,
  'pe.n=' + stats.pe.n + '（若仅统计内置股应为 1）');

// ===================== 3) 内置股可真正移除且跨重启保留 =====================
vm.runInContext("removeStock('000001.SZ')", ctx1);
check('T5 移除后内存中缺席', syms(ctx1).indexOf('000001.SZ') < 0, syms(ctx1).join(','));
const removedRaw = ls1.get('stockinsight_removed');
check('T6 移除写入 stockinsight_removed', removedRaw && removedRaw.indexOf('000001.SZ') >= 0, 'raw=' + removedRaw);

// 新会话（同一 localStorageMap = 模拟刷新/重启）
const ctx2 = freshSession(ls1);
vm.runInContext('init()', ctx2);
check('T7 跨重启仍缺席（持久化移除）', syms(ctx2).indexOf('000001.SZ') < 0, syms(ctx2).join(','));
check('T8 其余股保留（000002 + 600519）', syms(ctx2).length === 2 && syms(ctx2).indexOf('600519.SH') >= 0);

// ===================== 4) 重新添加恢复 =====================
vm.runInContext("var _rm=loadRemovedSet(); _rm.delete('000001.SZ'); saveRemovedSet(_rm);", ctx2);
vm.runInContext('init()', ctx2);
check('T9 清除 removed 后重新出现', syms(ctx2).indexOf('000001.SZ') >= 0, syms(ctx2).join(','));

// ===================== 5) 文案去硬编码（静态扫描源码） =====================
const banned = ['项目内置', '内置样本', '14 只', '14只', '自添加', '自选</span>'];
const files = ['js/panels_fund.js', 'js/research2.js', 'js/list.js', 'js/detail.js', 'js/sidebar.js'];
let bannedFound = [];
files.forEach(f => {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  banned.forEach(b => { if (src.indexOf(b) >= 0) bannedFound.push(f + '::' + b); });
});
check('T10 来源区分文案已全部移除', bannedFound.length === 0, bannedFound.join(' | '));

// ===================== 输出 =====================
let pass = 0;
results.forEach(r => { console.log((r.pass ? '✅' : '❌') + ' ' + r.name + (r.detail ? '  [' + r.detail + ']' : '')); if (r.pass) pass++; });
console.log('\n=== qa_stock_uniform: ' + pass + ' / ' + results.length + ' PASS ===');
process.exit(pass === results.length ? 0 : 1);
