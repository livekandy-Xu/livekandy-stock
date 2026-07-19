'use strict';
/*
 * qa_us_policy_verify.cjs
 * ----------------------------------------------------------------------------
 * StockInsight「首页·🇺🇸 美国政策」模块 · QA 独立渲染断言（严过关 / Yan）
 *
 * 不采信工程师自测 qa_us_policy.cjs 的结论 —— 本文件「独立」重写断言逻辑，
 * 复用 vm 沙箱 + DOM 桩（参考 qa_datasource_independent.cjs 写法），
 * 调用 showUSPolicy() 后从 #mainContent.innerHTML 做关键字段断言。
 *
 * 加载顺序复刻浏览器经典 <script> 共享全局语义：
 *   policy_data.js + js/policy.js（提供 escapeHTML / signalClass / thermoBar 复用工具）
 *   + us_policy_data.js + js/us_policy.js（本次增量）
 * 说明：us_policy.js 的 showUSPolicy 依赖 policy.js 的 escapeHTML/signalClass/thermoBar，
 *       浏览器中 policy.js 先于 us_policy.js 加载，故一并注入沙箱；
 *       若只注入两个增量文件会因 escapeHTML 未定义而抛错（属测试桩缺失，非源码 Bug）。
 *
 * 运行（必须用托管 node）：
 *   C:\Users\honor\.workbuddy\binaries\node\versions\22.22.2\node.exe D:/WorkBuddy/StockInsight/qa_us_policy_verify.cjs
 * ----------------------------------------------------------------------------
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname);
const NODE = process.execPath;

// ===================== 1. 最小 DOM 桩（按 id 缓存 + innerHTML 读写） =====================
function makeEl(id) {
  const el = {
    id: id || '',
    _innerHTML: '',
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); },
      remove(c) { this._s.delete(c); },
      contains(c) { return this._s.has(c); },
      toggle(c, force) {
        if (force === undefined) { this._s.has(c) ? this._s.delete(c) : this._s.add(c); }
        else { force ? this._s.add(c) : this._s.delete(c); }
        return this._s.has(c);
      }
    },
    style: {}, dataset: {}, scrollTop: 0, value: '', textContent: '',
    get innerHTML() { return this._innerHTML; },
    set innerHTML(v) { this._innerHTML = String(v); },
    appendChild() {}, removeChild() {}, remove() {},
    setAttribute() {}, getAttribute() { return null; },
    addEventListener() {}, querySelector() { return makeEl('q'); }, querySelectorAll() { return []; }
  };
  return el;
}
const store = new Map();
const documentStub = {
  getElementById(id) { if (!store.has(id)) store.set(id, makeEl(id)); return store.get(id); },
  querySelector(sel) { const k = 'sel:' + sel; if (!store.has(k)) store.set(k, makeEl(k)); return store.get(k); },
  querySelectorAll() { return []; },
  createElement() { return makeEl('created'); },
  addEventListener() {}
};

// ===================== 2. 沙箱（window === context，复刻浏览器共享全局） =====================
const sandbox = {
  console: console,
  document: documentStub,
  window: null,           // 稍后指向 context 自身
  setTimeout: function () { return 0; },
  clearTimeout: function () {},
  alert: function () {},
  encodeURIComponent: encodeURIComponent,
  decodeURIComponent: decodeURIComponent
};
const context = vm.createContext(sandbox);
context.window = context; // window.US_POLICY_DATA === 全局 US_POLICY_DATA

// ===================== 3. 结果收集 =====================
const results = []; // { name, pass, detail }
function check(name, cond, detail) {
  results.push({ name, pass: !!cond, detail: detail || '' });
  return !!cond;
}

// ===================== 4. 语法门禁（node --check） =====================
function nodeCheck(fp) {
  const abs = path.join(ROOT, fp); // 必须用绝对路径，避免依赖 shell CWD
  try { execFileSync(NODE, ['--check', abs], { stdio: 'pipe' }); return { ok: true, err: '' }; }
  catch (e) { return { ok: false, err: (e.stderr || e.stdout || e.message).toString().trim() }; }
}
const c1 = nodeCheck('us_policy_data.js');
const c2 = nodeCheck('js/us_policy.js');
check('SYNTAX: node --check us_policy_data.js', c1.ok, c1.ok ? '' : c1.err);
check('SYNTAX: node --check js/us_policy.js', c2.ok, c2.ok ? '' : c2.err);

// ===================== 5. 沙箱注入 + 调用 showUSPolicy() =====================
let loadErr = null;
try {
  const parts = [
    fs.readFileSync(path.join(ROOT, 'policy_data.js'), 'utf8'),
    fs.readFileSync(path.join(ROOT, 'js/policy.js'), 'utf8'),
    fs.readFileSync(path.join(ROOT, 'us_policy_data.js'), 'utf8'),
    fs.readFileSync(path.join(ROOT, 'js/us_policy.js'), 'utf8')
  ];
  const big = '// qa-us-verify-prefix\n' + parts.join('\n;\n');
  vm.runInContext(big, context, { filename: 'us-policy-verify-bundle.js' });
  vm.runInContext('showUSPolicy();', context, { filename: 'call-showUSPolicy.js' });
  check('LOAD/CALL: 四文件注入 + showUSPolicy() 调用无抛错', true, '');
} catch (e) {
  loadErr = e;
  check('LOAD/CALL: 四文件注入 + showUSPolicy() 调用无抛错',
    false, loadErr ? (loadErr.stack || loadErr.message) : String(e));
}

// ===================== 6. 独立渲染断言（来自 #mainContent.innerHTML） =====================
let routing = 'NoOne';
let mainHTML = '';
if (!loadErr) {
  mainHTML = documentStub.getElementById('mainContent').innerHTML;

  // A. 模块标题 + 代表性说明字样
  check('RENDER-A: 含「美国政策」', mainHTML.indexOf('美国政策') >= 0, '');
  check('RENDER-A: 含「代表性」说明字样', mainHTML.indexOf('代表性') >= 0, '');

  // B. 四类 type 标签（大选 / 中期选举 / 国情咨文 / FOMC）
  check('RENDER-B: 含「大选」type 标签', mainHTML.indexOf('大选') >= 0, '');
  check('RENDER-B: 含「中期选举」type 标签', mainHTML.indexOf('中期选举') >= 0, '');
  check('RENDER-B: 含「国情咨文」type 标签', mainHTML.indexOf('国情咨文') >= 0, '');
  check('RENDER-B: 含「FOMC」type 标签', mainHTML.indexOf('FOMC') >= 0, '');

  // C. 美联储 / 联邦基金利率 / 美元指数 或 DXY
  check('RENDER-C: 含「美联储」', mainHTML.indexOf('美联储') >= 0, '');
  check('RENDER-C: 含「联邦基金利率」', mainHTML.indexOf('联邦基金利率') >= 0, '');
  check('RENDER-C: 含「美元指数」或「DXY」',
    (mainHTML.indexOf('美元指数') >= 0 || mainHTML.indexOf('DXY') >= 0), '');

  // D. 政策引导方向 / forecast 内 中期选举 / 国情咨文
  check('RENDER-D: 含「政策引导方向」', mainHTML.indexOf('政策引导方向') >= 0, '');
  check('RENDER-D: forecast 含「中期选举」', mainHTML.indexOf('中期选举') >= 0, '');
  check('RENDER-D: forecast 含「国情咨文」', mainHTML.indexOf('国情咨文') >= 0, '');

  // E. 传导说明（中美利差 / 北向资金 / 估值 任一）
  check('RENDER-E: 含传导说明(中美利差/北向资金/估值 任一)',
    (mainHTML.indexOf('中美利差') >= 0 || mainHTML.indexOf('北向资金') >= 0 || mainHTML.indexOf('估值') >= 0), '');

  // F. 7 张卡齐全且顺序正确（结构性验证）
  // 注意：精确匹配 class="panel-card"（避免把 panel-card-title 也误算进去）
  const cardCount = mainHTML.split('class="panel-card"').length - 1;
  check('STRUCT: 恰好 7 张 .panel-card', cardCount === 7, 'count=' + cardCount);
  const order = [
    '美国政策事件时间轴',
    '政党政策对比',
    '美联储政策定调',
    '国会立法落实',
    '政策引导方向',
    '重大会议政策预告',
    '美国货币政策变化'
  ];
  let orderOK = true;
  let lastIdx = -1;
  order.forEach(function (t) {
    const i = mainHTML.indexOf(t);
    if (i < 0 || i <= lastIdx) orderOK = false;
    if (i >= 0) lastIdx = i;
  });
  check('STRUCT: 7 张卡顺序正确(时间轴→政党对比→美联储→国会→引导方向→预告→货币政策)',
    orderOK, 'lastIdx=' + lastIdx);

  // G. 入口副作用：homeView 应被切到 'uspolicy'
  check('SIDE-EFFECT: 入口副作用 homeView===\'uspolicy\'',
    context.homeView === 'uspolicy', 'homeView=' + JSON.stringify(context.homeView));
}

// ===================== 7. 数据完整性断言（独立核对数据契约） =====================
if (!loadErr) {
  const upd = context.window.US_POLICY_DATA;
  check('DATA: window.US_POLICY_DATA 存在', !!upd && typeof upd === 'object',
    'type=' + (upd ? typeof upd : 'undefined'));
  if (upd) {
    check('DATA: timeline 为非空数组 且 长度≥5',
      Array.isArray(upd.timeline) && upd.timeline.length >= 5,
      'len=' + (upd.timeline ? upd.timeline.length : 'n/a'));
    const pc = upd.partyCompare;
    const pcObjOK = !!pc && typeof pc === 'object' && !Array.isArray(pc);
    const pcDimsOK = pc && Array.isArray(pc.dimensions) && pc.dimensions.length >= 6;
    check('DATA: partyCompare 为非空对象 且 dimensions 维度≥6',
      pcObjOK && pcDimsOK,
      'isObject=' + pcObjOK + ' dimsLen=' + (pc && pc.dimensions ? pc.dimensions.length : 'n/a'));
    check('DATA: fomc 为非空数组 且 长度≥2',
      Array.isArray(upd.fomc) && upd.fomc.length >= 2,
      'len=' + (upd.fomc ? upd.fomc.length : 'n/a'));
    check('DATA: congress 为非空数组 且 长度≥3',
      Array.isArray(upd.congress) && upd.congress.length >= 3,
      'len=' + (upd.congress ? upd.congress.length : 'n/a'));
    check('DATA: directionThemes 为非空数组 且 长度≥4',
      Array.isArray(upd.directionThemes) && upd.directionThemes.length >= 4,
      'len=' + (upd.directionThemes ? upd.directionThemes.length : 'n/a'));
    check('DATA: forecast 为非空数组 且 长度≥6',
      Array.isArray(upd.forecast) && upd.forecast.length >= 6,
      'len=' + (upd.forecast ? upd.forecast.length : 'n/a'));
    const mp = upd.monetaryPolicy;
    const mpObjOK = !!mp && typeof mp === 'object' && !Array.isArray(mp);
    check('DATA: monetaryPolicy 为对象 且 series 长度≥6',
      mpObjOK && Array.isArray(mp.series) && mp.series.length >= 6,
      'isObject=' + mpObjOK + ' seriesLen=' + (mp && mp.series ? mp.series.length : 'n/a'));
  }
}

// ===================== 8. 汇总与智能路由 =====================
const total = results.length;
const passed = results.filter(r => r.pass).length;
const failed = results.filter(r => !r.pass);
const passRate = total ? Math.round(passed / total * 100) : 0;

if (failed.length > 0) {
  // 本 harness 仅断言真实渲染文本与数据契约；若失败，按任务书原则先判定为源码侧（除非明显是断言口径问题）。
  routing = 'Engineer(寇豆码)';
}

const out = [];
out.push('==================================================================');
out.push('  StockInsight · 「🇺🇸 美国政策」独立渲染断言 (QA: 严过关 / Yan)');
out.push('==================================================================');
out.push('运行环境   : node ' + NODE);
out.push('加载范围   : policy_data.js + js/policy.js + us_policy_data.js + js/us_policy.js');
out.push('测试项总数 : ' + total + '  |  通过 ' + passed + '  |  失败 ' + failed.length);
out.push('通过率     : ' + passRate + '%');
out.push('------------------------------------------------------------------');
results.forEach(r => {
  out.push('  [' + (r.pass ? 'PASS' : 'FAIL') + '] ' + r.name + (r.detail ? '  | ' + r.detail : ''));
});
out.push('------------------------------------------------------------------');
out.push('智能路由判定 : ' + routing);
if (failed.length) {
  out.push('失败项       : ' + failed.map(r => r.name).join(' ; '));
}
out.push('------------------------------------------------------------------');
out.push('注：本脚本为独立验证，加载顺序复刻浏览器；依赖 policy.js 工具函数已一并注入。');
out.push('==================================================================');

const report = out.join('\n');
console.log(report);
try { fs.writeFileSync(path.join(ROOT, 'qa_us_policy_verify_report.md'), report, 'utf8'); } catch (e) {}

// 退出码：0=全通过(NoOne)；2=源码缺陷需工程师修复
process.exit(failed.length === 0 ? 0 : 2);
