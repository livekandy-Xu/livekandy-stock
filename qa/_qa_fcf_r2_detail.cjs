'use strict';
/*
 * 聚焦自测：改动1/2/3 运行时验证（vm 沙箱 + 最小 DOM mock，复用 qa_tech_sentiment_fund.cjs 模式）
 *   - 改动1：detail.js showDetail 不再强制重置 currentDetailTab（静态确认 + 行为自检）
 *   - 改动2：r2Consensus(s) 不抛错且返回 .r2-table-wrap 结构（长历史个股不叠加）
 *   - 改动3：renderFreeCashFlowCard(s) 不抛错；样本股 FCF 缺失→含「不适用」降级；结构正常
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

const NODE = 'C:\\Users\\honor\\.workbuddy\\binaries\\node\\versions\\22.22.2\\node.exe';
const ROOT = 'D:\\WorkBuddy\\StockInsight';
const JS_DIR = path.join(ROOT, 'js');

const HEAD_FILES = [
  'real_data.js', 'extra_stocks.js', 'data_cache.js', 'business_segments.js',
  'policy_data.js', 'plan_data.js', 'us_policy_data.js', 'opinion_data.js',
  'heat_data.js', 'social_data.js', 'macro_data.js', 'buffett_data.js',
  'buffett_us_data.js', 'observe_data.js', 'macro_growth_data.js', 'stock_listing.js',
  'js/region_split_demo.js', 'celebrity_data.js', 'management_speech_data.js',
  'industry_data.js', 'js/fundamental_live.js', 'holders_data.js'
];
const BODY_FILES = [
  'js/state.js', 'js/stocktags.js', 'js/data.js', 'js/sidebar.js', 'js/list.js',
  'js/detail.js', 'js/panels.js', 'js/panels_tech.js', 'js/holders.js',
  'js/quarterly_financials.js', 'js/panels_fund.js', 'js/news_count.js',
  'js/panels_sent.js', 'js/policy.js', 'js/us_policy.js', 'js/macro.js',
  'js/buffett.js', 'js/observe.js', 'js/plan_diff.js', 'js/macro_growth.js',
  'js/celebrity.js', 'js/intrinsic.js', 'js/pe_history.js', 'js/sixgate.js',
  'js/sotp.js', 'js/buysell.js', 'js/notes.js', 'js/section_explain.js',
  'js/research.js', 'js/research2.js', 'js/research_reports.js', 'js/research_track.js',
  'js/tooltips.js', 'js/keyboard.js', 'js/data_meta.js', 'js/app.js', 'js/merge_cache.js'
];

let pass = 0, fail = 0; const fails = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; fails.push({ name, detail: detail || '' }); console.log('  ❌ ' + name + (detail ? ' — ' + detail : '')); }
}

function makeEl(tag) {
  const el = {
    tagName: tag || 'div', _html: '', _outer: undefined, className: '', id: '', style: {},
    children: [], parentNode: null, _q: {}, _listeners: {}, _attrs: {},
    _clicked: false, download: '', href: '',
    classList: { _s: new Set(), add(c){this._s.add(c);}, remove(c){this._s.delete(c);},
      contains(c){return this._s.has(c);}, toggle(c){if(this._s.has(c))this._s.delete(c);else this._s.add(c);} },
    setAttribute(k,v){this._attrs[k]=v;}, getAttribute(k){return (k in this._attrs)?this._attrs[k]:null;},
    appendChild(c){c.parentNode=this;this.children.push(c);return c;},
    removeChild(c){const i=this.children.indexOf(c);if(i>=0)this.children.splice(i,1);},
    insertBefore(c){this.children.unshift(c);return c;},
    get firstChild(){return this.children[0]||null;},
    insertAdjacentHTML(p,h){this._html+=h;},
    querySelector(sel){if(!this._q[sel])this._q[sel]=makeEl('div');return this._q[sel];},
    querySelectorAll(){return [];}, remove(){}, contains(){return false;},
    getBoundingClientRect(){return {left:100,top:100,bottom:120,right:200};},
    closest(){return null;}, click(){this._clicked=true;},
    addEventListener(t,fn){(this._listeners[t]=this._listeners[t]||[]).push(fn);},
    removeEventListener(t,fn){if(this._listeners[t]){const i=this._listeners[t].indexOf(fn);if(i>=0)this._listeners[t].splice(i,1);}}
  };
  Object.defineProperty(el,'innerHTML',{get(){return this._html;},set(v){this._html=String(v);}});
  Object.defineProperty(el,'outerHTML',{get(){return this._outer!==undefined?this._outer:'';},set(v){this._outer=String(v);}});
  return el;
}
const localStorageMock = { _d:{}, getItem(k){return (k in this._d)?this._d[k]:null;}, setItem(k,v){this._d[k]=String(v);}, removeItem(k){delete this._d[k];} };
const bodyEl = makeEl('body');
const sandbox = {
  console, localStorage: localStorageMock,
  document: { _byId:{}, _listeners:{},
    getElementById(id){ if(!this._byId[id]){const e=makeEl('div');e.id=id;this._byId[id]=e;} return this._byId[id]; },
    createElement(tag){return makeEl(tag);}, head: makeEl('head'), body: bodyEl,
    addEventListener(t,fn){(this._listeners[t]=this._listeners[t]||[]).push(fn);},
    removeEventListener(t,fn){if(this._listeners[t]){const i=this._listeners[t].indexOf(fn);if(i>=0)this._listeners[t].splice(i,1);}} },
  location: { protocol: 'file:' },
  fetch: function(){ return Promise.reject(new Error('no network in QA')); },
  showToast: function(){}, setTimeout, clearTimeout,
  addEventListener: function(){}, removeEventListener: function(){},
  requestAnimationFrame: function(cb){try{cb();}catch(e){}},
  Blob: function(parts,opts){return {__blob:true,type:(opts||{}).type,size:(parts||[]).join('').length};},
  URL: { _n:0, createObjectURL(b){return 'blob:mock-'+(++this._n);}, revokeObjectURL(){} },
  state:{}, allStocks:[], currentStock:null, STOCK_LIST:[], userNotes:{}, userMarks:{}, noteIndex:0, renderedTabs:{},
  EXTRA_STOCKS:{}, DATA_CACHE:{}, CACHE:{}, SECTION_TITLES:{}
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;

// [0] 改动3 相关文件语法检查
console.log('\n[0] node --check 语法检查（改动涉及文件）');
['js/detail.js','js/research2.js','js/panels_fund.js','js/quarterly_financials.js'].forEach(function(rel){
  try { execFileSync(NODE,['--check',path.join(ROOT,rel)],{stdio:'pipe',timeout:30000}); check('node --check 通过: '+rel, true); }
  catch(e){ check('node --check 通过: '+rel, false, (e.stderr||e.stdout||e.message||'').toString().slice(0,300)); }
});

// [1] 加载拼包
console.log('\n[1] 加载全部脚本拼包（prototype.html 顺序）');
let loaded = true, loadErr = '', ctx = sandbox;
const EXPORT_NAMES = ['showDetail','switchDetailTab','renderFreeCashFlowCard','r2Consensus','renderFundamentalPanel','QUARTERLY_FINANCIALS','REAL_STOCK_DATA','currentDetailTab','renderDetail'];
try {
  const parts = [];
  HEAD_FILES.concat(BODY_FILES).forEach(function(rel){
    const f = path.join(ROOT, rel);
    if (!fs.existsSync(f)) throw new Error('文件不存在: '+rel);
    let code = fs.readFileSync(f,'utf8');
    if (rel === 'js/app.js') code = code.replace(/\nbootstrap\(\);\s*$/, '\n/* bootstrap stripped */');
    parts.push(code);
  });
  let bundle = parts.join('\n;\n') + '\n;Object.assign(globalThis, {' + EXPORT_NAMES.join(',') + '});';
  vm.createContext(sandbox);
  vm.runInContext(bundle, sandbox, { filename: 'app-bundle.js' });
  ctx = sandbox;
} catch(e){ loaded = false; loadErr = (e&&(e.stack||e.message))||String(e); }
check('加载拼包（'+(HEAD_FILES.length+BODY_FILES.length)+' 文件）', loaded, loadErr);

if (loaded) {
  const RSD = ctx.REAL_STOCK_DATA || [];
  // ---- 改动1：showDetail 不强制重置 currentDetailTab ----
  console.log('\n[2] 改动1：侧边栏切换保留当前页卡');
  // 静态确认：showDetail 源码不含 "currentDetailTab = 'trade'" 的强制重置
  const detailSrc = fs.readFileSync(path.join(ROOT,'js/detail.js'),'utf8');
  const showDetailBlock = detailSrc.slice(detailSrc.indexOf('function showDetail('), detailSrc.indexOf('function renderDetail('));
  check('showDetail 内无 "currentDetailTab = \'trade\'" 强制重置', showDetailBlock.indexOf("currentDetailTab = 'trade'") < 0);
  check('showDetail 调用 renderDetail()', showDetailBlock.indexOf('renderDetail()') >= 0);
  // 行为自检：手动设 currentDetailTab=情绪类，调 showDetail 另一个股，tab 应保留
  try {
    ctx.currentDetailTab = 'sentiment'; // 非 trade 的当前页卡
    const other = RSD.find(function(s){ return s.symbol === '600519.SH' || s.symbol === '000001.SZ' || (s.symbol && s.symbol !== RSD[0].symbol); });
    if (other) { ctx.showDetail(other.symbol); }
    check('showDetail 后 currentDetailTab 仍保留（未被强制回 trade）', ctx.currentDetailTab === 'sentiment', 'currentDetailTab='+ctx.currentDetailTab);
  } catch(e){ check('showDetail 行为自检不抛错', false, e.message+'\n'+(e.stack||'')); }

  // ---- 改动2：r2Consensus 长历史个股不叠加 ----
  console.log('\n[3] 改动2：r2Consensus 结构正常（不叠加）');
  const samples2 = ['300274.SZ','600585.SH','002594.SZ','600036.SH','600887.SH'];
  let any2 = false;
  samples2.forEach(function(sym){
    const s = RSD.filter(function(x){return x.symbol===sym;})[0];
    if (!s) return;
    any2 = true;
    let html='', err='';
    try { html = ctx.r2Consensus(s); } catch(e){ err = e.message+'\n'+(e.stack||''); }
    check('r2Consensus('+sym+') 不抛错', !err, err);
    check('r2Consensus('+sym+') 含 .r2-table-wrap', html.indexOf('r2-table-wrap')>=0);
    check('r2Consensus('+sym+') 含 <table', html.indexOf('<table')>=0);
    check('r2Consensus('+sym+') 无异常嵌套（table 数=1）', (html.match(/<table/g)||[]).length===1, 'tables='+(html.match(/<table/g)||[]).length);
  });
  check('改动2 样本股至少命中一个', any2);

  // ---- 改动3：renderFreeCashFlowCard ----
  console.log('\n[4] 改动3：renderFreeCashFlowCard');
  const samples3 = ['300274.SZ','600585.SH','002594.SZ','600036.SH','600887.SH'];
  let any3 = false;
  samples3.forEach(function(sym){
    const s = RSD.filter(function(x){return x.symbol===sym;})[0];
    if (!s) return;
    any3 = true;
    let html='', err='';
    try { html = ctx.renderFreeCashFlowCard(s); } catch(e){ err = e.message+'\n'+(e.stack||''); }
    check('renderFreeCashFlowCard('+sym+') 不抛错', !err, err);
    check('renderFreeCashFlowCard('+sym+') 含「自由现金流」标题', html.indexOf('自由现金流')>=0);
    // 本环境 Sina 现金流量表无数据 → free_cash_flow_yi 全 null → 应降级「不适用」
    const qf = ctx.QUARTERLY_FINANCIALS && ctx.QUARTERLY_FINANCIALS.bySymbol && ctx.QUARTERLY_FINANCIALS.bySymbol[sym];
    const hasFCF = !!(qf && qf.some(function(r){return r.free_cash_flow_yi != null;}));
    if (hasFCF) {
      check('renderFreeCashFlowCard('+sym+') 含 <svg（有 FCF 数据）', html.indexOf('<svg')>=0);
    } else {
      check('renderFreeCashFlowCard('+sym+') 降级「不适用（无现金流量数据）」', html.indexOf('不适用（无现金流量数据）')>=0, html.slice(0,120));
    }
  });
  check('改动3 样本股至少命中一个', any3);
  // QUARTERLY_FINANCIALS 含 free_cash_flow_yi 字段（schema 已写入）
  const qfSample = ctx.QUARTERLY_FINANCIALS && ctx.QUARTERLY_FINANCIALS.bySymbol && ctx.QUARTERLY_FINANCIALS.bySymbol['002594.SZ'];
  check('QUARTERLY_FINANCIALS 含 free_cash_flow_yi 字段', !!(qfSample && qfSample[0] && ('free_cash_flow_yi' in qfSample[0])));
  check('QUARTERLY_FINANCIALS 含 capex_yi 字段', !!(qfSample && qfSample[0] && ('capex_yi' in qfSample[0])));
}

console.log('\n==== 自测结果: ' + pass + ' passed, ' + fail + ' failed ====');
if (fail) { console.log('失败项:'); fails.forEach(function(f){ console.log(' - ' + f.name + (f.detail ? ' :: ' + f.detail : '')); }); }
process.exit(fail ? 1 : 0);
