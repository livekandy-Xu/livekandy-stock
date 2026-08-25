'use strict';
/*
 * QA 渲染级验证 — 全站板块说明 (section_explain.js)
 * 工程师：寇豆码 | QA：严过关
 * 环境：Node + 轻量 mock（无浏览器），独立验证「按钮真挂上卡片标题 / 说明浮层 HTML 三段齐全」。
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execSync } = require('child_process');

const NODE = process.execPath;
// 项目根：qa/ 的上级目录；可用 STOCK_ROOT 覆盖。
const ROOT = process.env.STOCK_ROOT ? path.resolve(process.env.STOCK_ROOT)
  : path.resolve(__dirname, '..');
const JS_DIR = path.join(ROOT, 'js');
const SRC = path.join(JS_DIR, 'section_explain.js');

let pass = 0, fail = 0;
const fails = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; fails.push({ name, detail }); console.log('  ❌ ' + name + (detail ? ' — ' + detail : '')); }
}

// ---------------- 轻量 mock ----------------
function makeEl(opts) {
  opts = opts || {};
  const el = {
    _html: '', _inserted: '', children: [], className: '', id: '', style: {},
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); },
      remove(c) { this._s.delete(c); },
      contains(c) { return this._s.has(c); }
    },
    setAttribute() {},
    appendChild(c) { this.children.push(c); },
    insertBefore(c) { this.children.unshift(c); },
    get firstChild() { return this.children[0] || null; },
    insertAdjacentHTML(pos, html) { this._inserted += html; },
    querySelector(sel) { return opts.querySelector ? opts.querySelector(sel) : null; },
    querySelectorAll(sel) { return opts.querySelectorAll ? opts.querySelectorAll(sel) : []; },
    remove() {},
    contains() { return false; },
    getBoundingClientRect() { return { left: 100, top: 100, bottom: 120, right: 200 }; },
    closest() { return null; },
    addEventListener() {}, removeEventListener() {}
  };
  Object.defineProperty(el, 'innerHTML', {
    get() { return this._html; },
    set(v) { this._html = String(v); }
  });
  return el;
}

global.localStorage = {
  _d: {},
  getItem(k) { return (k in this._d) ? this._d[k] : null; },
  setItem(k, v) { this._d[k] = String(v); },
  removeItem(k) { delete this._d[k]; }
};
global.allStocks = [];
global.currentStockId = null;
global.NOTE_MODULES = {}; // notes 函数兜底 stub（本文件运行时才引用，globally guarded）
global.document = {
  _byId: {},
  getElementById(id) { return this._byId[id] || null; },
  createElement() { return makeEl(); },
  body: makeEl(),
  addEventListener() {},
  removeEventListener() {}
};
// window 故意不定义，验证 typeof window !== 'undefined' 兜底分支

// ---------------- 加载源码 ----------------
let loaded = true, loadErr = '';
try {
  if (!fs.existsSync(SRC)) throw new Error('文件不存在: ' + SRC);
  const code = fs.readFileSync(SRC, 'utf8') +
    '\n;Object.assign(globalThis,{SECTION_EXPLAIN,SECTION_EXPLAIN_BY_ID,getSectionExplainHTML,' +
    'appendSectionExplainToTitle,injectSectionExplainInto,injectSectionExplainRail,toggleSectionExplain,' +
    'decorateSectionExplainDetailStatic,decorateSectionExplainDetailTab,decorateSectionExplainMacro,' +
    'decorateSectionExplainCelebrity,decorateSectionExplainUSPolicy,decorateSectionExplainOverview});';
  vm.runInThisContext(code, { filename: SRC });
} catch (e) {
  loaded = false;
  loadErr = e.message;
}

console.log('\n================ QA: 全站板块说明 渲染级验证 ================');
console.log('NODE: ' + NODE);
console.log('PROJECT_ROOT: ' + ROOT);
console.log('SRC: ' + SRC);

// ---------------- 冒烟：node --check 9 文件 + HTML/CSS 引用 ----------------
console.log('\n[冒烟] node --check + 引用核对');
const SMOKE_FILES = [
  'section_explain.js', 'detail.js', 'panels_tech.js', 'panels_fund.js',
  'panels_sent.js', 'macro.js', 'celebrity.js', 'us_policy.js', 'list.js'
];
let smokeOk = true;
SMOKE_FILES.forEach(f => {
  const fp = path.join(JS_DIR, f);
  let ok = true, msg = '';
  try {
    execSync('"' + NODE + '" --check "' + fp + '"', { stdio: 'pipe' });
  } catch (e) {
    ok = false; msg = (e.stderr || e.stdout || '').toString().split('\n')[0];
  }
  if (!ok) smokeOk = false;
  check('node --check ' + f, ok, msg);
});

// prototype.html 引用
let htmlRef = false, htmlMsg = '';
try {
  const html = fs.readFileSync(path.join(ROOT, 'prototype.html'), 'utf8');
  htmlRef = /<script[^>]+src=["']js\/section_explain\.js["'][^>]*>/i.test(html);
  if (!htmlRef) htmlMsg = 'prototype.html 未含 js/section_explain.js 的 <script>';
} catch (e) { htmlRef = false; htmlMsg = e.message; }
if (!htmlRef) smokeOk = false;
check('prototype.html 引用 section_explain.js', htmlRef, htmlMsg);

// app-theme.css 三个类
let cssOk = true, cssMsg = '';
try {
  const css = fs.readFileSync(path.join(ROOT, 'app-theme.css'), 'utf8');
  const need = ['.section-explain-btn', '.section-explain-rail', '.section-explain-drawer'];
  const miss = need.filter(c => css.indexOf(c) < 0);
  if (miss.length) { cssOk = false; cssMsg = '缺失: ' + miss.join(','); }
} catch (e) { cssOk = false; cssMsg = e.message; }
if (!cssOk) smokeOk = false;
check('app-theme.css 含 .section-explain-btn/.rail/.drawer', cssOk, cssMsg);

// ---------------- 功能断言 a–e ----------------
if (!loaded) {
  check('加载 section_explain.js', false, loadErr);
  console.log('\n⛔ 源码未加载，功能断言跳过（可能是交付缺失或语法错）。');
} else {
  console.log('\n[功能] 加载成功，开始断言 a–e');
  check('typeof getSectionExplainHTML === function', typeof global.getSectionExplainHTML === 'function');
  check('SECTION_EXPLAIN 为对象', typeof global.SECTION_EXPLAIN === 'object' && global.SECTION_EXPLAIN && !Array.isArray(global.SECTION_EXPLAIN));

  // (a) 16 key 齐全
  const EXPECTED = ['valuation','buysell','tech','holders','fundamental','consensus','sixgate','sotp','sentiment',
    'policy','us_policy','macro','macro_growth','observe','buffett','marketMargin','celebrity','overview'];
  const keys = Object.keys(global.SECTION_EXPLAIN);
  check('(a) key 数量 ≥ 基线 18（注册表随功能增长）', keys.length >= 18, '实际 ' + keys.length);
  const missing = EXPECTED.filter(k => !(k in global.SECTION_EXPLAIN));
  check('(a) 18 个核心 key 全部存在', missing.length === 0, missing.length ? '缺: ' + missing.join(',') : '');
  const extra = keys.filter(k => EXPECTED.indexOf(k) < 0);
  if (extra.length) console.log('  · 新增 key（注册表增长，非拼写错）: ' + extra.join(', '));

  // (b) 每个 entry 的 logic/purpose/value 非空字符串
  let emptyFields = [];
  EXPECTED.forEach(k => {
    const e = global.SECTION_EXPLAIN[k];
    ['logic', 'purpose', 'value'].forEach(f => {
      if (typeof e[f] !== 'string' || e[f].trim() === '') emptyFields.push(k + '.' + f);
    });
  });
  check('(b) 所有 entry 的 logic/purpose/value 均非空字符串',
    emptyFields.length === 0, emptyFields.length ? emptyFields.join(', ') : '');

  // (c) getSectionExplainHTML 三段齐全
  const html = global.getSectionExplainHTML('valuation');
  check('(c) HTML 含「逻辑」', html.indexOf('逻辑') >= 0);
  check('(c) HTML 含「目的」', html.indexOf('目的') >= 0);
  check('(c) HTML 含「参考价值」', html.indexOf('参考价值') >= 0);
  // 额外：未知 key 不抛错、返回兜底
  let cUnk = true;
  try { const h = global.getSectionExplainHTML('__nope__'); if (h.indexOf('se-empty') < 0) cUnk = false; }
  catch (e) { cUnk = false; }
  check('(c) 未知 key 返回兜底片段不抛错', cUnk);

  // (d) 注入渲染：按钮真挂上卡片标题
  const titleEl = makeEl();
  global.appendSectionExplainToTitle(titleEl, 'valuation');
  const d1 = titleEl._inserted.indexOf('section-explain-btn') >= 0 && titleEl._inserted.indexOf('📖') >= 0;
  check('(d) appendSectionExplainToTitle → 标题出现「📖 说明」按钮', d1,
    d1 ? '' : 'inserted=' + titleEl._inserted);

  // 通过 injectSectionExplainInto（找到标题分支）
  const titleEl2 = makeEl();
  const rootEl = makeEl({
    querySelector(sel) { return sel === '.section-explain-btn' ? null : titleEl2; }
  });
  global.injectSectionExplainInto(rootEl, 'valuation');
  const d2 = titleEl2._inserted.indexOf('section-explain-btn') >= 0 && titleEl2._inserted.indexOf('📖') >= 0;
  check('(d) injectSectionExplainInto(容器) → 标题出现按钮', d2,
    d2 ? '' : 'title2.inserted=' + titleEl2._inserted);

  // 通过 rail 注入（全局视图顶部）
  const railRoot = makeEl();
  global.injectSectionExplainRail(railRoot, 'celebrity');
  const railChildren = railRoot.children;
  const d3 = railChildren.length === 1 &&
    railChildren[0].className.indexOf('section-explain-rail') >= 0 &&
    (railChildren[0]._html.indexOf('section-explain-btn') >= 0) &&
    (railChildren[0]._html.indexOf('📖') >= 0);
  check('(d) injectSectionExplainRail → 生成 .section-explain-rail 含按钮', d3);

  // (e) toggleSectionExplain 不抛错 + 浮层生成
  let toggleOk = true, toggleMsg = '';
  const before = global.document.body.children.length;
  try {
    const mockBtn = makeEl();
    global.toggleSectionExplain('valuation', mockBtn);
  } catch (e) { toggleOk = false; toggleMsg = e.message + '\n' + e.stack; }
  check('(e) toggleSectionExplain 不抛错', toggleOk, toggleMsg);
  const after = global.document.body.children;
  const drawer = after[after.length - 1];
  const e2 = toggleOk && after.length === before + 1 &&
    drawer.className.indexOf('section-explain-drawer') >= 0 &&
    drawer._html.indexOf('逻辑') >= 0 && drawer._html.indexOf('目的') >= 0 &&
    drawer._html.indexOf('参考价值') >= 0;
  check('(e) 浮层已挂载且含三段说明', e2,
    e2 ? '' : 'body.children=' + after.length + ' drawerClass=' + (drawer && drawer.className));

  // API 完整性：所有 decorate 入口均为函数
  const API = ['decorateSectionExplainDetailStatic','decorateSectionExplainDetailTab',
    'decorateSectionExplainMacro','decorateSectionExplainCelebrity',
    'decorateSectionExplainUSPolicy','decorateSectionExplainOverview'];
  const apiMiss = API.filter(fn => typeof global[fn] !== 'function');
  check('API 完整性：6 个 decorate 入口均导出为函数',
    apiMiss.length === 0, apiMiss.length ? '缺: ' + apiMiss.join(',') : '');
  check('SECTION_EXPLAIN_BY_ID 为对象且有映射',
    typeof global.SECTION_EXPLAIN_BY_ID === 'object' && global.SECTION_EXPLAIN_BY_ID &&
    Object.keys(global.SECTION_EXPLAIN_BY_ID).length > 0);
}

// ---------------- 汇总 + 路由 ----------------
const total = pass + fail;
const rate = total ? Math.round((pass / total) * 100) : 0;
console.log('\n================ 测试报告 ================');
console.log('总用例: ' + total + ' | 通过: ' + pass + ' | 失败: ' + fail + ' | 通过率: ' + rate + '%');
console.log('冒烟(9文件+HTML+CSS): ' + (smokeOk ? '全部 OK' : '存在异常'));

let routing;
if (fail === 0) routing = 'NoOne（全部通过）';
else if (!loaded || !smokeOk) routing = 'Engineer（寇豆码）— 源码缺失/语法错/挂载或样式缺漏';
else routing = 'Engineer（寇豆码）— 功能断言失败，见下方失败用例';

if (fail > 0) {
  console.log('\n[失败用例]');
  fails.forEach(f => console.log('  - ' + f.name + (f.detail ? '  | ' + f.detail : '')));
}
console.log('\n智能路由判定: ' + routing);
process.exit(fail === 0 ? 0 : 1);
