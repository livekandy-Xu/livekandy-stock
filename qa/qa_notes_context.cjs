// ============= QA 单元测试：js/notes.js 核心纯逻辑 =============
// 运行环境：Node（无浏览器）。用内存 mock 模拟 localStorage / document / window。
// 加载方式：vm.runInThisContext，并把被测函数显式导出到 global.__notes_api。
//
// 被测函数（来自 js/notes.js 全局函数）：
//   loadNotes / saveNotes / noteMatchesContext / filterNotesByContext /
//   getNoteCount / notesApplySearch / noteQuickDetermineType /
//   createNote / noteQuickSave  + 常量 NOTE_MODULES / GLOBAL_MODULES / NOTE_MODULE_JUMP
//
// 设计依据：docs/notes_context_design.md (T01–T02) + prd_contextual_notes.md

'use strict';

const fs = require('fs');
const vm = require('vm');
const path = require('path');
const assert = require('assert');

// ---------- 1. 搭建 mock 环境 ----------
const _store = {};
global.localStorage = {
  getItem: (k) => (Object.prototype.hasOwnProperty.call(_store, k) ? _store[k] : null),
  setItem: (k, v) => { _store[k] = String(v); },
  removeItem: (k) => { delete _store[k]; }
};

const noop = function () {};
const makeEl = function () {
  return {
    appendChild: noop, removeChild: noop,
    addEventListener: noop, removeEventListener: noop,
    setAttribute: noop, getAttribute: () => null,
    style: {}, classList: { toggle: noop, add: noop, remove: noop },
    querySelector: () => null, querySelectorAll: () => [],
    insertAdjacentHTML: noop, closest: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, bottom: 0, right: 0 }),
    focus: noop, contains: () => false
  };
};
global.document = {
  getElementById: () => null,
  createElement: () => makeEl(),
  querySelector: () => null,
  querySelectorAll: () => [],
  body: { appendChild: noop, remove: noop },
  addEventListener: noop,
  removeEventListener: noop
};
global.window = { innerWidth: 1000, innerHeight: 800 };
global.allStocks = [];
global.currentStockId = null;

// ---------- 2. 加载 notes.js ----------
const notesPath = path.resolve(__dirname, '..', 'js', 'notes.js');
let code = fs.readFileSync(notesPath, 'utf8');
// 把被测绑定显式挂到 global.__notes_api，规避 eval/const 作用域问题
code += `
;global.__notes_api = {
  loadNotes, saveNotes, noteMatchesContext, filterNotesByContext,
  getNoteCount, notesApplySearch, noteQuickDetermineType,
  createNote, noteQuickSave,
  NOTE_MODULES, GLOBAL_MODULES, NOTE_MODULE_JUMP,
  NOTE_STORE_KEY, NOTE_TYPE_STOCK, NOTE_TYPE_MARKET, NOTE_TYPE_THOUGHT
};`;
vm.runInThisContext(code, { filename: 'notes.js' });
const N = global.__notes_api;

// 加载校验
assert.strictEqual(typeof N.filterNotesByContext, 'function', 'filterNotesByContext 未加载');
assert.strictEqual(typeof N.noteMatchesContext, 'function', 'noteMatchesContext 未加载');
assert.strictEqual(typeof N.noteQuickSave, 'function', 'noteQuickSave 未加载');

// ---------- 3. 测试夹具 ----------
function clearNotes() { for (const k in _store) delete _store[k]; }
function nowMinus(ms) { return Date.now() - ms; }

// ---------- 4. 轻量测试运行器 ----------
let pass = 0, fail = 0;
const failures = [];
function test(name, fn) {
  try {
    fn();
    pass++;
    console.log('  \u2713 ' + name);
  } catch (e) {
    fail++;
    failures.push({ name: name, message: e.message });
    console.log('  \u2717 ' + name + '  ::  ' + e.message);
  }
}

console.log('\n=== StockInsight 上下文笔记系统 · 逻辑单测 ===\n');

// ---------- a. 新笔记精确定位：命中本模块，不命中其它模块 ----------
test('a. 新笔记(module=valuation,symbol=600519.SZ) 命中 valuation，不命中 tech', function () {
  clearNotes();
  const now = Date.now();
  N.saveNotes([{
    id: 'n1', type: N.NOTE_TYPE_STOCK, module: 'valuation', symbol: '600519.SZ',
    stockName: '贵州茅台', tag: null, tags: ['估值'], content: 'PEG 0.8 合理',
    createdAt: now, updatedAt: now
  }]);
  const hit = N.filterNotesByContext('valuation', '600519.SZ');
  assert.strictEqual(hit.length, 1, 'valuation 上下文应命中 1 条，实际 ' + hit.length);
  assert.strictEqual(hit[0].id, 'n1');
  const miss = N.filterNotesByContext('tech', '600519.SZ');
  assert.strictEqual(miss.length, 0, 'tech 上下文不应命中，实际 ' + miss.length);
});

// ---------- b. global 模块：命中 (global,'')，不命中具体模块 ----------
test('b. 新笔记(module=global,symbol=null) 命中 (global,\'\')，不命中 valuation', function () {
  clearNotes();
  const now = Date.now();
  N.saveNotes([{
    id: 'n2', type: N.NOTE_TYPE_MARKET, module: 'global', symbol: null,
    stockName: null, tag: null, tags: [], content: '大盘风险偏好下降',
    createdAt: now, updatedAt: now
  }]);
  const hit = N.filterNotesByContext('global', '');
  assert.strictEqual(hit.length, 1, 'global 上下文应命中 1 条，实际 ' + hit.length);
  const miss = N.filterNotesByContext('valuation', '600519.SZ');
  assert.strictEqual(miss.length, 0, 'valuation 上下文不应命中 global 笔记，实际 ' + miss.length);
});

// ---------- c. 旧数据(无 module) 个股笔记：严格作用域，不泄漏进具体板块抽屉 ----------
// 重组(c088a79)后 noteMatchesContext 对无 module 旧笔记仅在 __all__/''/global 未限定查询下命中，
// 不泄漏进具体板块(valuation/tech)抽屉；跨板块聚合靠 (__all__,symbol) 按 symbol 命中。
test('c. 旧笔记(type=stock,symbol=600519.SZ,无module) 不泄漏进具体板块(valuation/tech 均不命中)；(__all__,symbol) 跨板块聚合命中；(global,\'\') 不命中', function () {
  clearNotes();
  const now = Date.now();
  N.saveNotes([{
    // 注意：刻意不写 module 字段（旧数据）
    id: 'n3', type: N.NOTE_TYPE_STOCK, symbol: '600519.SZ',
    stockName: '贵州茅台', tag: null, tags: ['估值'], content: '旧数据按 symbol 兼容',
    createdAt: now, updatedAt: now
  }]);
  // 板块严格作用域：具体模块抽屉不接收无 module 旧笔记
  const hitVal = N.filterNotesByContext('valuation', '600519.SZ');
  assert.strictEqual(hitVal.length, 0, 'valuation 抽屉不应命中无 module 旧个股笔记（严格作用域），实际 ' + hitVal.length);
  const hitTech = N.filterNotesByContext('tech', '600519.SZ');
  assert.strictEqual(hitTech.length, 0, 'tech 抽屉不应命中无 module 旧个股笔记，实际 ' + hitTech.length);
  // 跨板块聚合（__all__ + 该 symbol）仍按 symbol 命中，供「全部笔记」抽屉
  const hitAll = N.filterNotesByContext('__all__', '600519.SZ');
  assert.strictEqual(hitAll.length, 1, '(__all__,symbol) 跨板块聚合应按 symbol 命中旧个股笔记，实际 ' + hitAll.length);
  const missGlobal = N.filterNotesByContext('global', '');
  assert.strictEqual(missGlobal.length, 0, '旧 stock 笔记不应落入 (global,\'\')，实际 ' + missGlobal.length);
});

// ---------- d. 旧数据(无 module) 无symbol 感想笔记：命中 (global,'') ----------
test('d. 旧笔记(type=thought,symbol=null,无module) 命中 (global,\'\')', function () {
  clearNotes();
  const now = Date.now();
  N.saveNotes([{
    id: 'n4', type: N.NOTE_TYPE_THOUGHT, symbol: null,
    stockName: null, tag: null, tags: [], content: '投资感想旧数据',
    createdAt: now, updatedAt: now
  }]);
  const hit = N.filterNotesByContext('global', '');
  assert.strictEqual(hit.length, 1, '(global,\'\') 应兼容命中旧 thought 笔记，实际 ' + hit.length);
});

// ---------- e. getNoteCount 计数正确 ----------
test('e. getNoteCount(\'valuation\',\'600519.SZ\') 计数正确', function () {
  clearNotes();
  const now = Date.now();
  N.saveNotes([
    { id: 'e1', type: N.NOTE_TYPE_STOCK, module: 'valuation', symbol: '600519.SZ', stockName: '贵州茅台', tag: null, tags: [], content: 'a', createdAt: now, updatedAt: now },
    { id: 'e2', type: N.NOTE_TYPE_STOCK, module: 'valuation', symbol: '600519.SZ', stockName: '贵州茅台', tag: null, tags: [], content: 'b', createdAt: now, updatedAt: now },
    { id: 'e3', type: N.NOTE_TYPE_STOCK, module: 'tech', symbol: '600519.SZ', stockName: '贵州茅台', tag: null, tags: [], content: 'c', createdAt: now, updatedAt: now }
  ]);
  assert.strictEqual(N.getNoteCount('valuation', '600519.SZ'), 2, 'valuation 计数应为 2');
  assert.strictEqual(N.getNoteCount('tech', '600519.SZ'), 1, 'tech 计数应为 1');
  assert.strictEqual(N.getNoteCount('valuation', '000001.SZ'), 0, '其它个股应计 0');
});

// ---------- f. 搜索：content/tags 命中，不含过滤；大小写不敏感；中文 includes ----------
test('f. notesApplySearch 关键字过滤(content/tags/大小写/中文)', function () {
  clearNotes();
  // 注意：两条笔记均为 module='valuation'（标签=“估值”），故不能用“估值”做标签命中用例，
  // 否则会与模块标签“估值”碰撞。改用不与其他字段冲突的标签“护城河”。
  const list = [
    { id: 'f1', type: N.NOTE_TYPE_STOCK, module: 'valuation', symbol: '600519.SZ', stockName: '贵州茅台', tags: ['护城河'], content: 'PEG 0.8 合理' },
    { id: 'f2', type: N.NOTE_TYPE_STOCK, module: 'valuation', symbol: '600519.SZ', stockName: '贵州茅台', tags: ['风险'], content: '短期有回调压力' }
  ];
  // 大小写不敏感：'peg' 应保留 f1
  let r = N.notesApplySearch(list, 'peg');
  assert.strictEqual(r.length, 1, "搜索 'peg'(小写) 应保留含 'PEG' 的 f1");
  assert.strictEqual(r[0].id, 'f1');
  // 中文 includes：'合理' 应保留 f1
  r = N.notesApplySearch(list, '合理');
  assert.strictEqual(r.length, 1, "搜索 '合理' 应保留 f1");
  assert.strictEqual(r[0].id, 'f1');
  // 标签命中：'护城河' 应保留 f1（不与模块标签“估值”碰撞）
  r = N.notesApplySearch(list, '护城河');
  assert.strictEqual(r.length, 1, "搜索标签 '护城河' 应保留 f1");
  assert.strictEqual(r[0].id, 'f1');
  // 不含关键字：应过滤为空
  r = N.notesApplySearch(list, '完全不存在的关键字zzz');
  assert.strictEqual(r.length, 0, '无关关键字应返回空');
});

// ---------- g. 空 keyword 返回全集 ----------
test('g. 空 keyword 返回原数组(不变)', function () {
  const list = [{ id: 'g1', content: 'x' }, { id: 'g2', content: 'y' }];
  const r1 = N.notesApplySearch(list, '');
  const r2 = N.notesApplySearch(list, '   ');
  assert.strictEqual(r1.length, 2, '空串应返回全集');
  assert.strictEqual(r2.length, 2, '纯空格应返回全集');
  assert.strictEqual(r1, list, '空串应返回同一引用(原数组)');
});

// ---------- h. noteQuickDetermineType ----------
test('h. noteQuickDetermineType(\'valuation\',\'600519.SZ\') => stock', function () {
  assert.strictEqual(N.noteQuickDetermineType('valuation', '600519.SZ'), N.NOTE_TYPE_STOCK);
});
test('i. noteQuickDetermineType(\'macro\',\'\') => market (macro∈GLOBAL_MODULES)', function () {
  assert.ok(N.GLOBAL_MODULES.indexOf('macro') >= 0, 'macro 应在 GLOBAL_MODULES 中');
  assert.strictEqual(N.noteQuickDetermineType('macro', ''), N.NOTE_TYPE_MARKET);
});
test('j. noteQuickDetermineType(\'valuation\',\'\') => thought', function () {
  assert.strictEqual(N.noteQuickDetermineType('valuation', ''), N.NOTE_TYPE_THOUGHT);
});

// ---------- k. noteQuickSave 落盘正确 ----------
test('k. noteQuickSave 新增 1 条且字段正确；getNoteCount 变为 1', function () {
  clearNotes();
  const ok = N.noteQuickSave('valuation', '600519.SZ', 'PEG 0.8 合理', ['估值']);
  assert.strictEqual(ok, true, 'noteQuickSave 应返回 true');
  const arr = N.loadNotes();
  assert.strictEqual(arr.length, 1, 'localStorage 应新增 1 条');
  const n = arr[0];
  assert.strictEqual(n.module, 'valuation', 'module 应为 valuation');
  assert.strictEqual(n.type, N.NOTE_TYPE_STOCK, 'type 应为 stock');
  assert.strictEqual(n.symbol, '600519.SZ', 'symbol 应为 600519.SZ');
  assert.strictEqual(n.content, 'PEG 0.8 合理', 'content 应原样保存');
  assert.deepStrictEqual(n.tags, ['估值'], 'tags 应为 [估值]');
  assert.strictEqual(N.getNoteCount('valuation', '600519.SZ'), 1, '计数应为 1');
});

// ---------- l. createNote 同 id 应更新而非重复 ----------
test('l. createNote 用相同 id 再次调用 → 更新而非新增(数组长度不变)', function () {
  clearNotes();
  N.createNote({ id: 'dup', type: N.NOTE_TYPE_STOCK, module: 'valuation', symbol: '600519.SZ', content: 'v1', createdAt: Date.now(), updatedAt: Date.now() });
  assert.strictEqual(N.loadNotes().length, 1, '初次应 1 条');
  N.createNote({ id: 'dup', type: N.NOTE_TYPE_STOCK, module: 'valuation', symbol: '600519.SZ', content: 'v2', createdAt: Date.now(), updatedAt: Date.now() });
  const arr = N.loadNotes();
  assert.strictEqual(arr.length, 1, '同 id 再次写入长度应仍为 1(更新非新增)');
  assert.strictEqual(arr[0].content, 'v2', '内容应被更新为 v2');
});

// ---------- m. 空 content 的 noteQuickSave 不写入 ----------
test('m. 空 content 的 noteQuickSave 不写入(数量不增加)', function () {
  clearNotes();
  N.noteQuickSave('valuation', '600519.SZ', '有效内容', ['估值']);
  assert.strictEqual(N.getNoteCount('valuation', '600519.SZ'), 1, '先写入 1 条');
  const okEmpty = N.noteQuickSave('valuation', '600519.SZ', '   ', ['估值']);
  assert.strictEqual(okEmpty, false, '空内容应返回 false');
  assert.strictEqual(N.getNoteCount('valuation', '600519.SZ'), 1, '空内容不应增加数量');
  const okNull = N.noteQuickSave('valuation', '600519.SZ', '', null);
  assert.strictEqual(okNull, false, '空串应返回 false');
  assert.strictEqual(N.getNoteCount('valuation', '600519.SZ'), 1, '空串不应增加数量');
});

// ---------- n. 空 localStorage 不报错 ----------
test('n. filterNotesByContext 对空 localStorage 返回 [] 且不抛错', function () {
  clearNotes();
  let r;
  assert.doesNotThrow(function () { r = N.filterNotesByContext('valuation', '600519.SZ'); }, '空存储不应抛错');
  assert.deepStrictEqual(r, [], '空存储应返回空数组');
});

// ---------- o. notesApplySearch([], 'x') 返回 [] ----------
test('o. notesApplySearch([], \'x\') 返回 []', function () {
  const r = N.notesApplySearch([], 'x');
  assert.deepStrictEqual(r, [], '空数组搜索应返回空数组');
});

// ---------- 汇总 ----------
const total = pass + fail;
console.log('\n--- 结果 ---');
console.log('总计 ' + total + ' 条 | 通过 ' + pass + ' | 失败 ' + fail);
if (failures.length) {
  console.log('失败用例：');
  failures.forEach(function (f) { console.log('  - ' + f.name + ' : ' + f.message); });
}
process.exit(fail === 0 ? 0 : 1);
