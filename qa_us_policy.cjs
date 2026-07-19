/*
 * qa_us_policy.cjs
 * ----------------------------------------------------------------------------
 * StockInsight「首页·🇺🇸 美国政策」模块 · 独立回归验证（QA 工程师 严过关 / Yan）
 *
 * 平行镜像 qa_policy_module.cjs：自建 vm 沙箱复刻浏览器经典 <script> 共享全局语义，
 * 独立判定 showUSPolicy() 的渲染与数据完整性（不采信工程师自测结论）。
 *
 * 运行（必须用托管 node）：
 *   C:\Users\honor\.workbuddy\binaries\node\versions\22.22.2\node.exe D:/WorkBuddy/StockInsight/qa_us_policy.cjs
 *
 * 设计要点：
 *   - 仅加载 policy_data.js + js/policy.js（提供 escapeHTML/signalClass/thermoBar 等工具）
 *     + us_policy_data.js + js/us_policy.js 四个增量文件，不加载 real_data.js（1.6MB）避免污染。
 *   - DOM 桩按 id 缓存元素，getElementById('mainContent') 必须可用，innerHTML 读写可观测。
 *   - showUSPolicy() 在沙箱内调用，从 mainContent.innerHTML 断言关键内容。
 *
 * 智能路由：全部通过→NoOne；源码 Bug→Engineer(寇豆码)；测试/断言口径问题→自修。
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
context.window = context; // window.US_POLICY_DATA === 全局 US_POLICY_DATA

// ===================== 3. 结果收集 =====================
const results = []; // { name, pass, detail }
function check(name, cond, detail) {
  results.push({ name, pass: !!cond, detail: detail || '' });
  return !!cond;
}

// ===================== 4. 语法门禁（node --check） =====================
function nodeCheck(fp) {
  const abs = path.join(ROOT, fp);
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
  const big = '// harness-us-prefix\n' + parts.join('\n;\n');
  vm.runInContext(big, context, { filename: 'us-policy-bundle.js' });
  check('LOAD: policy_data.js + js/policy.js + us_policy_data.js + js/us_policy.js 注入沙箱无抛错', true, '');

  // 在沙箱内调用入口函数
  vm.runInContext('showUSPolicy();', context, { filename: 'call-showUSPolicy.js' });
  check('CALL: showUSPolicy() 调用无抛错', true, '');
} catch (e) {
  loadErr = e;
  check('LOAD: policy_data.js + js/policy.js + us_policy_data.js + js/us_policy.js 注入沙箱无抛错',
    false, loadErr ? (loadErr.stack || loadErr.message) : String(e));
}

// ===================== 6. 渲染内容断言（来自 mainContent.innerHTML） =====================
let routing = 'NoOne';
let mainHTML = '';
if (!loadErr) {
  mainHTML = documentStub.getElementById('mainContent').innerHTML;

  // 6.1 模块标题 / 说明
  check('RENDER: 模块标题含「美国政策」', mainHTML.indexOf('美国政策') >= 0,
    '命中=' + (mainHTML.indexOf('美国政策') >= 0));
  check('RENDER: 说明含「代表性示例数据」', mainHTML.indexOf('代表性示例数据') >= 0,
    '命中=' + (mainHTML.indexOf('代表性示例数据') >= 0));

  // 6.2 时间轴：至少 4 类 type（大选/中期选举/国情咨文/FOMC）
  check('RENDER: 时间轴含「大选」', mainHTML.indexOf('大选') >= 0, '');
  check('RENDER: 时间轴含「中期选举」', mainHTML.indexOf('中期选举') >= 0, '');
  check('RENDER: 时间轴含「国情咨文」', mainHTML.indexOf('国情咨文') >= 0, '');
  check('RENDER: 时间轴含「FOMC」', mainHTML.indexOf('FOMC') >= 0, '');
  check('RENDER: 时间轴含「预算&债务上限」', mainHTML.indexOf('预算&债务上限') >= 0, '');

  // 6.3 美联储政策定调区
  check('RENDER: 美联储区含「美联储」', mainHTML.indexOf('美联储') >= 0, '');
  check('RENDER: 美联储区含「联邦基金利率」', mainHTML.indexOf('联邦基金利率') >= 0, '');
  check('RENDER: 美联储区含「点阵图」或「宽松周期」',
    (mainHTML.indexOf('点阵图') >= 0 || mainHTML.indexOf('宽松周期') >= 0), '');

  // 6.4 政党政策对比区
  check('RENDER: 政党对比区含「民主党」', mainHTML.indexOf('民主党') >= 0, '');
  check('RENDER: 政党对比区含「共和党」', mainHTML.indexOf('共和党') >= 0, '');
  check('RENDER: 政党对比区含「TCJA」', mainHTML.indexOf('TCJA') >= 0, '');

  // 6.5 国会立法落实区
  check('RENDER: 国会立法区含「国会」', mainHTML.indexOf('国会') >= 0, '');
  check('RENDER: 国会立法区含「芯片与科学法案」', mainHTML.indexOf('芯片与科学法案') >= 0, '');

  // 6.6 政策引导方向区
  check('RENDER: 政策引导方向区含「政策引导方向」', mainHTML.indexOf('政策引导方向') >= 0, '');
  check('RENDER: 政策引导方向区含「国产替代」或「自主可控」',
    (mainHTML.indexOf('国产替代') >= 0 || mainHTML.indexOf('自主可控') >= 0), '');

  // 6.7 重大会议政策预告区
  check('RENDER: 预告卡含「重大会议政策预告」', mainHTML.indexOf('重大会议政策预告') >= 0, '');
  check('RENDER: 预告卡含「着重关注」维度', mainHTML.indexOf('着重关注') >= 0, '');
  check('RENDER: 预告卡含「中期选举」', mainHTML.indexOf('中期选举') >= 0, '');
  check('RENDER: 预告卡含「国情咨文」', mainHTML.indexOf('国情咨文') >= 0, '');

  // 6.8 美国货币政策（联邦基金利率/美债/美元指数）区
  check('RENDER: 货币政策卡含「联邦基金利率」', mainHTML.indexOf('联邦基金利率') >= 0, '');
  check('RENDER: 货币政策卡含「10Y 美债」', mainHTML.indexOf('10Y 美债') >= 0, '');
  check('RENDER: 货币政策卡含「美元指数」或「DXY」',
    (mainHTML.indexOf('美元指数') >= 0 || mainHTML.indexOf('DXY') >= 0), '');
  check('RENDER: 货币政策卡含「对 A股 / 港股传导」', mainHTML.indexOf('对 A股 / 港股传导') >= 0, '');
  check('RENDER: 货币政策卡含「北向资金」', mainHTML.indexOf('北向资金') >= 0, '');

  // 6.9 副作用：homeView 应被切到 'uspolicy'
  check('RENDER: 入口副作用 homeView===\'uspolicy\'', context.homeView === 'uspolicy', 'homeView=' + JSON.stringify(context.homeView));
}

// ===================== 7. 数据完整性断言 =====================
if (!loadErr) {
  const upd = context.window.US_POLICY_DATA;
  check('DATA: window.US_POLICY_DATA 存在', !!upd && typeof upd === 'object',
    'type=' + (upd ? typeof upd : 'undefined'));

  if (upd) {
    const isArr = (v) => Array.isArray(v) && v.length > 0;

    check('DATA: timeline 为非空数组 且 长度≥5',
      Array.isArray(upd.timeline) && upd.timeline.length >= 5,
      'len=' + (upd.timeline ? upd.timeline.length : 'n/a'));

    // partyCompare 为对象，dimensions 为维度数组且≥6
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

    // monetaryPolicy 对象 + series≥6
    const mp = upd.monetaryPolicy;
    check('DATA: monetaryPolicy 对象存在(非空对象,非数组)',
      !!mp && typeof mp === 'object' && !Array.isArray(mp),
      'type=' + (mp ? typeof mp : 'undefined'));
    if (mp && typeof mp === 'object') {
      check('DATA: monetaryPolicy.series 为非空数组 且 长度≥6',
        Array.isArray(mp.series) && mp.series.length >= 6,
        'len=' + (mp.series ? mp.series.length : 'n/a'));
      check('DATA: monetaryPolicy.transmission 非空（对A股/港股传导说明）',
        !!(mp.transmission && String(mp.transmission).trim()), '');
      check('DATA: monetaryPolicy.watch 为非空数组',
        Array.isArray(mp.watch) && mp.watch.length > 0,
        'len=' + (mp.watch ? mp.watch.length : 'n/a'));
    }

    // 跨字段一致性：timeline 各 type 与 usPolicyTypeClass 期望集合
    const expectedTypes = ['大选', '中期选举', '国情咨文', 'FOMC', '预算&债务上限'];
    const foundTypes = (upd.timeline || []).map(function (t) { return t.type; });
    const has4Core = ['大选', '中期选举', '国情咨文', 'FOMC'].every(function (t) {
      return foundTypes.indexOf(t) >= 0;
    });
    check('DATA: timeline 覆盖核心 4 类 type（大选/中期选举/国情咨文/FOMC）', has4Core,
      'found=' + JSON.stringify(foundTypes));
  }
}

// ===================== 8. 轻量回归（只读源码文本，不跑完整 app） =====================
try {
  const listSrc = fs.readFileSync(path.join(ROOT, 'js/list.js'), 'utf8');
  check('REGRESS: js/list.js 含统一入口 showMacro（美国政策已并入宏观经济模块）',
    listSrc.indexOf('showMacro(') >= 0, '');
  check('REGRESS: js/list.js 含「宏观经济」按钮文案',
    listSrc.indexOf('宏观经济') >= 0, '');

  const stateSrc = fs.readFileSync(path.join(ROOT, 'js/state.js'), 'utf8');
  check('REGRESS: js/state.js 仍含 let homeView = \'list\'（初始化逻辑未被破坏）',
    stateSrc.indexOf("let homeView = 'list'") >= 0, '');
  check('REGRESS: js/state.js 注释反映美国政策已并入宏观经济模块(macro)', stateSrc.indexOf('macro') >= 0, '');

  const htmlSrc = fs.readFileSync(path.join(ROOT, 'prototype.html'), 'utf8');
  check('REGRESS: prototype.html 含 us_policy_data.js 脚本标签', htmlSrc.indexOf('us_policy_data.js') >= 0, '');
  check('REGRESS: prototype.html 含 js/us_policy.js 脚本标签', htmlSrc.indexOf('js/us_policy.js') >= 0, '');

  // 加法原则：既有国家政策模块与详情页核心逻辑未被改动
  const policySrc = fs.readFileSync(path.join(ROOT, 'js/policy.js'), 'utf8');
  check('REGRESS: js/policy.js 仍含 showNationalPolicy（国家政策入口未被破坏）',
    policySrc.indexOf('showNationalPolicy') >= 0, '');
  check('REGRESS: policy_data.js 仍含 NATIONAL_POLICY_DATA',
    fs.readFileSync(path.join(ROOT, 'policy_data.js'), 'utf8').indexOf('NATIONAL_POLICY_DATA') >= 0, '');
} catch (e) {
  check('REGRESS: 轻量回归读取源码成功', false, (e && e.stack) || String(e));
}

// ===================== 9. 汇总与智能路由 =====================
const total = results.length;
const passed = results.filter(r => r.pass).length;
const failed = results.filter(r => !r.pass);
const passRate = total ? Math.round(passed / total * 100) : 0;

if (failed.length > 0) {
  // 本 harness 断言真实渲染文本与数据契约；若失败，按任务书原则先判定为源码侧（除非明显是断言口径问题）。
  routing = 'Engineer(寇豆码)';
}

const out = [];
out.push('==================================================================');
out.push('  StockInsight · 首页「🇺🇸 美国政策」模块 · 独立回归验证 (QA: 严过关)');
out.push('==================================================================');
out.push('运行环境   : node ' + NODE);
out.push('加载范围   : policy_data.js + js/policy.js + us_policy_data.js + js/us_policy.js（不加载 real_data.js）');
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
out.push('QA 自修备注  : 本模块为「国家政策」的平行镜像，复用 .policy-* 样式与 escapeHTML/signalClass/thermoBar');
out.push('  工具函数；仅新增 .us-* 类型配色类，未改动 policy.js / policy_data.js / detail.js / app.js / state.js 核心逻辑。');
out.push('==================================================================');

const report = out.join('\n');
console.log(report);
try { fs.writeFileSync(path.join(ROOT, 'qa_us_policy_report.md'), report, 'utf8'); } catch (e) {}

// 退出码：0=全通过(NoOne)；2=源码缺陷需工程师修复
process.exit(failed.length === 0 ? 0 : 2);
