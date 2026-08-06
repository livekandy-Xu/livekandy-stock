'use strict';
/*
 * QA：笔记去重 / 板块作用域 / 样式溢出 三处改动验证
 * 工程师：寇豆码 | QA：严过关 | 轮次：R1（最多 2 轮）
 * 环境：Node(vm 沙箱) + 最小 DOM/localStorage mock（无浏览器）
 *
 * 覆盖：
 *  [0] node --check 对 js/notes.js 通过
 *  [1] prototype.html 脚本清单（notes.js 在，无 techkline 误删）
 *  [2] 笔记去重（DOM 结构）：noteCardContextHTML 不再含 note-card-write，含 note-card-badge + 「查看本卡片笔记」
 *  [3] 板块作用域（核心）：noteMatchesContext 6 场景必全过
 *  [4] 徽标计数为板块级：getNoteCount('tech',sym) 不跨板块累加
 *  [5] CSS 溢出规则存在性（.rt-table / .mom-row / .qtrack-row / .note-card-drawer）
 *  [6] 无回归：injectNoteModuleRail 仍含 note-card-write global 按钮
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

const NODE = 'C:\\Users\\honor\\.workbuddy\\binaries\\node\\versions\\22.22.2\\node.exe';
const ROOT = 'D:\\WorkBuddy\\StockInsight';
const JS_DIR = path.join(ROOT, 'js');
const NOTES_JS = path.join(JS_DIR, 'notes.js');
const THEME_CSS = path.join(ROOT, 'app-theme.css');
const HTML = path.join(ROOT, 'prototype.html');
const NOTE_STORE_KEY = 'stockinsight_notes';

let pass = 0, fail = 0;
const fails = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  \u2705 ' + name); }
  else { fail++; fails.push({ name: name, detail: detail || '' }); console.log('  \u274c ' + name + (detail ? ' — ' + detail : '')); }
}

// ---------------- 轻量 DOM mock（与既有 QA 一致） ----------------
function makeEl(tag) {
  const el = {
    tagName: tag || 'div', _html: '', _outer: undefined, className: '', id: '', style: {},
    children: [], parentNode: null, _q: {}, _listeners: {}, _attrs: {},
    _clicked: false, download: '', href: '',
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); },
      contains(c) { return this._s.has(c); },
      toggle(c) { if (this._s.has(c)) this._s.delete(c); else this._s.add(c); }
    },
    setAttribute(k, v) { this._attrs[k] = v; },
    getAttribute(k) { return (k in this._attrs) ? this._attrs[k] : null; },
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); },
    insertBefore(c) { this.children.unshift(c); return c; },
    get firstChild() { return this.children[0] || null; },
    insertAdjacentHTML(p, h) { this._html += h; },
    querySelector(sel) { if (!this._q[sel]) this._q[sel] = makeEl('div'); return this._q[sel]; },
    querySelectorAll() { return []; },
    remove() {}, contains() { return false; },
    getBoundingClientRect() { return { left: 100, top: 100, bottom: 120, right: 200 }; },
    closest() { return null; },
    click() { this._clicked = true; },
    addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); },
    removeEventListener(type, fn) { if (this._listeners[type]) { const i = this._listeners[type].indexOf(fn); if (i >= 0) this._listeners[type].splice(i, 1); } }
  };
  Object.defineProperty(el, 'innerHTML', { get() { return this._html; }, set(v) { this._html = String(v); } });
  Object.defineProperty(el, 'outerHTML', { get() { return this._outer !== undefined ? this._outer : ''; }, set(v) { this._outer = String(v); } });
  return el;
}

const localStorageMock = {
  _d: {},
  getItem(k) { return (k in this._d) ? this._d[k] : null; },
  setItem(k, v) { this._d[k] = String(v); },
  removeItem(k) { delete this._d[k]; }
};

const sandbox = {
  console,
  localStorage: localStorageMock,
  document: {
    _byId: {},
    _listeners: {},
    getElementById(id) {
      if (!this._byId[id]) { const e = makeEl('div'); e.id = id; this._byId[id] = e; }
      return this._byId[id];
    },
    createElement(tag) { return makeEl(tag); },
    head: makeEl('head'),
    body: makeEl('body'),
    addEventListener() {}, removeEventListener() {}
  },
  location: { protocol: 'file:' },
  setTimeout: setTimeout, clearTimeout: clearTimeout,
  addEventListener: function () {}, removeEventListener: function () {},
  window: null, globalThis: null,
  // 预置常见全局，避免未声明变量 ReferenceError
  allStocks: [], currentStockId: null, currentStock: null, homeView: 'list'
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;

// ---------------- [0] node --check ----------------
console.log('\n[0] node --check 语法检查：js/notes.js');
try {
  execFileSync(NODE, ['--check', NOTES_JS], { stdio: 'pipe', timeout: 30000 });
  check('node --check 通过: js/notes.js', true);
} catch (e) {
  check('node --check 通过: js/notes.js', false, (e.stderr || e.stdout || e.message || '').toString().slice(0, 300));
}

// ---------------- [1] prototype.html 脚本清单 ----------------
console.log('\n[1] prototype.html 脚本清单');
const htmlTxt = fs.readFileSync(HTML, 'utf8');
check('prototype.html 含 "js/notes.js"', htmlTxt.indexOf('js/notes.js') >= 0);
check('prototype.html 不含被误删的 "techkline.js"（防误删回归）', htmlTxt.indexOf('techkline.js') < 0);

// ---------------- 加载 notes.js 进 vm（暴露纯函数） ----------------
console.log('\n[2] 加载 notes.js 至 vm 沙箱（暴露纯函数）');
let ctx = sandbox, loaded = true, loadErr = '';
try {
  let code = fs.readFileSync(NOTES_JS, 'utf8');
  code += '\n;Object.assign(globalThis, { noteCardContextHTML, noteMatchesContext, getNoteCount, loadNotes, saveNotes, createNote, noteEscape, NOTE_STORE_KEY });';
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'notes.js' });
  ctx = sandbox;
} catch (e) {
  loaded = false; loadErr = (e && (e.stack || e.message)) || String(e);
}
check('notes.js 加载并暴露纯函数', loaded, loadErr);

// 清空 localStorage 保证可重复
function clearStore() { localStorageMock._d = {}; }

// ---------------- [2] 笔记去重（DOM 结构） ----------------
console.log('\n[2] 笔记去重（DOM 结构）：noteCardContextHTML');
if (loaded) {
  clearStore();
  let html = '', err = '';
  try { html = ctx.noteCardContextHTML('tech', '002594.SZ'); } catch (e) { err = e.message + '\n' + (e.stack || ''); }
  check('noteCardContextHTML 不抛错', !err, err);
  check('noteCardContextHTML 不含 note-card-write（板块级写笔记按钮已移除）', html.indexOf('note-card-write') < 0, 'html=' + html);
  check('noteCardContextHTML 含 note-card-badge（仅徽标入口）', html.indexOf('note-card-badge') >= 0);
  check('noteCardContextHTML 含「查看本卡片笔记」字样', html.indexOf('查看本卡片笔记') >= 0, 'html=' + html);
  check('noteCardContextHTML title 使用「查看本卡片笔记（N）」格式', /查看本卡片笔记（\d+）/.test(html), 'title=' + (html.match(/title="([^"]*)"/) || [])[1]);
}

// ---------------- [3] 板块作用域（核心） ----------------
console.log('\n[3] 板块作用域（核心）：noteMatchesContext 6 场景');
if (loaded) {
  const techNote = { module: 'tech', symbol: 'A', type: 'stock', content: 't' };
  const legacyStock = { module: '', symbol: 'A', type: 'stock', content: 'l' };
  const legacyMarket = { module: '', type: 'market', content: 'm' };

  const cases = [
    ['tech 笔记 query(tech,A) → true', ctx.noteMatchesContext(techNote, 'tech', 'A'), true],
    ['tech 笔记 query(sentiment,A) → false（不泄漏到 sentiment）', ctx.noteMatchesContext(techNote, 'sentiment', 'A'), false],
    ['legacy 个股笔记 query(tech,A) → false（不进 tech 抽屉）', ctx.noteMatchesContext(legacyStock, 'tech', 'A'), false],
    ['legacy 个股笔记 query(__all__,A) → true', ctx.noteMatchesContext(legacyStock, '__all__', 'A'), true],
    ['legacy 市场笔记 query(global) → true', ctx.noteMatchesContext(legacyMarket, 'global', ''), true],
    ['legacy 个股笔记 query(global) → false', ctx.noteMatchesContext(legacyStock, 'global', ''), false]
  ];
  cases.forEach(function (c) {
    check(c[0], c[1] === c[2], 'got=' + c[1] + ' expected=' + c[2]);
  });
}

// ---------------- [4] 徽标计数为板块级 ----------------
console.log('\n[4] 徽标计数为板块级：getNoteCount 不跨板块累加');
if (loaded) {
  clearStore();
  const sym = '002594.SZ';
  const notes = [
    { id: 'n1', module: 'tech', symbol: sym, type: 'stock', content: 'tech note' },
    { id: 'n2', module: 'sentiment', symbol: sym, type: 'stock', content: 'sent note' }
  ];
  localStorageMock.setItem(NOTE_STORE_KEY, JSON.stringify(notes));
  const techCount = ctx.getNoteCount('tech', sym);
  const sentCount = ctx.getNoteCount('sentiment', sym);
  const allCount = ctx.getNoteCount('__all__', sym); // (__all__,symbol) 跨板块聚合：返回该股全部 stock 笔记（tech+sentiment 各 1），不重复计数
  check('getNoteCount(tech,' + sym + ') === 1（同 symbol 不同板块不累加）', techCount === 1, 'got=' + techCount);
  check('getNoteCount(sentiment,' + sym + ') === 1', sentCount === 1, 'got=' + sentCount);
  check('getNoteCount(__all__,' + sym + ') === 2（跨板块聚合该股全部 stock 笔记，不重复）', allCount === 2, 'got=' + allCount);
}

// ---------------- [5] CSS 溢出规则存在性 ----------------
console.log('\n[5] CSS 溢出规则存在性：app-theme.css');
const css = fs.readFileSync(THEME_CSS, 'utf8');
check('.rt-table 含 min-width:560px', /\.rt-table\{[^}]*min-width:560px/.test(css));
check('.rt-table td 含 word-break:break-word（断词）', /\.rt-table td\{[^}]*word-break:break-word/.test(css));
check('.mom-row > * 含 min-width:0', /\.mom-row > \*[^}]*min-width:0/s.test(css));
check('.qtrack-row > * 含 min-width:0', /\.qtrack-row > \*\{[^}]*min-width:0/.test(css));
check('.note-card-drawer 含 overflow-x:hidden', /\.note-card-drawer\{[^}]*overflow-x:hidden/.test(css));

// ---------------- [6] 无回归：injectNoteModuleRail 仍含 note-card-write global ----------------
console.log('\n[6] 无回归：injectNoteModuleRail 仍含 note-card-write global 按钮');
const notesSrc = fs.readFileSync(NOTES_JS, 'utf8');
const fnMatch = notesSrc.match(/function injectNoteModuleRail[\s\S]*?\n\}/);
const fnBody = fnMatch ? fnMatch[0] : '';
check('notes.js 含 injectNoteModuleRail 定义', fnBody.length > 0);
check('injectNoteModuleRail 体内仍含 "note-card-write global" 写笔记按钮', fnBody.indexOf('note-card-write global') >= 0, 'body=' + fnBody.slice(0, 120));
check('injectNoteModuleRail 体内调用 openCardNoteDrawer（入口未废）', fnBody.indexOf('openCardNoteDrawer') >= 0);

// ---------------- 收尾 ----------------
function finish() {
  const total = pass + fail;
  const rate = total ? Math.round((pass / total) * 100) : 0;
  console.log('\n================ 测试报告 ================');
  console.log('总用例: ' + total + ' | 通过: ' + pass + ' | 失败: ' + fail + ' | 通过率: ' + rate + '%');
  let routing;
  if (fail === 0) routing = 'NoOne（全部通过，无需返工）';
  else routing = 'Engineer（寇豆码）— 见下方失败用例';
  if (fail > 0) {
    console.log('\n[失败用例]');
    fails.forEach(function (f) { console.log('  - ' + f.name + (f.detail ? '  | ' + f.detail : '')); });
  }
  console.log('\n智能路由裁定: ' + routing);
  process.exit(fail === 0 ? 0 : 1);
}
finish();
