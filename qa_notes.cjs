// 验证：投资笔记模块 (Notes)
//  - 持久化 loadNotes/saveNotes 往返
//  - 三类笔记：具体股票(含买/卖标签) / 大势判断 / 投资感想
//  - 创建/删除/计数
//  - showNotes 渲染（标题 + 筛选器）与按股票筛选
//  - 导出/导入集成（buildExportPayload 含 notes）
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
    id, innerHTML: '', _html: '',
    classList: { toggle(){}, add(){}, remove(){}, contains(){ return false; } },
    dataset: {}, style: {}, setAttribute(){}, getAttribute(){ return null; },
    querySelector(){ return makeNode('q'); }, querySelectorAll(){ return []; },
    insertAdjacentHTML(pos, html){ this._html += html; }, getElementById(id){ return getNode(id); }
  };
}
function getNode(id){ if (!nodes[id]) nodes[id] = makeNode(id); return nodes[id]; }
const documentStub = { getElementById: getNode, querySelector(){ return makeNode('main'); } };

const sandbox = {
  console, document: documentStub,
  localStorage: (() => { const m = new Map(); return { getItem: k => m.has(k)?m.get(k):null, setItem:(k,v)=>m.set(k,String(v)), removeItem:k=>m.delete(k) }; })(),
  alert: () => {}, confirm: () => true, window: {},
  showDetail: function(){}, renderSidebar: function(){}, renderStockList: function(){}
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
// 预置全局（notes.js 跨脚本以全局对象属性解析 homeView/currentStockId/allStocks）
sandbox.homeView = 'list';
sandbox.currentStockId = null;
vm.createContext(sandbox);

function load(f, bridge) {
  let code = fs.readFileSync(path.join(ROOT, f), 'utf8');
  if (bridge) code += '\n;' + bridge;
  vm.runInContext(code, sandbox, { filename: f });
}
load('real_data.js', 'if (typeof REAL_STOCK_DATA !== "undefined") globalThis.REAL_STOCK_DATA = REAL_STOCK_DATA;');
sandbox.allStocks = sandbox.REAL_STOCK_DATA || [];
load('js/notes.js');

const SYM = (sandbox.allStocks[0] || { symbol: '002594.SZ' }).symbol;
const SNAME = (sandbox.allStocks.find(s => s.symbol === SYM) || { name: '测试股' }).name;

console.log('--- 持久化往返 ---');
check('loadNotes 初始为空数组', Array.isArray(sandbox.loadNotes()) && sandbox.loadNotes().length === 0);
const seed = [
  { id: 'a1', type: 'stock', symbol: '999999.SZ', stockName: '其他股', tag: 'buy', title: 'T1', content: 'C1', createdAt: 1, updatedAt: 1 },
  { id: 'a2', type: 'market', symbol: null, stockName: null, tag: null, title: 'M1', content: 'C2', createdAt: 2, updatedAt: 2 }
];
check('saveNotes 返回 true', sandbox.saveNotes(seed) === true);
const reloaded = sandbox.loadNotes();
check('saveNotes→loadNotes 长度一致(2)', reloaded.length === 2, reloaded.length);
check('内容往返不变', reloaded[0].title === 'T1' && reloaded[1].title === 'M1');

console.log('--- 创建：校验与三类 ---');
check('createNote 空内容被拒(false)', sandbox.createNote({ id: 'x', title: '', content: '' }) === false);

const stockNote = { id: 'n1', type: 'stock', symbol: SYM, stockName: SNAME, tag: 'buy', title: '跌破买入价加仓', content: '逻辑...', createdAt: 10, updatedAt: 10 };
check('createNote(个股·买) 成功', sandbox.createNote(stockNote) === true);
const after1 = sandbox.loadNotes();
check('个股笔记已写入且 type=stock', after1.some(n => n.id === 'n1' && n.type === 'stock'));
check('个股笔记带买标签', after1.some(n => n.id === 'n1' && n.tag === 'buy'));
check('个股笔记记录 stockName', after1.some(n => n.id === 'n1' && n.stockName === SNAME));

const sellNote = { id: 'n2', type: 'stock', symbol: SYM, stockName: SNAME, tag: 'sell', title: '到达卖出目标减仓', content: 'c', createdAt: 11, updatedAt: 11 };
check('createNote(个股·卖) 成功', sandbox.createNote(sellNote) === true);

const marketNote = { id: 'n3', type: 'market', symbol: null, stockName: null, tag: null, title: '美联储降息预期', content: '大势', createdAt: 12, updatedAt: 12 };
check('createNote(大势判断) 成功', sandbox.createNote(marketNote) === true);
const afterM = sandbox.loadNotes();
check('大势判断无 symbol/tag', afterM.some(n => n.id === 'n3' && n.symbol === null && n.tag === null));

const thoughtNote = { id: 'n4', type: 'thought', symbol: null, stockName: null, tag: null, title: '长期持有体验', content: '感想', createdAt: 13, updatedAt: 13 };
check('createNote(投资感想) 成功', sandbox.createNote(thoughtNote) === true);

console.log('--- 计数与筛选 ---');
check('getNoteCountForStock 返回该股笔记数(2)', sandbox.getNoteCountForStock(SYM) === 2, sandbox.getNoteCountForStock(SYM));
check('getNoteCountForStock(无关代码)=0', sandbox.getNoteCountForStock('NONEXIST.SZ') === 0);

sandbox.showNotes(SYM);
const listHtml = (sandbox.document.getElementById('notesList') || {}).innerHTML || '';
check('showNotes 渲染列表含个股笔记标题', listHtml.indexOf('跌破买入价加仓') >= 0);
check('showNotes 按股票筛选排除大势判断', listHtml.indexOf('美联储降息预期') < 0);
check('showNotes 按股票筛选排除投资感想', listHtml.indexOf('长期持有体验') < 0);

sandbox.showNotes('market');
const mHtml = (sandbox.document.getElementById('notesList') || {}).innerHTML || '';
check('showNotes(market) 仅含大势判断', mHtml.indexOf('美联储降息预期') >= 0 && mHtml.indexOf('跌破买入价加仓') < 0);

sandbox.showNotes();
const allHtml = (sandbox.document.getElementById('notesList') || {}).innerHTML || '';
check('showNotes(默认全部) 包含三类笔记', allHtml.indexOf('跌破买入价加仓') >= 0 && allHtml.indexOf('美联储降息预期') >= 0 && allHtml.indexOf('长期持有体验') >= 0);

const mainHtml = (sandbox.document.getElementById('mainContent') || {}).innerHTML || '';
check('主页含「投资笔记」标题', mainHtml.indexOf('投资笔记') >= 0);
check('筛选器含「全部笔记」', mainHtml.indexOf('全部笔记') >= 0);
check('筛选器含「大势判断」', mainHtml.indexOf('大势判断') >= 0);
check('筛选器含「投资感想」', mainHtml.indexOf('投资感想') >= 0);

console.log('--- 删除 ---');
check('deleteNote 删除个股笔记', (sandbox.deleteNote('n1'), sandbox.loadNotes().every(n => n.id !== 'n1')));
check('删除后该股计数降为1', sandbox.getNoteCountForStock(SYM) === 1, sandbox.getNoteCountForStock(SYM));

console.log('--- 导出/导入集成 ---');
// 复用 data.js 的导出/导入（需 load data.js 提供的函数）
load('js/data.js',
  'if (typeof buildExportPayload !== "undefined") globalThis.buildExportPayload = buildExportPayload;' +
  'if (typeof applyImportPayload !== "undefined") globalThis.applyImportPayload = applyImportPayload;');
const payload = sandbox.buildExportPayload();
check('buildExportPayload 包含 notes 字段', Array.isArray(payload.notes));
check('导出 notes 含已存笔记', payload.notes.length >= 1, payload.notes.length);
// 清空本地后导入恢复
sandbox.localStorage.removeItem('stockinsight_notes');
check('清空后 loadNotes 为空', sandbox.loadNotes().length === 0);
sandbox.applyImportPayload({ notes: payload.notes });
check('applyImportPayload 恢复 notes', sandbox.loadNotes().length === payload.notes.length, sandbox.loadNotes().length);

console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
