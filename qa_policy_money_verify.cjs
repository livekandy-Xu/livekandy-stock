/*
 * qa_policy_money_verify.cjs
 * ----------------------------------------------------------------------------
 * StockInsight「首页·中国国家政策」模块 · 第 4 张「货币政策（利率/汇率变化）」卡
 * —— 独立回归验证（QA 工程师 严过关 / Yan）
 *
 * 立场：不采信工程师寇豆码的自测结论（IS_PASS=YES / 50/50），完全自建 vm 沙箱
 *       + DOM 桩，复刻浏览器经典 <script> 共享全局语义，独立判定。
 *
 * 验证范围（聚焦本次增量，不重跑整模块）：
 *   M1 语法门禁            node --check 两个增量文件
 *   M2 沙箱加载+调用       policy_data.js + js/policy.js 注入无抛错；showNationalPolicy() 调用无抛错
 *   M3 全局符号存在        renderMonetaryPolicy / showNationalPolicy / getNationalPolicyData 均为函数
 *   M4 卡位顺序（关键）    7 张卡的 panel-card-title 顺序正确，renderMonetaryPolicy 确为第 4 张
 *                          （在「中央经济工作会议基调」之后、「两会落实」之前）
 *   M5 入口返回数据       getNationalPolicyData() 返回对象含 monetaryPolicy 字段
 *   M6 渲染断言            #mainContent.innerHTML 含：货币政策 / LPR / 存款准备金或存准率 /
 *                          汇率或USD/CNY / 适度宽松
 *   M7 series 日期        #mainContent.innerHTML 含 ≥6 个 series 的日期（逐一核对数据层 date）
 *   M8 指标概览+watch      含「指标概览」与 watch 芯片文本（如「每月20日 LPR 报价是否调降」）
 *   M9 数据完整性          series 长度≥6 且每条含 date/lpr1y/lpr5y/mlf/rrr/usdcny/event 非空；
 *                          indicators 非空；watch 非空
 *   M10 源级接线           js/policy.js 中 showNationalPolicy 在「中央经济工作会议基调」块与
 *                          「两会落实」块之间确有 renderMonetaryPolicy(data.monetaryPolicy) 调用
 *   M11 既有不回归         原 6 个 render 函数仍在 showNationalPolicy 调用链中（共 7 张卡）
 *
 * 运行（必须用托管 node）：
 *   C:\Users\honor\.workbuddy\binaries\node\versions\22.22.2\node.exe D:/WorkBuddy/StockInsight/qa_policy_money_verify.cjs
 *
 * 智能路由：全部通过→NoOne；源码 Bug→Engineer(寇豆码)；测试/断言口径问题→自修。
 * ----------------------------------------------------------------------------
 */
'use strict';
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
    style: {},
    dataset: {},
    scrollTop: 0,
    value: '',
    textContent: '',
    get innerHTML() { return this._innerHTML; },
    set innerHTML(v) { this._innerHTML = String(v); },
    appendChild() {},
    removeChild() {},
    remove() {},
    setAttribute() {},
    getAttribute() { return null; },
    addEventListener() {},
    querySelector() { return makeEl('q'); },
    querySelectorAll() { return []; }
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
  window: null,            // 稍后指向 context 自身
  setTimeout: function () { return 0; },
  clearTimeout: function () {},
  alert: function () {},
  encodeURIComponent: encodeURIComponent,
  decodeURIComponent: decodeURIComponent
};
const context = vm.createContext(sandbox);
context.window = context; // window.NATIONAL_POLICY_DATA === 全局 NATIONAL_POLICY_DATA

// ===================== 3. 结果收集 =====================
const results = []; // { name, pass, detail }
function check(name, cond, detail) {
  const pass = !!cond;
  results.push({ name, pass, detail: detail || '' });
  return pass;
}

// ===================== 4. 语法门禁（node --check） =====================
function nodeCheck(fp) {
  const abs = path.join(ROOT, fp);
  try { execFileSync(NODE, ['--check', abs], { stdio: 'pipe' }); return { ok: true, err: '' }; }
  catch (e) { return { ok: false, err: (e.stderr || e.stdout || e.message).toString().trim() }; }
}
const c1 = nodeCheck('policy_data.js');
const c2 = nodeCheck('js/policy.js');
check('M1: node --check policy_data.js', c1.ok, c1.ok ? '' : c1.err);
check('M1: node --check js/policy.js', c2.ok, c2.ok ? '' : c2.err);

// ===================== 5. 沙箱注入 + 调用 showNationalPolicy() =====================
let loadErr = null;
let mainHTML = '';
try {
  const parts = [
    fs.readFileSync(path.join(ROOT, 'policy_data.js'), 'utf8'),
    fs.readFileSync(path.join(ROOT, 'js/policy.js'), 'utf8')
  ];
  const big = '// harness-money-prefix\n' + parts.join('\n;\n');
  vm.runInContext(big, context, { filename: 'policy-money-bundle.js' });
  check('M2: policy_data.js + js/policy.js 注入沙箱无抛错', true, '');

  vm.runInContext('showNationalPolicy();', context, { filename: 'call-showNationalPolicy.js' });
  check('M2: showNationalPolicy() 调用无抛错', true, '');
  mainHTML = documentStub.getElementById('mainContent').innerHTML;
} catch (e) {
  loadErr = e;
  check('M2: policy_data.js + js/policy.js 注入沙箱无抛错', false, loadErr ? (loadErr.stack || loadErr.message) : String(e));
}

// ===================== 6. 全局符号存在（M3） =====================
if (!loadErr) {
  check('M3: renderMonetaryPolicy 为全局函数', typeof context.renderMonetaryPolicy === 'function', 'typeof=' + typeof context.renderMonetaryPolicy);
  check('M3: showNationalPolicy 为全局函数', typeof context.showNationalPolicy === 'function', 'typeof=' + typeof context.showNationalPolicy);
  check('M3: getNationalPolicyData 为全局函数', typeof context.getNationalPolicyData === 'function', 'typeof=' + typeof context.getNationalPolicyData);
}

// ===================== 7. 卡位顺序（M4 / M10）+ 既有不回归（M11） =====================
if (!loadErr) {
  const npSrc = fs.readFileSync(path.join(ROOT, 'js/policy.js'), 'utf8');

  // 7.1 渲染后 7 张 panel-card-title 的出现顺序
  const titleMarkers = [
    '政策事件时间轴',
    '五年规划对比',
    '中央经济工作会议基调',
    '💰 货币政策 · 利率与汇率变化',
    '两会落实',
    '政策引导方向 · 投资主题映射',
    '📅 重大会议政策预告'
  ];
  const idxs = titleMarkers.map(function (t) { return mainHTML.indexOf(t); });
  const allFound = idxs.every(function (i) { return i >= 0; });
  const strictlyOrdered = idxs.every(function (v, i) { return i === 0 ? v >= 0 : v >= idxs[i - 1]; });
  check('M4: 7 张卡标题全部渲染且严格按序(时间轴→…→货币政策(4th)→…→预告)',
    allFound && strictlyOrdered,
    'idxs=' + JSON.stringify(idxs.map(function (i) { return i < 0 ? 'MISS' : i; })));

  // 7.2 明确断言：货币政策卡(索引3)在 中央经济工作会议基调(索引2) 之后、两会落实(索引4) 之前
  const iCewc = idxs[2];
  const iMoney = idxs[3];
  const iLiang = idxs[4];
  check('M4: 货币政策卡确为第 4 张（中央经济工作会议基调 < 货币政策 < 两会落实）',
    iCewc >= 0 && iMoney >= 0 && iLiang >= 0 && iCewc < iMoney && iMoney < iLiang,
    'cewc@' + iCewc + ' money@' + iMoney + ' lianghui@' + iLiang);

  // 7.3 源级接线：showNationalPolicy 在「中央经济工作会议基调」块与「两会落实」块之间
  //     确有 renderMonetaryPolicy(data.monetaryPolicy) 调用
  // 注意：源码中标题串为 '<div class="panel-card-title">中央经济工作会议基调</div>'，
  // 故用 panel-card-title"> 前缀定位块边界（而非带单引号包裹的整串）。
  const cewcBlock = npSrc.indexOf('panel-card-title">中央经济工作会议基调');
  const moneyCall = npSrc.indexOf('renderMonetaryPolicy(data.monetaryPolicy)');
  const lianghuiBlock = npSrc.indexOf('panel-card-title">两会落实');
  const fnDef = npSrc.indexOf('function renderMonetaryPolicy(');
  check('M10: 源码 function renderMonetaryPolicy 定义存在', fnDef >= 0, 'at=' + fnDef);
  check('M10: 源码 showNationalPolicy 接线 renderMonetaryPolicy(data.monetaryPolicy)',
    cewcBlock >= 0 && moneyCall >= 0 && lianghuiBlock >= 0 &&
    cewcBlock < moneyCall && moneyCall < lianghuiBlock,
    'cewcBlock@' + cewcBlock + ' moneyCall@' + moneyCall + ' lianghuiBlock@' + lianghuiBlock);

  // 7.4 既有 6 个 render 函数仍在调用链（共 7 张卡）
  const expectedCalls = [
    'renderPolicyTimeline(data.timeline)',
    'renderFiveYearPlanCompare(data.fiveYearPlans)',
    'renderCewc(data.cewc)',
    'renderMonetaryPolicy(data.monetaryPolicy)',
    'renderLiangHui(data.lianghui)',
    'renderPolicyDirection(data.directionThemes)',
    'renderPolicyForecast(data.forecast)'
  ];
  const missingCalls = expectedCalls.filter(function (c) { return npSrc.indexOf(c) < 0; });
  // 额外确认 6 个既有函数定义存在（未被改名/删除）
  const defChecks = [
    'function renderPolicyTimeline(',
    'function renderFiveYearPlanCompare(',
    'function renderCewc(',
    'function renderLiangHui(',
    'function renderPolicyDirection(',
    'function renderPolicyForecast('
  ];
  const missingDefs = defChecks.filter(function (d) { return npSrc.indexOf(d) < 0; });
  check('M11: showNationalPolicy 调用全部 7 个 render（含既有的6个未被破坏）',
    missingCalls.length === 0, 'missing=' + JSON.stringify(missingCalls));
  check('M11: 原 6 个 render 函数定义仍在 js/policy.js（未被删/改名）',
    missingDefs.length === 0, 'missingDefs=' + JSON.stringify(missingDefs));
}

// ===================== 8. 入口返回数据（M5）+ 数据完整性（M9） =====================
let seriesDates = [];
if (!loadErr) {
  // M5: getNationalPolicyData() 返回对象含 monetaryPolicy
  let gnpObj = null;
  try {
    gnpObj = vm.runInContext('getNationalPolicyData()', context, { filename: 'call-gnp.js' });
  } catch (e) { /* ignore */ }
  check('M5: getNationalPolicyData() 返回对象', !!gnpObj && typeof gnpObj === 'object',
    'type=' + (gnpObj ? typeof gnpObj : 'undefined'));
  check('M5: getNationalPolicyData().monetaryPolicy 存在', !!(gnpObj && gnpObj.monetaryPolicy), '');

  // M9: 数据完整性（从 window.NATIONAL_POLICY_DATA.monetaryPolicy 直接核对）
  const mp = context.window.NATIONAL_POLICY_DATA && context.window.NATIONAL_POLICY_DATA.monetaryPolicy;
  check('M9: monetaryPolicy 对象存在', !!mp && typeof mp === 'object' && !Array.isArray(mp),
    'type=' + (mp ? typeof mp : 'undefined'));

  const requiredFields = ['date', 'lpr1y', 'lpr5y', 'mlf', 'rrr', 'usdcny', 'event'];
  let seriesOK = false;
  let missingFieldLog = '';
  if (mp && Array.isArray(mp.series)) {
    seriesDates = mp.series.map(function (r) { return r.date; });
    seriesOK = mp.series.length >= 6 && mp.series.every(function (row) {
      return requiredFields.every(function (f) {
        const v = row[f];
        return v !== undefined && v !== null && String(v).trim() !== '';
      });
    });
    if (!seriesOK) {
      // 找出第一条不合规的
      const bad = mp.series.find(function (row) {
        return requiredFields.some(function (f) {
          const v = row[f];
          return v === undefined || v === null || String(v).trim() === '';
        });
      });
      missingFieldLog = bad ? ('badRow=' + JSON.stringify(bad)) : ('len=' + mp.series.length + ' <6');
    }
  }
  check('M9: monetaryPolicy.series 长度≥6 且每条含 7 字段(非空)', seriesOK,
    'len=' + (mp && mp.series ? mp.series.length : 'n/a') + (missingFieldLog ? ' ' + missingFieldLog : ''));

  const indOK = mp && Array.isArray(mp.indicators) && mp.indicators.length > 0;
  check('M9: monetaryPolicy.indicators 为非空数组', indOK, 'len=' + (mp && mp.indicators ? mp.indicators.length : 'n/a'));

  const watchOK = mp && Array.isArray(mp.watch) && mp.watch.length > 0;
  check('M9: monetaryPolicy.watch 为非空数组', watchOK, 'len=' + (mp && mp.watch ? mp.watch.length : 'n/a'));
}

// ===================== 9. 渲染内容断言（M6 / M7 / M8） =====================
if (!loadErr) {
  // M6: 关键关键词
  check('M6: 渲染含「货币政策」', mainHTML.indexOf('货币政策') >= 0, '');
  check('M6: 渲染含「LPR」', mainHTML.indexOf('LPR') >= 0, '');
  check('M6: 渲染含「存款准备金」或「存准率」',
    (mainHTML.indexOf('存款准备金') >= 0 || mainHTML.indexOf('存准率') >= 0),
    '存款准备金=' + (mainHTML.indexOf('存款准备金') >= 0) + ' 存准率=' + (mainHTML.indexOf('存准率') >= 0));
  check('M6: 渲染含「汇率」或「USD/CNY」',
    (mainHTML.indexOf('汇率') >= 0 || mainHTML.indexOf('USD/CNY') >= 0),
    '汇率=' + (mainHTML.indexOf('汇率') >= 0) + ' USD/CNY=' + (mainHTML.indexOf('USD/CNY') >= 0));
  check('M6: 渲染含「适度宽松」', mainHTML.indexOf('适度宽松') >= 0, '');

  // M7: 至少 6 个 series 日期出现在渲染 HTML 中（逐一核对数据层 date）
  const hitDates = seriesDates.filter(function (d) { return mainHTML.indexOf(d) >= 0; });
  check('M7: 渲染含 ≥6 个 series 日期（共 ' + seriesDates.length + ' 条，命中 ' + hitDates.length + '）',
    hitDates.length >= 6,
    'dates=' + JSON.stringify(seriesDates) + ' hit=' + hitDates.length);

  // M8: 指标概览 + watch 芯片文本
  check('M8: 渲染含「指标概览」（指标概览条）', mainHTML.indexOf('指标概览') >= 0, '');
  check('M8: 渲染含指标名「1年期 LPR」', mainHTML.indexOf('1年期 LPR') >= 0, '');
  check('M8: 渲染含 watch 芯片文本「每月20日 LPR 报价是否调降」',
    mainHTML.indexOf('每月20日 LPR 报价是否调降') >= 0, '');
  check('M8: 渲染含 watch 芯片文本「人民币汇率在 7.0–7.3 区间的边界」',
    mainHTML.indexOf('人民币汇率在 7.0–7.3 区间的边界') >= 0, '');
}

// ===================== 10. 汇总与智能路由 =====================
const total = results.length;
const passed = results.filter(r => r.pass).length;
const failed = results.filter(r => !r.pass);
const passRate = total ? Math.round(passed / total * 100) : 0;

let routing = 'NoOne';
if (failed.length > 0) {
  // 本脚本断言真实渲染文本与数据契约；若失败按任务书原则先判为源码侧，
  // 除非属明显断言口径问题（此时在迭代中自修）。
  routing = 'Engineer(寇豆码)';
}

const out = [];
out.push('==================================================================');
out.push('  StockInsight · 第 4 张「货币政策」卡 · 独立回归验证 (QA: 严过关)');
out.push('==================================================================');
out.push('运行环境   : node ' + NODE);
out.push('加载范围   : policy_data.js + js/policy.js（不加载 real_data.js）');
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
out.push('聚焦范围     : 仅第 4 张「货币政策（利率/汇率变化）」卡增量 + 既有 6 张卡不回归');
out.push('独立立场     : 不采信工程师 IS_PASS=YES/50-50 自测，本脚本自建 vm 沙箱+DOM 桩重判');
out.push('==================================================================');

const report = out.join('\n');
console.log(report);
try { fs.writeFileSync(path.join(ROOT, 'qa_policy_money_verify_report.md'), report, 'utf8'); } catch (e) {}

// 退出码：0=全通过(NoOne)；2=源码缺陷需工程师修复
process.exit(failed.length === 0 ? 0 : 2);
