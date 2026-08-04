'use strict';
/*
 * 工程师自测（寇豆码）：融资融券双图坐标轴修复回归
 *   1) renderMarginRatioMainChart — 阈值模式（固定域 Y 轴）+ 5 条阈值线 + 左轴刻度 + 状态徽标
 *   2) renderMarginRatioMainChart — 降级模式（hasCap=false，画 rzye，量级 1e9~1e10）坐标正确性（v5x2 回归护栏）
 *   3) renderMarketMarginCard（宏观卡）— 3/6/10 阈值线 + 区域带 + 命中圆 cy 在域内 + 无数据兜底
 * 环境：Node 22 vm 沙箱 + 最小 DOM mock（无浏览器），沿用 qa_note_badge_margin_tip.cjs 风格
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = 'D:\\WorkBuddy\\StockInsight';
const JS_DIR = path.join(ROOT, 'js');

let pass = 0, fail = 0;
const fails = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  \u2705 ' + name); }
  else { fail++; fails.push(name + (detail ? ' — ' + detail : '')); console.log('  \u274c ' + name + (detail ? ' — ' + detail : '')); }
}

// ---------------- 最小 DOM mock ----------------
function makeEl(tag) {
  const el = {
    tagName: (tag || 'div').toUpperCase(),
    _attrs: {}, _classes: {}, textContent: '', innerHTML: '', style: {}, children: [], parentNode: null, id: '', className: '',
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this._attrs, k) ? this._attrs[k] : null; },
    setAttribute(k, v) { this._attrs[k] = String(v); },
    removeAttribute(k) { delete this._attrs[k]; },
    appendChild(c) { this.children.push(c); c.parentNode = this; return c; },
    insertBefore(c) { this.children.unshift(c); c.parentNode = this; return c; },
    removeChild(c) { this.children = this.children.filter(x => x !== c); return c; },
    remove() { if (this.parentNode) this.parentNode.removeChild(this); },
    insertAdjacentHTML(pos, html) { this.innerHTML += html; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener() {}, focus() {}
  };
  el.classList = {
    add(c) { el._classes[c] = true; }, remove(c) { delete el._classes[c]; },
    contains(c) { return !!el._classes[c]; },
    toggle(c, on) { if (on) el._classes[c] = true; else delete el._classes[c]; return !!el._classes[c]; }
  };
  return el;
}
const documentMock = {
  head: makeEl('head'), body: makeEl('body'),
  createElement: makeEl, getElementById() { return null; },
  querySelector() { return null; }, querySelectorAll() { return []; }, addEventListener() {}
};

// ---------------- vm 沙箱 ----------------
function makeSandbox(extra) {
  const sb = Object.assign({
    console, document: documentMock, Math, Date, JSON, isNaN, Number, String, Array, Object,
    setTimeout, clearTimeout, RegExp, parseFloat, parseInt,
    alert() {}, confirm() { return true; }
  }, extra || {});
  sb.window = sb; sb.globalThis = sb;
  vm.createContext(sb);
  return sb;
}
function loadInto(sb, file, exposeList) {
  const src = fs.readFileSync(file, 'utf8');
  const tail = exposeList
    ? '\n;(function(){[' + exposeList.split(',').map(s => "'" + s.trim() + "'").join(',') +
      '].forEach(function(n){ try { if (typeof eval(n) !== "undefined") globalThis[n] = eval(n); } catch(e){} });})();'
    : '';
  vm.runInContext(src + tail, sb, { filename: file });
}

// ---------------- SVG 解析助手 ----------------
// 按特征串定位某条 <path>，抓其 d 属性
function grabPathD(html, marker) {
  const re = new RegExp('<path d="([^"]*)"[^>]*' + marker);
  const m = re.exec(html);
  return m ? m[1] : '';
}
// 从 d 字符串解析所有 y 值（M/L 后成对 x,y，取 y）
function pathY(d) {
  const cleaned = d.replace(/[ML]/g, ' ').replace(/Z/g, '');
  const nums = cleaned.trim().split(/\s+/).map(parseFloat);
  const out = [];
  for (let i = 1; i < nums.length; i += 2) out.push(nums[i]);
  return out;
}
// 提取主图命中圆 cy / cx（r="9"）
function circleCY(html) {
  const re = /<circle cx="[^"]*" cy="([\d.]+)" r="9"/g;
  let m, out = [];
  while ((m = re.exec(html)) !== null) out.push(parseFloat(m[1]));
  return out;
}
function circleCX(html) {
  const re = /<circle cx="([\d.]+)" cy="[^"]*" r="9"/g;
  let m, out = [];
  while ((m = re.exec(html)) !== null) out.push(parseFloat(m[1]));
  return out;
}
function allInRange(arr, lo, hi) {
  return arr.length > 0 && arr.every(function (v) { return v >= lo && v <= hi; });
}

console.log('=== 工程师自测：融资融券双图坐标轴（阈值 / 降级 / 宏观卡）===');

// ============================================================================
// [0] 语法检查
// ============================================================================
console.log('\n[0] node --check 语法检查');
const { execFileSync } = require('child_process');
['panels_tech.js', 'observe.js'].forEach(function (f) {
  let ok = true, err = '';
  try { execFileSync(process.execPath, ['--check', path.join(JS_DIR, f)], { stdio: 'pipe' }); }
  catch (e) { ok = false; err = String(e.stderr || e.message).slice(0, 200); }
  check('语法 OK: js/' + f, ok, err);
});

// ============================================================================
// [1] 阈值模式（hasCap=true, rz_ratio 可用）
// ============================================================================
console.log('\n[1] 阈值模式 — 固定域 Y 轴 + 5 条阈值线 + 左轴刻度 + 状态徽标');
const sb1 = makeSandbox({ registerDetailTab: function () {} });
let ok1 = true, err1 = '';
try {
  loadInto(sb1, path.join(JS_DIR, 'panels_tech.js'),
    'renderMarginRatioMainChart, marginTipAttr, marginMoney');
} catch (e) { ok1 = false; err1 = (e && (e.stack || e.message)) || String(e); }
check('panels_tech.js 加载成功', ok1, err1);

if (ok1) {
  // 12 个月末点，rz_ratio 2→24，末点 7.0（→ 警戒）
  const thr = [];
  for (let i = 0; i < 12; i++) thr.push({ date: '2025-' + String(i + 1).padStart(2, '0') + '-15', rz_ratio: +(2 + i * 2).toFixed(2) });
  thr[thr.length - 1].rz_ratio = 7.0;
  let html = '', threw = '';
  try { html = sb1.renderMarginRatioMainChart(thr, true); } catch (e) { threw = String(e && (e.stack || e.message)); }
  check('renderMarginRatioMainChart(阈值) 不抛异常', threw === '', threw);

  // 5 条阈值线 + 标签
  const thrLabels = ['5% 安全线', '10% 警戒线', '15% 死亡红线', '20% 随时爆', '25% 监管干预'];
  thrLabels.forEach(function (l) { check('阈值线标签存在：' + l, html.indexOf(l) > 0); });
  const thrLineCount = (html.match(/stroke-dasharray="5 4"/g) || []).length;
  check('阈值虚线数量 = 5（5/10/15/20/25）', thrLineCount === 5, 'got=' + thrLineCount);

  // 左轴刻度 0/5/10/15/20/25
  [0, 5, 10, 15, 20, 25].forEach(function (t) {
    const re = new RegExp('class="mm-axis-label">' + t + '</text>');
    check('左轴刻度存在：' + t, re.test(html));
  });

  // 状态徽标：当前 7.00% · 警戒
  check('状态徽标存在（margin-main-status）', html.indexOf('margin-main-status') > 0);
  check('状态徽标含「当前」+ 百分比', /当前 \d+\.\d+%/.test(html));
  check('状态徽标区间跟随数值 → 警戒（7%∈[5,10)）', html.indexOf('>警戒</span>') > 0,
    'sample: ' + (html.match(/margin-main-status">[\s\S]*?<\/div>/) || [''])[0].slice(0, 80));

  // 命中圆：数量 + cy 全在 [pT, H-pB]=[14,146]
  const cx = circleCX(html), cy = circleCY(html);
  check('命中圆数量 = series.length (12)', cy.length === thr.length, 'got=' + cy.length);
  check('命中圆 cy 全部落在 [14,146]（画布可视区）', allInRange(cy, 14, 146), 'cy=' + JSON.stringify(cy.slice(0, 3)) + '...');
  check('命中圆 cx 首点 = pL(34)，末点 = W-pR(550)',
    cx.length === thr.length && Math.abs(cx[0] - 34) < 0.01 && Math.abs(cx[cx.length - 1] - 550) < 0.01,
    'cx0=' + cx[0] + ' cxN=' + cx[cx.length - 1]);

  // 折线 + 面积 y 全在域内（含 baseY 修正）
  const lineD = grabPathD(html, 'stroke="var\\(--up');
  const areaD = grabPathD(html, 'fill="rgba\\(192,57,43');
  const lineY = pathY(lineD), areaY = pathY(areaD);
  check('折线 y 全部落在 [14,146]', allInRange(lineY, 14, 146), 'n=' + lineY.length);
  check('面积基线 y 全部落在 [14,146]（baseY=yOf(vMin)，非画布外）', allInRange(areaY, 14, 146), 'n=' + areaY.length);
}

// ============================================================================
// [2] 降级模式（hasCap=false，画 rzye，量级 1e9~1e10）
// ============================================================================
console.log('\n[2] 降级模式 — rzye 量级坐标修复（v5x2 回归护栏）');
if (ok1) {
  // 真实量级采样：8.2e9 ~ 1.324e10
  const deg = [
    { date: '2025-01-31', rzye: 8.2e9 },
    { date: '2025-02-28', rzye: 9.5e9 },
    { date: '2025-03-31', rzye: 1.1e10 },
    { date: '2025-04-30', rzye: 1.324e10 }
  ];
  let html = '', threw = '';
  try { html = sb1.renderMarginRatioMainChart(deg, false); } catch (e) { threw = String(e && (e.stack || e.message)); }
  check('renderMarginRatioMainChart(降级) 不抛异常', threw === '', threw);
  check('降级模式不画阈值状态徽标', html.indexOf('margin-main-status') < 0);
  check('降级模式标注「比例暂不可用」', html.indexOf('比例暂不可用') > 0);

  const cx = circleCX(html), cy = circleCY(html);
  check('降级命中圆数量 = 4', cy.length === deg.length, 'got=' + cy.length);
  // 关键回归护栏：所有点（折线 + 命中圆 + 面积）必须落在 [14,146]
  check('降级：所有命中圆 cy 落在 [14,146]（修复前飞出画布上方为负值）', allInRange(cy, 14, 146), 'cy=' + JSON.stringify(cy));
  const lineD = grabPathD(html, 'stroke="var\\(--up');
  const areaD = grabPathD(html, 'fill="rgba\\(192,57,43');
  const lineY = pathY(lineD), areaY = pathY(areaD);
  check('降级：折线所有 y 落在 [14,146]', allInRange(lineY, 14, 146), 'lineY=' + JSON.stringify(lineY));
  check('降级：面积基线 y 落在 [14,146]', allInRange(areaY, 14, 146), 'areaY=' + JSON.stringify(areaY));

  // 精确映射校验（H=168,pT=14,pB=22 → 可视区 [14,146]）
  const expect = [146.0, 112.0, 72.7, 14.0];
  let mapOk = cx.length === deg.length && cy.length === deg.length;
  for (let i = 0; i < deg.length; i++) {
    if (Math.abs(cy[i] - expect[i]) > 1.0) { mapOk = false; }
  }
  check('降级：各点 cy 精确映射（8.2e9→146, 9.5e9→112, 1.1e10→72.7, 1.324e10→14）', mapOk,
    'cy=' + JSON.stringify(cy) + ' expect=' + JSON.stringify(expect));
  check('降级：首点 cx = pL(10)（非阈值模式）', Math.abs(cx[0] - 10) < 0.01, 'cx0=' + cx[0]);
}

// ============================================================================
// [3] 宏观卡 renderMarketMarginCard（市场级两融占比）
// ============================================================================
console.log('\n[3] 宏观卡 renderMarketMarginCard — 3/6/10 阈值线 + 区域带 + 命中圆 + 兜底');
const sb2 = makeSandbox({
  escapeHTML: function (s) {
    if (s == null) return '';
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
});
let ok3 = true, err3 = '';
try {
  loadInto(sb2, path.join(JS_DIR, 'market_margin_data.js'), 'MARKET_MARGIN_DATA');
  loadInto(sb2, path.join(JS_DIR, 'observe.js'), 'renderMarketMarginCard');
} catch (e) { ok3 = false; err3 = (e && (e.stack || e.message)) || String(e); }
check('market_margin_data.js + observe.js 加载成功', ok3, err3);

if (ok3) {
  const mmData = sb2.MARKET_MARGIN_DATA;
  check('MARKET_MARGIN_DATA 已注入沙箱全局', !!mmData && !!mmData.series && mmData.series.length > 0,
    'pts=' + (mmData && mmData.series ? mmData.series.length : 0));
  const n = mmData.series.filter(function (p) { return p && p.ratio != null; }).length;

  let html = '', threw = '';
  try { html = sb2.renderMarketMarginCard(); } catch (e) { threw = String(e && (e.stack || e.message)); }
  check('renderMarketMarginCard() 不抛异常', threw === '', threw);

  // 3 条阈值线 + 标签
  const mmLabels = ['3% 安全线', '6% 警戒线', '10% 死亡红线'];
  mmLabels.forEach(function (l) { check('宏观阈值线标签存在：' + l, html.indexOf(l) > 0); });
  const thrLineCount = (html.match(/stroke-dasharray="5 4"/g) || []).length;
  check('宏观阈值虚线数量 = 3（3/6/10）', thrLineCount === 3, 'got=' + thrLineCount);

  // 4 段区域带（rect）
  const bandCount = (html.match(/<rect /g) || []).length;
  check('区域带 rect 数量 = 4（0-3/3-6/6-10/10-yMax）', bandCount === 4, 'got=' + bandCount);

  // 命中圆：数量 + cy 全在 [pT, H-pB]=[16,164]
  const cy = circleCY(html);
  check('宏观命中圆数量 = series.length (' + n + ')', cy.length === n, 'got=' + cy.length);
  check('宏观命中圆 cy 全部落在 [16,164]（固定域 yMax=max(11,dataMax*1.15)）', allInRange(cy, 16, 164),
    'cy[0]=' + cy[0] + ' cyN=' + cy[cy.length - 1]);

  const lineD = grabPathD(html, 'stroke="var\\(--up');
  const lineY = pathY(lineD);
  check('宏观折线 y 全部落在 [16,164]', allInRange(lineY, 16, 164), 'n=' + lineY.length);

  // 无数据兜底：因 vm 全局词法作用域不可由外部注入，故把 observe.js 与「伪 MARKET_MARGIN_DATA」
  // 声明拼成同一段脚本加载——renderMarketMarginCard 的闭包即可读到该声明，分别命中两条兜底分支。
  function escStub(s) {
    if (s == null) return '';
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function loadObserve(sb, prefix) {
    const src = fs.readFileSync(path.join(JS_DIR, 'observe.js'), 'utf8');
    const full = (prefix || '') + src +
      '\n;(function(){ if (typeof renderMarketMarginCard !== "undefined") globalThis.__rmc = renderMarketMarginCard; })();';
    vm.runInContext(full, sb, { filename: 'observe.js' });
  }
  // 分支1：MARKET_MARGIN_DATA 声明但未赋值（undefined）→ 第一条兜底
  const sb3u = makeSandbox({ escapeHTML: escStub });
  let ok3u = true, err3u = '';
  try { loadObserve(sb3u, 'var MARKET_MARGIN_DATA;\n'); } catch (e) { ok3u = false; err3u = (e && (e.stack || e.message)) || String(e); }
  check('observe.js（undefined 入参）加载成功', ok3u, err3u);
  if (ok3u) {
    let ph = '';
    try { ph = sb3u.__rmc(); } catch (e) { ph = 'THREW:' + e.message; }
    check('无数据时返回 placeholder-empty 兜底', ph.indexOf('placeholder-empty') > 0 && ph.indexOf('暂无 A股两融数据') > 0, ph.slice(0, 60));
  }
  // 分支2：空对象（有变量、无 series）→ series 缺失，命中第一条兜底（暂无 A股两融数据）
  const sb3e = makeSandbox({ escapeHTML: escStub });
  let ok3e = true, err3e = '';
  try { loadObserve(sb3e, 'var MARKET_MARGIN_DATA = {};\n'); } catch (e) { ok3e = false; err3e = (e && (e.stack || e.message)) || String(e); }
  check('observe.js（空对象入参）加载成功', ok3e, err3e);
  if (ok3e) {
    let ph2 = '';
    try { ph2 = sb3e.__rmc(); } catch (e) { ph2 = 'THREW:' + e.message; }
    check('空对象（无 series）兜底 → 暂无 A股两融数据', ph2.indexOf('placeholder-empty') > 0 && ph2.indexOf('暂无 A股两融数据') > 0, ph2.slice(0, 60));
  }
  // 分支3：有 series 但每个点都缺 ratio → pts 过滤后为空，命中第二条兜底（暂无可用两融占比数据）
  const sb3n = makeSandbox({ escapeHTML: escStub });
  let ok3n = true, err3n = '';
  try {
    loadObserve(sb3n, 'var MARKET_MARGIN_DATA = { series: [ {date:"2026-01-31", total:100, rzye:90, rqye:5, ratio:null} ] };\n');
  } catch (e) { ok3n = false; err3n = (e && (e.stack || e.message)) || String(e); }
  check('observe.js（无 ratio 入参）加载成功', ok3n, err3n);
  if (ok3n) {
    let ph3 = '';
    try { ph3 = sb3n.__rmc(); } catch (e) { ph3 = 'THREW:' + e.message; }
    check('有 series 但无 ratio 兜底 → 暂无可用两融占比数据', ph3.indexOf('placeholder-empty') > 0 && ph3.indexOf('暂无可用两融占比数据') > 0, ph3.slice(0, 60));
  }
}

// ============================================================================
// 结果
// ============================================================================
console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败');
if (fail > 0) {
  console.log('\n失败项:');
  fails.forEach(function (f) { console.log('  - ' + f); });
  process.exit(1);
}
