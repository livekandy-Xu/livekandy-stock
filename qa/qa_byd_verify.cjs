'use strict';
// 比亚迪四面板渲染验证（问题 1/2/3/4 修复后实际产物核查）
// 加载 prototype.html 声明的全部脚本（抗漂移，不硬编码清单），在 vm 沙箱中渲染四卡，核查产物。
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = 'D:\\WorkBuddy\\StockInsight';
const HTML = path.join(ROOT, 'prototype.html');

let pass = 0, fail = 0; const fails = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; fails.push({ name, detail: detail || '' }); console.log('  ❌ ' + name + (detail ? ' — ' + detail : '')); }
}

// -------- DOM mock（精简自 qa_tech_sentiment_fund.cjs）--------
function makeEl(tag) {
  const el = {
    tagName: tag || 'div', _html: '', className: '', id: '', style: {},
    children: [], _q: {}, _listeners: {}, _attrs: {},
    classList: { _s: new Set(), add(c){this._s.add(c);}, remove(c){this._s.delete(c);}, contains(c){return this._s.has(c);}, toggle(c){if(this._s.has(c))this._s.delete(c);else this._s.add(c);} },
    setAttribute(k,v){this._attrs[k]=v;}, getAttribute(k){return (k in this._attrs)?this._attrs[k]:null;},
    appendChild(c){c.parentNode=this;this.children.push(c);return c;}, removeChild(c){const i=this.children.indexOf(c);if(i>=0)this.children.splice(i,1);},
    insertBefore(c){this.children.unshift(c);return c;},
    get firstChild(){return this.children[0]||null;},
    insertAdjacentHTML(p,h){this._html+=h;},
    querySelector(sel){if(!this._q[sel])this._q[sel]=makeEl('div');return this._q[sel];},
    querySelectorAll(){return [];}, remove(){}, contains(){return false;},
    getBoundingClientRect(){return {left:100,top:100,bottom:120,right:200};},
    closest(){return null;}, click(){}, addEventListener(){}, removeEventListener(){}
  };
  Object.defineProperty(el,'innerHTML',{get(){return this._html;},set(v){this._html=String(v);}});
  Object.defineProperty(el,'outerHTML',{get(){return this._outer!==undefined?this._outer:'';},set(v){this._outer=String(v);}});
  return el;
}
const localStorageMock = { _d:{}, getItem(k){return (k in this._d)?this._d[k]:null;}, setItem(k,v){this._d[k]=String(v);}, removeItem(k){delete this._d[k];} };
const bodyEl = makeEl('body');
const sandbox = {
  console, localStorage: localStorageMock,
  document: { _byId:{}, _listeners:{}, getElementById(id){if(!this._byId[id]){const e=makeEl('div');e.id=id;this._byId[id]=e;}return this._byId[id];}, createElement(t){return makeEl(t);}, head:makeEl('head'), body:bodyEl, addEventListener(){}, removeEventListener(){} },
  location:{protocol:'file:'}, fetch:function(){return Promise.reject(new Error('no net'));}, showToast:function(){},
  setTimeout, clearTimeout, addEventListener(){}, removeEventListener(){},
  requestAnimationFrame(cb){try{cb();}catch(e){}},
  Blob:function(p,o){return {__blob:true,type:(o||{}).type};}, URL:{_n:0,createObjectURL(b){return 'blob:'+(++this._n);},revokeObjectURL(){}},
  state:{}, allStocks:[], currentStock:null, STOCK_LIST:[], userNotes:{}, userMarks:{}, noteIndex:0, renderedTabs:{}, EXTRA_STOCKS:{}, DATA_CACHE:{}, CACHE:{}, SECTION_TITLES:{}
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;

// 解析 prototype.html 的脚本清单（抗漂移）
const htmlTxt = fs.readFileSync(HTML, 'utf8');
const srcs = (htmlTxt.match(/src="([^"]*\.js)"/g) || []).map(m => m.slice(5, -1));
const files = srcs.map(s => s.includes('/') ? path.join(ROOT, s) : path.join(ROOT, s));
const missing = files.filter(f => !fs.existsSync(f));
check('prototype.html 全部脚本存在', missing.length === 0, '缺失: ' + missing.join(', '));

let loaded = true, loadErr = '';
try {
  let bundle = files.map(f => fs.readFileSync(f, 'utf8')).join('\n;\n');
  bundle += '\n;Object.assign(globalThis,{renderRegionSplitCard,renderHolderStructCard,renderTechPriceFundChart,renderSentimentPanel,renderFinancialTrendCard,QUARTERLY_FINANCIALS,REAL_STOCK_DATA,RegionSplit,TURNOVER_5Y});';
  vm.createContext(sandbox);
  vm.runInContext(bundle, sandbox, { filename: 'bundle.js' });
} catch (e) { loaded = false; loadErr = (e && (e.stack || e.message)) || String(e); }
check('全量脚本拼包加载成功', loaded, loadErr);

if (!loaded) {
  console.log('\n总用例: ' + (pass + fail) + ' | 通过: ' + pass + ' | 失败: ' + fail);
  process.exit(1);
}

const byd = sandbox.REAL_STOCK_DATA.filter(s => s.symbol === '002594.SZ')[0];
check('命中样本股 002594.SZ', !!byd);

// ============ 问题 3：国内 vs 海外 占比（季度视角 + 年度表）============
console.log('\n[3] 国内vs海外占比卡（季度视角 20 柱 + 数字 + 年度表）');
let rsHtml = '', rsErr = '';
try { rsHtml = sandbox.renderRegionSplitCard(byd); } catch (e) { rsErr = e.message + '\n' + (e.stack || ''); }
check('renderRegionSplitCard 不抛错', !rsErr, rsErr);
if (rsHtml) {
  check('含季度视角容器（rs-qrows）', rsHtml.indexOf('rs-qrows') >= 0);
  const qCols = (rsHtml.match(/rs-qcol/g) || []).length;
  check('季度视角含 ≥15 个单季柱（rs-qcol）', qCols >= 15, '实际 rs-qcol=' + qCols);
  check('季度视角含数字（rs-qrev）', rsHtml.indexOf('rs-qrev') >= 0);
  check('季度视角含季标签（如 2021Q2）', /20\d{2}Q[1-4]/.test(rsHtml));
  check('含年度表（rs-table）', rsHtml.indexOf('rs-table') >= 0);
  check('含「演示·示意拆分」诚实标注', rsHtml.indexOf('演示·示意拆分') >= 0);
}

// ============ 问题 1：股东结构 横轴应为季标签，不应混日历日 ============
console.log('\n[1] 股东结构卡（横轴季标签化）');
let hHtml = '', hErr = '';
try { hHtml = sandbox.renderHolderStructCard(byd); } catch (e) { hErr = e.message + '\n' + (e.stack || ''); }
check('renderHolderStructCard 不抛错', !hErr, hErr);
if (hHtml) {
  check('含股东结构标题', hHtml.indexOf('股东结构') >= 0);
  // 横轴标签不应再出现「YYYY-MM-DD」式日历日（hsFmtQLabel 已统一为季）
  check('横轴不含「YYYY-MM-DD」日历日串', !/\d{4}-\d{2}-\d{2}/.test(hHtml), '命中日历日');
  check('含季标签（如 2024Q1）', /20\d{2}Q[1-4]/.test(hHtml));
}

// ============ 问题 2：价格 vs 营收/净利润（5 年，依赖 annual_financials）================
console.log('\n[2] 价格 vs 营收/净利润卡（annual_financials 5 年）');
const afYears = byd.annual_financials ? Object.keys(byd.annual_financials).sort() : [];
check('annual_financials 含 ≥5 年', afYears.length >= 5, '实际年数=' + afYears.length + ' (' + afYears.join(',') + ')');
let tHtml = '', tErr = '';
try { tHtml = sandbox.renderTechPriceFundChart(byd); } catch (e) { tErr = e.message + '\n' + (e.stack || ''); }
check('renderTechPriceFundChart 不抛错', !tErr, tErr);
if (tHtml) {
  check('含「近 N 年」标题（5 年口径）', /近\s*5\s*年/.test(tHtml), '未匹配近5年');
}

// ============ 问题 4：情绪面 5 年换手率/成交额（hover 修复后不抛错）================
console.log('\n[4] 情绪面 · 5 年换手率卡（hover 修复）');
let sHtml = '', sErr = '';
try { sHtml = sandbox.renderSentimentPanel(byd); } catch (e) { sErr = e.message + '\n' + (e.stack || ''); }
check('renderSentimentPanel 不抛错（values 修复）', !sErr, sErr);
if (sHtml) {
  check('含 5 年换手率卡容器（sentTurnover5y）', sHtml.indexOf('sentTurnover5y') >= 0);
  check('含逐点悬停命中圈（data-tip）', sHtml.indexOf('data-tip') >= 0);
}

console.log('\n================ 验证报告 ================');
console.log('总用例: ' + (pass + fail) + ' | 通过: ' + pass + ' | 失败: ' + fail + ' | 通过率: ' + Math.round(pass / (pass + fail) * 100) + '%');
if (fails.length) {
  console.log('\n[失败用例]');
  fails.forEach(f => console.log('  - ' + f.name + (f.detail ? '  | ' + f.detail : '')));
}
process.exit(fail ? 1 : 0);
