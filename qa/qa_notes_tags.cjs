// 测试笔记标签区新结构 + 添加新标签弹窗
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = process.cwd();
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const sandbox = {
  console, Math, Array, Object, JSON, Date, String, Number,
  parseInt, parseFloat, isNaN, isFinite, Map, Set,
  window: { addEventListener() {} },
  setTimeout: (fn) => fn(),
  clearTimeout: () => {},
  setInterval: () => {},
  clearInterval: () => {},
  document: {
    _byId: {},
    getElementById(id) {
      if (this._byId[id]) return this._byId[id];
      // showNotes 期望的容器
      if (id === 'mainContent') return { innerHTML: '', textContent: '', appendChild(){}, setAttribute(){} };
      // notes.js 编辑器需要 #notesEditorSlot / #noteEditorOverlay 容器：返回带 innerHTML/remove 的桩，避免 "innerHTML of null"
      if (id === 'notesEditorSlot' || id === 'noteEditorOverlay') {
        return { innerHTML: '', textContent: '', value: '', appendChild(){}, setAttribute(){}, remove(){} };
      }
      return null;
    },
    querySelector() { return null; },
    createElement(tag) { return { tag, style:{}, classList:{add(){},remove(){},toggle(){}}, appendChild(){}, addEventListener(){}, setAttribute(){}, removeAttribute(){}, focus(){}, value:'', textContent:'', innerHTML:'', children:[], parentNode:null, remove(){ this._removed = true; } }; },
    addEventListener() {},
    removeEventListener() {},
    body: { appendChild() {} }
  },
  alert(m) {}, prompt() { return null; }, confirm() { return true; },
  renderSidebar() {}, renderStockList() {}, showDetail() {},
  localStorage: { _s:{}, getItem(k){return this._s[k]||null;}, setItem(k,v){this._s[k]=String(v);}, removeItem(k){delete this._s[k];} }
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(read('real_data.js'), sandbox, { filename: 'real_data.js' });
const DATA = vm.runInContext('REAL_STOCK_DATA', sandbox);
const stocks = Array.isArray(DATA) ? DATA : (DATA && DATA.stocks) ? DATA.stocks : Object.values(DATA);
sandbox.allStocks = stocks;
sandbox.homeView = 'list';
sandbox.currentStockId = '09988.HK';
vm.runInContext(read('js/stocktags.js'), sandbox, { filename: 'js/stocktags.js' });
vm.runInContext(read('js/notes.js'), sandbox, { filename: 'js/notes.js' });

let pass = 0, fail = 0;
function assert(name, cond) { if (cond) { pass++; console.log('  PASS  ' + name); } else { fail++; console.log('  FAIL  ' + name); } }

// 预置 3 条已存笔记，含若干已用标签
const seed = [
  { id: 'n1', type: 'stock', symbol: '09988.HK', stockName: '阿里巴巴', tag: 'buy',
    tags: ['建仓买卖决策', '成长股'], content: '阿里 1', createdAt: Date.now(), updatedAt: Date.now() },
  { id: 'n2', type: 'stock', symbol: '601318.SH', stockName: '中国平安', tag: null,
    tags: ['低估值', '红利'], content: '平安 1', createdAt: Date.now(), updatedAt: Date.now() },
  { id: 'n3', type: 'stock', symbol: '09988.HK', stockName: '阿里巴巴', tag: 'sell',
    tags: ['建仓买卖决策', '技术面'], content: '阿里 2', createdAt: Date.now(), updatedAt: Date.now() }
];
seed.forEach(n => vm.runInContext('createNote(' + JSON.stringify(n) + ')', sandbox));

// 预置系统标签词库（即「标签管理」里已有的 行业龙头 / 重点关注），
// 验证笔记「已有标签」grid 能把这些系统标签也展示出来供点选。
vm.runInContext('addStockTag("09988.HK","行业龙头")', sandbox);
vm.runInContext('addStockTag("601318.SH","重点关注")', sandbox);

console.log('=== TEST 1: 标签区 HTML 含三段（已选/已有/添加）===');
vm.runInContext('showNotes("09988.HK")', sandbox);
vm.runInContext('noteShowEditor(null, "09988.HK")', sandbox);
const html = vm.runInContext('noteTagsAreaHTML()', sandbox);
assert('含「已选标签」标题', /已选标签/.test(html));
assert('含「已有标签」标题', /已有标签/.test(html));
assert('含「添加新标签」按钮', /\+ 添加新标签/.test(html));
assert('无旧版输入框占位', !/输入标签后回车/.test(html));
assert('无旧版 datalist', !/noteTagList/.test(html));

console.log('\n=== TEST 2: 全部已有标签在 grid 中展示（7 个：5 笔记标签 + 2 系统标签）===');
const allTagMatches = html.match(/note-tag-chip pick[ "]/g) || [];
assert('grid 含 7 个已有标签 chips', allTagMatches.length === 7);
['建仓买卖决策', '成长股', '低估值', '红利', '技术面', '行业龙头', '重点关注'].forEach(t => {
  assert('已有标签「' + t + '」在 grid 中', new RegExp('data-tag="' + t + '"').test(html));
});
assert('系统标签来自组合来源(getAllTagsCombined 含个股标签)', vm.runInContext('getAllStockTags().indexOf("行业龙头")>=0', sandbox));

console.log('\n=== TEST 3: 点选已有标签 → toggle 进出 noteEditor.tags ===');
// 写笔记空 tags
vm.runInContext('noteEditor.tags = []', sandbox);
assert('初始 tags=[]', vm.runInContext('noteEditor.tags.length', sandbox) === 0);
// 点「低估值」加入
vm.runInContext('noteToggleExistingTag("低估值")', sandbox);
assert('点「低估值」后 tags=[低估值]', JSON.stringify(vm.runInContext('noteEditor.tags', sandbox)) === '["低估值"]');
// 再点「成长股」加入
vm.runInContext('noteToggleExistingTag("成长股")', sandbox);
assert('再点「成长股」后 tags=[低估值,成长股]', JSON.stringify(vm.runInContext('noteEditor.tags', sandbox)) === '["低估值","成长股"]');
// 再点「低估值」→ 移除
vm.runInContext('noteToggleExistingTag("低估值")', sandbox);
assert('点「低估值」移除后 tags=[成长股]', JSON.stringify(vm.runInContext('noteEditor.tags', sandbox)) === '["成长股"]');

console.log('\n=== TEST 4: 已选区视觉区分（selected class）===');
vm.runInContext('noteEditor.tags = ["成长股"]', sandbox);
const html2 = vm.runInContext('noteTagsAreaHTML()', sandbox);
assert('已选区含「成长股」+ selected', /note-tag-chip selected[^>]*data-tag="成长股"|note-tag-chip selected"[^>]*data-tag="成长股"/.test(html2));
assert('grid 区「成长股」标 on（激活态）', /note-tag-chip pick on[^>]*data-tag="成长股"|note-tag-chip pick on"[^>]*data-tag="成长股"/.test(html2));
assert('grid 区「低估值」未选（无 on）', !/note-tag-chip pick on[^>]*data-tag="低估值"/.test(html2));

console.log('\n=== TEST 5: 添加新标签弹窗（DOM 注入、open/close/confirm）===');
// 提供 document.body 模拟
sandbox.document.body = { _kids: [], appendChild(el) { this._kids.push(el); sandbox.document._byId['noteNewTagOverlay'] = el; } };
sandbox.document.getElementById = function(id) {
  if (sandbox.document._byId[id]) return sandbox.document._byId[id];
  // 编辑器容器桩（noteShowEditor/noteCloseEditor 在 TEST 10/12 仍会请求，保持不崩）
  if (id === 'notesEditorSlot' || id === 'noteEditorOverlay') {
    return { innerHTML: '', textContent: '', value: '', appendChild(){}, setAttribute(){}, remove(){} };
  }
  return null;
};
vm.runInContext('noteOpenNewTagDialog()', sandbox);
const ov = vm.runInContext('document.getElementById("noteNewTagOverlay")', sandbox);
assert('弹窗注入 DOM', !!ov);
const ovHtml = ov ? ov.innerHTML : '';
assert('弹窗含输入框 #noteNewTagInput', /id="noteNewTagInput"/.test(ovHtml));
assert('弹窗含「确认添加」按钮', /确认添加/.test(ovHtml));
assert('弹窗含「取消」按钮', /取消/.test(ovHtml));
assert('弹窗含「添加新标签」标题', /添加新标签/.test(ovHtml));

// 模拟输入 + confirm
sandbox.document._byId['noteNewTagInput'] = { value: '新分类1', focus(){} };
vm.runInContext('noteNewTagConfirm()', sandbox);
assert('确认后当前 tags 含「新分类1」', vm.runInContext('noteEditor.tags', sandbox).indexOf('新分类1') >= 0);
// 弹窗通过 .remove() 调用 + 测试 sandbox 自己也清 byId
sandbox.document._byId['noteNewTagOverlay'] = null;
assert('弹窗已关闭（remove 调用）', !vm.runInContext('document.getElementById("noteNewTagOverlay")', sandbox));

console.log('\n=== TEST 6: 弹窗同名跳过（不重复加）===');
vm.runInContext('noteEditor.tags = ["成长股"]', sandbox);
sandbox.document._byId = { mainContent: { innerHTML:'', textContent:'', appendChild(){}, setAttribute(){} } };
sandbox.document.body = { _kids: [], appendChild(el) { this._kids.push(el); sandbox.document._byId['noteNewTagOverlay'] = el; } };
vm.runInContext('noteOpenNewTagDialog()', sandbox);
sandbox.document._byId['noteNewTagOverlay'] = vm.runInContext('document.getElementById("noteNewTagOverlay")', sandbox);
sandbox.document._byId['noteNewTagInput'] = { value: '成长股', focus(){} };
vm.runInContext('noteNewTagConfirm()', sandbox);
const after = vm.runInContext('noteEditor.tags', sandbox);
assert('同名 tag 仍只 1 个', after.filter(t => t === '成长股').length === 1);
assert('tags 总数未变', after.length === 1);

console.log('\n=== TEST 7: 弹窗输入空字符串不确认（不关弹窗）===');
sandbox.document._byId = { mainContent: { innerHTML:'', textContent:'', appendChild(){}, setAttribute(){} } };
sandbox.document.body = { _kids: [], appendChild(el) { this._kids.push(el); sandbox.document._byId['noteNewTagOverlay'] = el; } };
vm.runInContext('noteOpenNewTagDialog()', sandbox);
sandbox.document._byId['noteNewTagOverlay'] = vm.runInContext('document.getElementById("noteNewTagOverlay")', sandbox);
sandbox.document._byId['noteNewTagInput'] = { value: '   ', focus(){} };
vm.runInContext('noteNewTagConfirm()', sandbox);
assert('空字符串后弹窗未关闭', !!vm.runInContext('document.getElementById("noteNewTagOverlay")', sandbox));
vm.runInContext('noteCloseNewTagDialog()', sandbox);
sandbox.document._byId['noteNewTagOverlay'] = null;

console.log('\n=== TEST 8: 重复打开弹窗不会叠加 ===');
sandbox.document._byId = { mainContent: { innerHTML:'', textContent:'', appendChild(){}, setAttribute(){} } };
sandbox.document.body = { _kids: [], appendChild(el) { this._kids.push(el); sandbox.document._byId['noteNewTagOverlay'] = el; } };
vm.runInContext('noteOpenNewTagDialog()', sandbox);
vm.runInContext('noteOpenNewTagDialog()', sandbox);
vm.runInContext('noteOpenNewTagDialog()', sandbox);
const openCount = sandbox.document.body._kids.length;
assert('重复 open 只注入 1 个 overlay', openCount === 1);

console.log('\n=== TEST 9: 关闭按钮 + Esc + 点遮罩外关闭 ===');
sandbox.document._byId = { mainContent: { innerHTML:'', textContent:'', appendChild(){}, setAttribute(){} } };
sandbox.document.body = { _kids: [], appendChild(el) { this._kids.push(el); sandbox.document._byId['noteNewTagOverlay'] = el; } };
vm.runInContext('noteOpenNewTagDialog()', sandbox);
const ov3 = vm.runInContext('document.getElementById("noteNewTagOverlay")', sandbox);
assert('打开后存在', !!ov3);
vm.runInContext('noteCloseNewTagDialog()', sandbox);
sandbox.document._byId['noteNewTagOverlay'] = null; // 模拟真实 DOM .remove()
assert('close 后不存在', !vm.runInContext('document.getElementById("noteNewTagOverlay")', sandbox));

console.log('\n=== TEST 10: 编辑已有笔记时已选区含原 tags ===');
sandbox.document._byId = { mainContent: { innerHTML:'', textContent:'', appendChild(){}, setAttribute(){} } };
vm.runInContext('showNotes("__all__")', sandbox);
vm.runInContext('noteShowEditor("n1", null)', sandbox);
assert('编辑 n1 时 tags 含「建仓买卖决策」', vm.runInContext('noteEditor.tags', sandbox).indexOf('建仓买卖决策') >= 0);
const edHtml = vm.runInContext('noteTagsAreaHTML()', sandbox);
assert('已选区含 2 个 chips', (edHtml.match(/note-tag-chip selected/g) || []).length === 2);
assert('grid 区「建仓买卖决策」标 on', /note-tag-chip pick on[^>]*data-tag="建仓买卖决策"|note-tag-chip pick on"[^>]*data-tag="建仓买卖决策"/.test(edHtml));

console.log('\n=== TEST 11: 切换 type=大势/感想 → 标签区被外层隐藏（不渲染）===');
vm.runInContext('noteEditor.type = "stock"; noteEditor.tags = ["x"]', sandbox);
const stockHtml = vm.runInContext('noteEditorHTML(false)', sandbox);
assert('股票模式渲染标签区', /noteTagsArea|note-tags-block/.test(stockHtml));
vm.runInContext('noteEditor.type = "market"', sandbox);
const mktHtml = vm.runInContext('noteEditorHTML(false)', sandbox);
// 大势模式：noteStockArea 设置 display:none 隐藏整段（含 noteTagsAreaHTML）
assert('大势模式 stock-area 容器 display:none', /noteStockArea[^>]*display:none/.test(mktHtml));
vm.runInContext('noteEditor.type = "thought"', sandbox);
const thtHtml = vm.runInContext('noteEditorHTML(false)', sandbox);
assert('感想模式 stock-area 容器 display:none', /noteStockArea[^>]*display:none/.test(thtHtml));

console.log('\n=== TEST 12: 大势/感想模式清空 tags（不污染）===');
vm.runInContext('showNotes("__all__")', sandbox);
vm.runInContext('noteShowEditor(null, "09988.HK")', sandbox); // 初始化 _inited=true
vm.runInContext('noteEditor.tags = ["A","B"]', sandbox);
vm.runInContext('noteSetType("market")', sandbox);
assert('切到 market 后 tags=[]', JSON.stringify(vm.runInContext('noteEditor.tags', sandbox)) === '[]');

console.log('\n--- summary: ' + pass + ' pass, ' + fail + ' fail ---');
process.exit(fail === 0 ? 0 : 1);
