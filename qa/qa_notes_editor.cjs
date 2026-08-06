// 笔记编辑器 QA（覆盖：关联股票联动、分类与标签同区、切换 type 不破坏 symbol 等）
// 纯 vm 跑：避开 jsdom，直接 stub DOM。
// 运行：node qa/qa_notes_editor.cjs
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

const sandbox = {
  console, Math, Array, Object, JSON, Date, String, Number,
  parseInt, parseFloat, isNaN, isFinite, Map, Set,
  window: { addEventListener() {} },
  document: {
    getElementById() {
      return { innerHTML: '', textContent: '', value: '', appendChild() {}, setAttribute() {}, remove() {} };
    },
    querySelector() { return null; },
    createElement() {
      return { style: {}, classList: { add() {}, remove() {}, toggle() {} }, appendChild() {}, setAttribute() {} };
    },
    addEventListener() {}
  },
  alert() {}, prompt() { return null; }, confirm() { return true; },
  renderSidebar() {}, renderStockList() {}, showDetail() {},
  localStorage: (function () {
    const s = {};
    return {
      getItem(k) { return s[k] || null; },
      setItem(k, v) { s[k] = String(v); },
      removeItem(k) { delete s[k]; }
    };
  })()
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

vm.runInContext(read('real_data.js'), sandbox, { filename: 'real_data.js' });
const DATA = vm.runInContext('REAL_STOCK_DATA', sandbox);
const stocks = Array.isArray(DATA) ? DATA : (DATA && DATA.stocks ? DATA.stocks : Object.values(DATA));
sandbox.allStocks = stocks;
sandbox.homeView = 'list';
sandbox.currentStockId = '09988.HK';
vm.runInContext(read('js/notes.js'), sandbox, { filename: 'js/notes.js' });

let pass = 0, fail = 0;
function ok(name, cond) { if (cond) { pass++; } else { fail++; console.log('  FAIL ' + name); } }

console.log('=== 关联股票联动（核心 bug 修复）===');
vm.runInContext('showNotes("09988.HK")', sandbox);
ok('currentNotesFilter=09988.HK', vm.runInContext('currentNotesFilter', sandbox) === '09988.HK');
vm.runInContext('noteShowEditor(null, currentNotesFilter)', sandbox);
ok('从阿里详情写笔记：noteEditor.symbol=09988.HK', vm.runInContext('noteEditor.symbol', sandbox) === '09988.HK');

vm.runInContext('showNotes("002327.SZ")', sandbox);
vm.runInContext('noteShowEditor(null, currentNotesFilter)', sandbox);
ok('从富安娜详情写笔记：noteEditor.symbol=002327.SZ', vm.runInContext('noteEditor.symbol', sandbox) === '002327.SZ');

vm.runInContext('showNotes("__all__")', sandbox);
vm.runInContext('noteShowEditor(null, currentNotesFilter)', sandbox);
ok('全部筛选：不锁定任何股（首只）', vm.runInContext('noteEditor.symbol', sandbox) === stocks[0].symbol);

vm.runInContext('showNotes("market")', sandbox);
vm.runInContext('noteShowEditor(null, currentNotesFilter)', sandbox);
ok('大势筛选：不锁定', vm.runInContext('noteEditor.symbol', sandbox) === stocks[0].symbol);

vm.runInContext('showNotes("thought")', sandbox);
vm.runInContext('noteShowEditor(null, currentNotesFilter)', sandbox);
ok('感想筛选：不锁定', vm.runInContext('noteEditor.symbol', sandbox) === stocks[0].symbol);

console.log('=== 编辑器 HTML 渲染：分类与标签同区 ===');
vm.runInContext('showNotes("09988.HK")', sandbox);
vm.runInContext('noteShowEditor(null, currentNotesFilter)', sandbox);
const html = vm.runInContext('noteEditorHTML(false)', sandbox);
ok('「类型」label 出现', /note-classify-label[^>]*>类型</.test(html));
ok('「关联股票」label 出现', /note-classify-label[^>]*>关联股票</.test(html));
ok('「方向」label 已移除（买/卖/无 多余）', !/方向/.test(html));
ok('三个类型 chip（具体股票/大势研判/投资感想）', /具体股票/.test(html) && /大势研判/.test(html) && /投资感想/.test(html));
ok('买 chip 已移除', !/>买</.test(html));
ok('卖 chip 已移除', !/>卖</.test(html));
ok('无 chip 已移除', !/>无</.test(html));
ok('关联股票 select 默认 09988.HK', /<option[^>]*value="09988\.HK"[^>]*selected/.test(html));
ok('标签 area 存在', /note-tags-area/.test(html));

console.log('=== 切类型 chip 行为（修复原 bug：切 type 不破坏 symbol/tag）===');
vm.runInContext('noteSetType("market")', sandbox);
ok('切到 market 后 type 仍=market（不会被重置）', vm.runInContext('noteEditor.type', sandbox) === 'market');
const ehtml = vm.runInContext('noteEditorHTML(false)', sandbox);
ok('大势模式下隐藏关联股票/方向行', !/note-classify-label[^>]*>关联股票</.test(ehtml));
ok('大势模式下无买/卖 chip', !/>买</.test(ehtml));

vm.runInContext('noteSetType("stock")', sandbox);
ok('切回 stock', vm.runInContext('noteEditor.type', sandbox) === 'stock');

vm.runInContext('noteShowEditor(null, "09988.HK")', sandbox);
vm.runInContext('noteSetType("market")', sandbox);
ok('切 market 后 symbol 仍保留 09988', vm.runInContext('noteEditor.symbol', sandbox) === '09988.HK');
vm.runInContext('noteSetType("stock")', sandbox);
ok('切回 stock 后 symbol 仍 09988', vm.runInContext('noteEditor.symbol', sandbox) === '09988.HK');

console.log('=== 编辑已有笔记保留原 type/symbol/tag ===');
const existing = { id: 'test-1', type: 'stock', symbol: '09988.HK', stockName: '阿里巴巴', tag: 'buy', tags: ['a', 'b'], content: '测试', createdAt: Date.now(), updatedAt: Date.now() };
vm.runInContext('createNote(' + JSON.stringify(existing) + ')', sandbox);
vm.runInContext('showNotes("__all__")', sandbox);
vm.runInContext('noteShowEditor("test-1", null)', sandbox);
const ed = vm.runInContext('noteEditor', sandbox);
ok('编辑时 type 保持 stock', ed.type === 'stock');
ok('编辑时 symbol 保持 09988.HK', ed.symbol === '09988.HK');
ok('编辑时 tag 保持 buy', ed.tag === 'buy');
ok('编辑时 tags 保持 [a,b]', Array.isArray(ed.tags) && ed.tags.length === 2 && ed.tags[0] === 'a' && ed.tags[1] === 'b');

console.log('=== 会话重置：关闭/重入后写笔记不会带旧状态 ===');
vm.runInContext('noteCloseEditor()', sandbox);
vm.runInContext('showNotes("__all__")', sandbox);
vm.runInContext('noteShowEditor(null, null)', sandbox);
const ed2 = vm.runInContext('noteEditor', sandbox);
ok('重入后 type=stock', ed2.type === 'stock');
ok('重入后 tag=null', ed2.tag === null);
ok('重入后 symbol=首只', ed2.symbol === stocks[0].symbol);

vm.runInContext('noteCloseEditor()', sandbox);
vm.runInContext('showNotes("601318.SH")', sandbox);
vm.runInContext('noteShowEditor(null, currentNotesFilter)', sandbox);
ok('重入到平安：symbol=601318.SH', vm.runInContext('noteEditor.symbol', sandbox) === '601318.SH');

console.log('\n' + (fail === 0 ? ('笔记编辑器 QA 全部通过 (' + pass + ')') : ('笔记编辑器 QA 失败: ' + fail + ' / ' + pass)));
process.exit(fail === 0 ? 0 : 1);
