'use strict';
/*
 * qa_policy_forecast_verify.cjs  (QA 工程师 严过关 / Yan · 独立验证)
 * ----------------------------------------------------------------------------
 * 独立回归：StockInsight「中国国家政策」模块新增子模块
 *   「📅 重大会议政策预告（未来12个月）」
 *
 * 不采信工程师 qa_policy_module.cjs 的自测结论 —— 本脚本自建 vm 沙箱 +
 * DOM 桩（参考 qa_datasource_independent.cjs 写法），独立加载
 *   policy_data.js + js/policy.js
 * 调用 showNationalPolicy()，再从 #mainContent.innerHTML 做以下「必须自己做」的断言：
 *
 *   R1 渲染文本：重大会议政策预告 / 着重关注 / 中央经济工作会议 /
 *                全国两会或两会 / 中央政治局会议
 *   R2 period 徽标：≥8 个（含抽样 2026年7月下旬、2027年3月上旬）
 *   R3 免责说明（预期管理标注）：含「预判」「以官方公告为准」（额外验「预期管理」）
 *   R4 既 5 卡片无回归：政策事件时间轴 / 五年规划对比 / 中央经济工作会议基调 /
 *                        两会落实 / 政策引导方向
 *   R5 结构：#mainContent 内共 6 个 .panel-card（新增第 6 张，前 5 未被破坏）
 *   D1 数据：forecast 为数组且 len>=8，每条 4 维度字段非空
 *   F1 函数：renderPolicyForecast 与既 5 个 render* 均为全局函数（定义未丢失）
 *
 * 运行（托管 node）：
 *   C:\Users\honor\.workbuddy\binaries\node\versions\22.22.2\node.exe D:/WorkBuddy/StockInsight/qa_policy_forecast_verify.cjs
 * ----------------------------------------------------------------------------
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = __dirname;
const NODE = process.execPath;

// ============ 1. 最小 DOM 桩（按 id 缓存 + innerHTML 读写可观测） ============
function makeEl(id) {
  return {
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
    setAttribute() {}, getAttribute() { return null; }, addEventListener() {},
    querySelector() { return makeEl('q'); }, querySelectorAll() { return []; }
  };
}
const store = new Map();
const documentStub = {
  getElementById(id) { if (!store.has(id)) store.set(id, makeEl(id)); return store.get(id); },
  querySelector(sel) { const k = 'sel:' + sel; if (!store.has(k)) store.set(k, makeEl(k)); return store.get(k); },
  querySelectorAll() { return []; },
  createElement() { return makeEl('created'); },
  addEventListener() {}
};

// ============ 2. 沙箱（window === context，复刻浏览器共享全局语义） ============
const sandbox = {
  console,
  document: documentStub,
  window: null,
  setTimeout: function () { return 0; },
  clearTimeout: function () {},
  alert: function () {},
  encodeURIComponent,
  decodeURIComponent
};
const context = vm.createContext(sandbox);
context.window = context;

// ============ 3. 结果收集 ============
const results = [];
function check(name, cond, detail) {
  results.push({ name, pass: !!cond, detail: detail || '' });
  return !!cond;
}

// ============ 4. 语法门禁 ============
function nodeCheck(fp) {
  const abs = path.join(ROOT, fp);
  try {
    require('child_process').execFileSync(NODE, ['--check', abs], { stdio: 'pipe' });
    return { ok: true, err: '' };
  } catch (e) {
    return { ok: false, err: (e.stderr || e.stdout || e.message).toString().trim() };
  }
}
const s1 = nodeCheck('policy_data.js');
const s2 = nodeCheck('js/policy.js');
check('SYNTAX: node --check policy_data.js', s1.ok, s1.ok ? '' : s1.err);
check('SYNTAX: node --check js/policy.js', s2.ok, s2.ok ? '' : s2.err);

// ============ 5. 注入 + 调用 ============
let loadErr = null;
try {
  const parts = [
    fs.readFileSync(path.join(ROOT, 'policy_data.js'), 'utf8'),
    fs.readFileSync(path.join(ROOT, 'js/policy.js'), 'utf8')
  ];
  const big = '// qa-forecast-prefix\n' + parts.join('\n;\n');
  vm.runInContext(big, context, { filename: 'policy-bundle.js' });
  check('LOAD: policy_data.js + js/policy.js 注入沙箱无抛错', true, '');
  vm.runInContext('showNationalPolicy();', context, { filename: 'call-show.js' });
  check('CALL: showNationalPolicy() 调用无抛错', true, '');
} catch (e) {
  loadErr = e;
  check('LOAD: policy_data.js + js/policy.js 注入沙箱无抛错', false,
    (e && (e.stack || e.message)) || String(e));
}

// ============ 6. 独立渲染断言（核心，必须自己做） ============
let routing = 'NoOne';
let mainHTML = '';
if (!loadErr) {
  mainHTML = documentStub.getElementById('mainContent').innerHTML;

  // ---- R1 渲染关键文本 ----
  check('R1: 含「重大会议政策预告」', mainHTML.indexOf('重大会议政策预告') >= 0, '');
  check('R1: 含「着重关注」维度', mainHTML.indexOf('着重关注') >= 0, '');
  check('R1: 含「中央经济工作会议」', mainHTML.indexOf('中央经济工作会议') >= 0, '');
  check('R1: 含「全国两会」或「两会」',
    (mainHTML.indexOf('全国两会') >= 0 || mainHTML.indexOf('两会') >= 0), '');
  check('R1: 含「中央政治局会议」', mainHTML.indexOf('中央政治局会议') >= 0, '');

  // ---- R2 period 徽标计数（≥8）并抽样 ----
  // renderPolicyForecast 把 period 渲染进 <span class="policy-fc-period">文本</span>
  const periodRe = /class="policy-fc-period">([\s\S]*?)<\/span>/g;
  const periods = [];
  let m;
  while ((m = periodRe.exec(mainHTML)) !== null) periods.push(m[1]);
  const periodCount = periods.length;
  check('R2: period 徽标数量 ≥ 8', periodCount >= 8, 'count=' + periodCount);
  check('R2: 抽样含「2026年7月下旬」', periods.indexOf('2026年7月下旬') >= 0,
    'periods=' + JSON.stringify(periods));
  check('R2: 抽样含「2027年3月上旬」', periods.indexOf('2027年3月上旬') >= 0, '');

  // ---- R3 免责说明（预期管理标注） ----
  check('R3: 免责含「预判」', mainHTML.indexOf('预判') >= 0, '');
  check('R3: 免责含「以官方公告为准」', mainHTML.indexOf('以官方公告为准') >= 0, '');
  check('R3: 免责含「预期管理」', mainHTML.indexOf('预期管理') >= 0, '');

  // ---- R4 既 5 卡片无回归 ----
  check('R4: 既卡片「政策事件时间轴」仍在', mainHTML.indexOf('政策事件时间轴') >= 0, '');
  check('R4: 既卡片「五年规划对比」仍在', mainHTML.indexOf('五年规划对比') >= 0, '');
  check('R4: 既卡片「中央经济工作会议基调」仍在', mainHTML.indexOf('中央经济工作会议基调') >= 0, '');
  check('R4: 既卡片「两会落实」仍在', mainHTML.indexOf('两会落实') >= 0, '');
  check('R4: 既卡片「政策引导方向」仍在', mainHTML.indexOf('政策引导方向') >= 0, '');

  // ---- R5 结构：共 6 个 .panel-card ----
  const cardCount = (mainHTML.match(/class="panel-card"/g) || []).length;
  check('R5: #mainContent 含 6 个 .panel-card（前5未被破坏+新增第6）',
    cardCount === 6, 'panelCardCount=' + cardCount);

  // ---- F1 函数定义未丢失（既 5 + 新 1 均为全局函数） ----
  const fnNames = ['renderPolicyTimeline', 'renderFiveYearPlanCompare', 'renderCewc',
    'renderLiangHui', 'renderPolicyDirection', 'renderPolicyForecast'];
  fnNames.forEach(function (fn) {
    const ok = typeof context[fn] === 'function';
    check('F1: 全局函数 ' + fn + ' 存在', ok, 'typeof=' + typeof context[fn]);
  });
} else {
  check('R1~R5/F1: 沙箱加载前置失败，跳过', false, 'loadErr=' + (loadErr && loadErr.message));
}

// ============ 7. 数据完整性断言（独立） ============
if (!loadErr) {
  const npd = context.window.NATIONAL_POLICY_DATA;
  check('D1: window.NATIONAL_POLICY_DATA 存在', !!npd && typeof npd === 'object', '');
  if (npd) {
    const fc = npd.forecast;
    const lenOK = Array.isArray(fc) && fc.length >= 8;
    check('D1: forecast 为数组且 len>=8', lenOK, 'len=' + (fc ? fc.length : 'n/a'));
    if (Array.isArray(fc) && fc.length) {
      const all4 = fc.every(function (x) {
        return Array.isArray(x.topics) && x.topics.length > 0 &&
               !!(x.impact && String(x.impact).trim()) &&
               !!(x.prediction && String(x.prediction).trim()) &&
               Array.isArray(x.watch) && x.watch.length > 0;
      });
      check('D1: forecast 每条 4 维度字段( topics/impact/prediction/watch )均非空', all4, '');
    }
  }
}

// ============ 8. 汇总与智能路由 ============
const total = results.length;
const passed = results.filter(r => r.pass).length;
const failed = results.filter(r => !r.pass);
const passRate = total ? Math.round(passed / total * 100) : 0;

// 区分「源码缺陷」与「测试脚本缺陷」：本脚本断言真实渲染文本与数据契约；
// 若失败，先判定为源码侧（除非明显是断言口径问题），按任务书最多 2 轮反馈。
if (failed.length > 0) routing = 'Engineer(寇豆码)';

const out = [];
out.push('==================================================================');
out.push('  StockInsight · 「重大会议政策预告」子模块 · 独立回归验证 (QA: 严过关)');
out.push('==================================================================');
out.push('运行环境   : node ' + NODE);
out.push('加载范围   : policy_data.js + js/policy.js（vm 沙箱 + DOM 桩，不加载 real_data.js）');
out.push('测试项总数 : ' + total + '  |  通过 ' + passed + '  |  失败 ' + failed.length);
out.push('通过率     : ' + passRate + '%');
out.push('------------------------------------------------------------------');
results.forEach(r => out.push('  [' + (r.pass ? 'PASS' : 'FAIL') + '] ' + r.name + (r.detail ? '  | ' + r.detail : '')));
out.push('------------------------------------------------------------------');
out.push('智能路由判定 : ' + routing);
if (failed.length) out.push('失败项       : ' + failed.map(r => r.name).join(' ; '));
out.push('==================================================================');

const report = out.join('\n');
console.log(report);
try { fs.writeFileSync(path.join(ROOT, 'qa_policy_forecast_verify_report.md'), report, 'utf8'); } catch (e) {}

// 退出码：0=全通过(NoOne)；2=源码缺陷需工程师修复（或测试缺陷需重跑）
process.exit(failed.length === 0 ? 0 : 2);
