// 回归测试：侧栏跳转菜单（openSidebarJumpMenu / jumpToSection / SIDEBAR_JUMP_ITEMS）
// 验证：① 函数与常量存在 ② 路由正确（tab 类→switchDetailTab，笔记→openStockNoteDrawer）
//       ③ openSidebarJumpMenu 在 DOM 桩下不抛错。
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const file = path.resolve(__dirname, '../js/sidebar.js');
const code = fs.readFileSync(file, 'utf8');

const calls = { detail: [], tab: [], note: [] };
function makeEl() {
  return {
    style: {}, _html: '', id: '', className: '',
    set innerHTML(v) { this._html = v; }, get innerHTML() { return this._html; },
    appendChild() {}, addEventListener() {}, removeChild() {}, remove() {},
    getBoundingClientRect() { return { left: 10, top: 10, bottom: 30, right: 40, width: 30, height: 20 }; },
    offsetWidth: 160, offsetHeight: 7 * 34 + 8,
    contains() { return false; }, closest() { return null; }
  };
}
const sandbox = {
  console,
  setTimeout: function () { /* noop：避免异步，仅验证不抛错 */ },
  window: { innerWidth: 1024, innerHeight: 768, event: null, scrollTo() {} },
  document: {
    getElementById() { return null; },
    createElement() { return makeEl(); },
    body: { appendChild() {} },
    head: { appendChild() {} },
    addEventListener() {}, removeEventListener() {},
    documentElement: { clientWidth: 1024, clientHeight: 768 }
  },
  allStocks: [{ id: 'id1', symbol: 'SYM1' }, { id: 'id2', symbol: 'SYM2' }],
  showDetail: function (x) { calls.detail.push(x); },
  switchDetailTab: function (x) { calls.tab.push(x); },
  openStockNoteDrawer: function (x) { calls.note.push(x); }
};
vm.createContext(sandbox);
let failures = 0;
function assert(cond, msg) {
  if (!cond) { failures++; console.log('  ✗ ' + msg); }
  else { console.log('  ✓ ' + msg); }
}

try {
  vm.runInContext(code, sandbox, { filename: 'sidebar.js' });
} catch (e) {
  console.log('LOAD ERROR: ' + e.message);
  process.exit(1);
}

// T1: 函数与常量存在 + 7 项键名/标签正确
assert(typeof sandbox.openSidebarJumpMenu === 'function', 'T1 openSidebarJumpMenu 已定义');
assert(typeof sandbox.closeSidebarJumpMenu === 'function', 'T1 closeSidebarJumpMenu 已定义');
assert(typeof sandbox.jumpToSection === 'function', 'T1 jumpToSection 已定义');
const itemsLen = vm.runInContext('SIDEBAR_JUMP_ITEMS.length', sandbox);
assert(itemsLen === 7, 'T1 SIDEBAR_JUMP_ITEMS 含 7 项 (实=' + itemsLen + ')');
const keys = vm.runInContext('SIDEBAR_JUMP_ITEMS.map(function(i){return i.key;}).join(",")', sandbox);
assert(keys === 'trade,intrinsic,tech,fund,sent,event,notes', 'T1 键名正确: ' + keys);
const labels = vm.runInContext('SIDEBAR_JUMP_ITEMS.map(function(i){return i.label;}).join(",")', sandbox);
assert(labels === '买卖测算,内在估值,技术面,基本面,情绪面,事件跟踪,笔记', 'T1 标签正确: ' + labels);

// T2: 跳买卖测算 → showDetail + switchDetailTab('trade')，不开笔记
calls.detail.length = 0; calls.tab.length = 0; calls.note.length = 0;
vm.runInContext("jumpToSection('id1','trade')", sandbox);
assert(calls.detail.join() === 'id1', 'T2 showDetail(id1) 被调用');
assert(calls.tab.join() === 'trade', 'T2 switchDetailTab(trade) 被调用');
assert(calls.note.length === 0, 'T2 不调用 openStockNoteDrawer');

// T3: 跳笔记 → showDetail + openStockNoteDrawer(由 id 解析出的 symbol)
calls.detail.length = 0; calls.tab.length = 0; calls.note.length = 0;
vm.runInContext("jumpToSection('id1','notes')", sandbox);
assert(calls.detail.join() === 'id1', 'T3 showDetail(id1) 被调用');
assert(calls.note.join() === 'SYM1', 'T3 openStockNoteDrawer(SYM1) 被调用 (id→symbol)');
assert(calls.tab.length === 0, 'T3 不调用 switchDetailTab');

// T4: 技术面/基本面/情绪面/事件跟踪 均走 switchDetailTab
['tech', 'fund', 'sent', 'event'].forEach(function (k) {
  calls.detail.length = 0; calls.tab.length = 0; calls.note.length = 0;
  vm.runInContext("jumpToSection('id2','" + k + "')", sandbox);
  assert(calls.detail.join() === 'id2' && calls.tab.join() === k && calls.note.length === 0,
    'T4 jumpToSection(id2,' + k + ') → switchDetailTab(' + k + ')');
});

// T5: openSidebarJumpMenu 在 null evt 下不抛错（DOM 桩）
let threw = false;
try { vm.runInContext("openSidebarJumpMenu('id1', null)", sandbox); }
catch (e) { threw = true; console.log('  T5 err: ' + e.message); }
assert(!threw, 'T5 openSidebarJumpMenu(null evt) 不抛错');

console.log('\n' + (failures === 0 ? 'ALL PASS (0 FAIL)' : (failures + ' FAIL')));
process.exit(failures === 0 ? 0 : 1);
