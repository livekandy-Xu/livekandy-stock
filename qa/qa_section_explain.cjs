// QA for 全站板块说明 (js/section_explain.js)
// 在 mock 环境中加载该文件，断言：
//   1) SECTION_EXPLAIN 包含 18 个 sectionKey，且每个的 logic/purpose/value 均非空
//   2) getSectionExplainHTML(key) 返回的 HTML 同时包含「逻辑」「目的」「参考价值」
//   3) 注入 helper 能在卡片标题生成「📖 说明」按钮
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const FILE = path.join(__dirname, '..', 'js', 'section_explain.js');
const code = fs.readFileSync(FILE, 'utf8');

// ---- mock DOM ----
function MockEl(tag) {
  this.tagName = tag || 'div';
  this.children = [];
  this._html = '';
  this.attributes = {};
  this.style = {};
  this._hasBtn = false;
}
MockEl.prototype.appendChild = function (c) { this.children.push(c); c.parentNode = this; return c; };
MockEl.prototype.insertBefore = function (c) { this.children.unshift(c); c.parentNode = this; return c; };
MockEl.prototype.insertAdjacentHTML = function (pos, html) {
  this._html += html;
  if (html.indexOf('section-explain-btn') >= 0) this._hasBtn = true;
};
MockEl.prototype.querySelector = function (sel) {
  if (sel.indexOf('section-explain-btn') >= 0) return this._hasBtn ? this : null;
  if (this.titleChild && (sel.indexOf('panel-card-title') >= 0 || sel.indexOf('section-title') >= 0)) return this.titleChild;
  return null;
};
MockEl.prototype.querySelectorAll = function () { return []; };
MockEl.prototype.remove = function () {};
MockEl.prototype.getAttribute = function (k) { return this.attributes[k] || null; };
MockEl.prototype.setAttribute = function (k, v) { this.attributes[k] = v; };
MockEl.prototype.addEventListener = function () {};
MockEl.prototype.getBoundingClientRect = function () { return { left: 0, top: 0, bottom: 10, right: 40 }; };
MockEl.prototype.contains = function () { return false; };

const documentMock = {
  getElementById: function () { return null; },
  createElement: function (t) { return new MockEl(t); },
  addEventListener: function () {},
  body: new MockEl('body')
};
const windowMock = { innerWidth: 1280, innerHeight: 800 };

const ctx = {
  document: documentMock,
  window: windowMock,
  setTimeout: function () {},
  console: console,
  NOTE_MODULES: {} // 仅用于 openSectionExplainDrawer 的 fallback 标题
};
vm.createContext(ctx);
// 顶层 const 不会挂到 vm 上下文对象上，需在脚本内显式导出（函数声明会自动挂上）。
const wrapped = code +
  '\n;this.SECTION_EXPLAIN = SECTION_EXPLAIN;' +
  'this.SECTION_EXPLAIN_BY_ID = SECTION_EXPLAIN_BY_ID;' +
  'this.getSectionExplainHTML = getSectionExplainHTML;' +
  'this.injectSectionExplainInto = injectSectionExplainInto;';
vm.runInContext(wrapped, ctx, { filename: FILE });

// ---- 1) 16 个 sectionKey ----
const EXPECTED = [
  'valuation', 'buysell', 'tech', 'holders', 'fundamental', 'consensus', 'sixgate', 'sotp',
  'sentiment', 'policy', 'us_policy', 'macro', 'macro_growth', 'observe',
  'buffett', 'marketMargin', 'celebrity', 'overview'
];
const reg = ctx.SECTION_EXPLAIN;
let failures = [];

if (!reg) { failures.push('SECTION_EXPLAIN 未定义'); }
EXPECTED.forEach(function (k) {
  if (!reg[k]) { failures.push('缺少 sectionKey: ' + k); return; }
  ['logic', 'purpose', 'value'].forEach(function (f) {
    if (!reg[k][f] || !String(reg[k][f]).trim()) failures.push(k + '.' + f + ' 为空');
  });
});
// 反向：注册表不应含额外/拼写错误的 key（排除 global）
Object.keys(reg).forEach(function (k) {
  if (EXPECTED.indexOf(k) < 0) failures.push('多余/未知 sectionKey: ' + k);
});

// ---- 2) getSectionExplainHTML 三段 ----
EXPECTED.forEach(function (k) {
  const html = ctx.getSectionExplainHTML(k);
  ['逻辑', '目的', '参考价值'].forEach(function (seg) {
    if (html.indexOf(seg) < 0) failures.push('getSectionExplainHTML(' + k + ') 缺少「' + seg + '」');
  });
});

// ---- 3) 注入 helper 生成「📖 说明」按钮 ----
const root = new MockEl('div');
const title = new MockEl('div');
root.titleChild = title;
ctx.injectSectionExplainInto(root, 'valuation');
if (title._html.indexOf('section-explain-btn') < 0) failures.push('injectSectionExplainInto 未注入 .section-explain-btn');
if (title._html.indexOf('📖 说明') < 0) failures.push('injectSectionExplainInto 未生成「📖 说明」按钮');
if (title._html.indexOf('toggleSectionExplain') < 0) failures.push('注入按钮未绑定 toggleSectionExplain');

// ---- 输出 ----
console.log('SECTION_EXPLAIN 覆盖 key 数:', Object.keys(reg).length, '/ 期望', EXPECTED.length);
if (failures.length) {
  console.log('\n❌ QA 失败：');
  failures.forEach(function (f) { console.log('  - ' + f); });
  process.exit(1);
} else {
  console.log('\n✅ QA 通过：18 个板块说明齐全，每段非空，HTML 含逻辑/目的/参考价值，注入按钮正常。');
  process.exit(0);
}
