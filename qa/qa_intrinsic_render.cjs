// QA 渲染级验证：内在估值「方法说明」是否真的被写入页面 HTML。
// 本环境无浏览器，使用轻量 mock（document/localStorage 内存 stub）+ vm 加载 intrinsic.js。
// 运行: node qa/qa_intrinsic_render.cjs
const fs = require('fs');
const vm = require('vm');
const path = require('path');

// ---------- 1. mock 环境 ----------
// 内存版 localStorage
const _store = {};
global.localStorage = {
  getItem: (k) => (k in _store ? _store[k] : null),
  setItem: (k, v) => { _store[k] = String(v); },
  removeItem: (k) => { delete _store[k]; }
};

// document.getElementById 返回「可捕获 innerHTML」的假元素，按 id 记忆，便于断言后读取。
const _els = {};
function makeEl(id) {
  return {
    id,
    _html: '',
    set innerHTML(v) { this._html = v; },
    get innerHTML() { return this._html; },
    classList: { add() {}, remove() {}, contains() { return false; } },
    previousElementSibling: null,
    querySelector() { return null; }
  };
}
global.document = {
  getElementById(id) {
    if (!_els[id]) _els[id] = makeEl(id);
    return _els[id];
  }
};
global.window = global; // 可选 stub
global.allStocks = [];

// 全局依赖打桩（正常由 data.js 提供）
global.getIVJudge = (/* devPct */) => ({ text: '低估', cls: 'judge-negative' });
global.escapeHTML = (s) => (s == null ? '' : String(s));

// ---------- 2. 加载 panels.js + intrinsic.js 到当前全局上下文 ----------
// c088a79「删除无源样本模块 + dataNote 组件」后，js/intrinsic.js 在财报年数不足 5 年时
// 会调用 js/panels.js 新增的 dataNote()（诚实标注组件）。prototype.html 里 panels.js 先于
// intrinsic.js 加载，故此处按同样次序先加载 panels.js，取真实实现而非打桩，
// 避免 ReferenceError: dataNote is not defined，同时保证断言校验的是真实产物。
const panelsCode = fs.readFileSync(path.join(__dirname, '..', 'js', 'panels.js'), 'utf8');
vm.runInThisContext(panelsCode);

const code = fs.readFileSync(path.join(__dirname, '..', 'js', 'intrinsic.js'), 'utf8');
vm.runInThisContext(code);

if (typeof dataNote !== 'function') {
  console.error('[致命] js/panels.js 未暴露 dataNote 函数（intrinsic.js 依赖它渲染「数据不足」标注）');
  process.exit(2);
}

if (typeof updateIntrinsicValue !== 'function' || typeof updateReportValuation !== 'function') {
  console.error('[致命] intrinsic.js 未暴露 updateIntrinsicValue / updateReportValuation 函数');
  process.exit(2);
}

// ---------- 3. 构造 mock 股票（覆盖各方法不触发「不适用」） ----------
const s = {
  name: '测试股', symbol: '600519.SH', currency: '¥',
  current_price: 1000, prev_close: 990, pe_ttm: 30, pb: 8, eps_ttm: 30,
  total_market_cap_yi: 12000, total_shares_yi: 12, dps_ttm: 20, dividend_yield: 2,
  annual_financials: { '2023': { revenue: 1000, profit: 300 }, '2024': { revenue: 1100, profit: 340 } },
  annual_dividends: { '2023': 20, '2024': 20 }, news: [], opinion: null, has_full_data: true
};

// ---------- 4. 渲染断言 ----------
let pass = 0, fail = 0; const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`[PASS] ${name}`); }
  else { fail++; failures.push({ name, detail }); console.error(`[FAIL] ${name} :: ${detail}`); }
}

// 4a. 大师视角主表
updateIntrinsicValue(s);
const masterHTML = _els['intrinsicValueBox'].innerHTML;
check('主表: 渲染了 📖 方法逻辑', masterHTML.includes('📖 方法逻辑'),
  'intrinsicValueBox 未包含「📖 方法逻辑」。实际片段: ' + JSON.stringify(masterHTML.slice(0, 120)));
check('主表: 渲染了 适用情景', masterHTML.includes('适用情景'),
  'intrinsicValueBox 未包含「适用情景」');

const methodNames = ['格雷厄姆', '林奇PEG', 'DDM股息折现', 'DCF折现', '巴菲特OE', 'PB-ROE模型', '市销率PSR', '折现率估值'];
const hitNames = methodNames.filter((n) => masterHTML.includes(n));
check('主表: 至少 6 个方法名已渲染（每条一行说明）', hitNames.length >= 6,
  `命中方法名 ${hitNames.length}/${methodNames.length}（${hitNames.join('、')}）`);

// 4b. 基于当前财报估值卡片
updateReportValuation(s);
const reportHTML = _els['reportValuationBox'].innerHTML;
check('财报卡片: 渲染了 📖 方法逻辑', reportHTML.includes('📖 方法逻辑'),
  'reportValuationBox 未包含「📖 方法逻辑」(.rv-method-note 未追加？)');

// 附加信息：统计主表/卡片中说明行数量
const masterNoteRows = (masterHTML.match(/iv-method-note-row/g) || []).length;
const masterNotes = (masterHTML.match(/iv-method-note/g) || []).length;
const reportNotes = (reportHTML.match(/rv-method-note/g) || []).length;
console.log('\n--- 渲染统计 ---');
console.log('主表 iv-method-note 行数:', masterNoteRows, '| iv-method-note 出现:', masterNotes);
console.log('财报卡片 rv-method-note 出现:', reportNotes);
console.log('主表命中方法名:', hitNames.length, '->', hitNames.join('、'));

const total = pass + fail;
console.log(`\n=== 渲染验证结果: 通过 ${pass} / ${total}，失败 ${fail} ===`);
if (fail > 0) {
  console.error('失败用例:');
  for (const f of failures) console.error(' - ' + f.name + ' :: ' + f.detail);
  process.exit(1);
}
console.log('全部通过。页面已把「方法逻辑 / 适用情景」说明渲染到主表每行与财报卡片。');
