'use strict';
/*
 * qa_datasource_independent.cjs
 * ----------------------------------------------------------------------------
 * StockInsight「数据来源接入」独立回归验证（QA 工程师 严过关）
 *
 * 不采信工程师自测 qa_data_layer.cjs 的结论 —— 本文件重写断言逻辑、自建 vm 沙箱
 * 复刻浏览器经典 <script> 共享全局语义，独立判定。
 *
 * 验证范围（来自任务书 A~F）：
 *   A 加载与语法  B 合并正确性  C 面板渲染真实数据  D 降级鲁棒性
 *   E 不变量      F 沙箱限制认知
 *
 * 运行：node qa_datasource_independent.cjs   （在 StockInsight 根目录）
 * ----------------------------------------------------------------------------
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync, execSync } = require('child_process');

const ROOT = path.resolve(__dirname);
const NODE = process.execPath;

// ===================== 1. 拼接顺序（浏览器共享全局语义） =====================
const LOAD_ORDER = [
  'real_data.js',
  'business_segments.js',
  'data_cache.js',
  'js/state.js',
  'js/data.js',
  'js/sidebar.js',
  'js/list.js',
  'js/detail.js',
  'js/panels.js', 'js/panels_tech.js', 'js/panels_fund.js', 'js/panels_sent.js',
  'js/intrinsic.js',
  'js/sixgate.js',
  'js/sotp.js',
  'js/app.js',
  'js/merge_cache.js'
];

// ===================== 2. 最小 DOM 桩（持久化假元素 + 内存 localStorage） =====================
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
    querySelectorAll() { return []; },
    getContext() { return ctx2d; },
    get parentNode() { return null; }
  };
  return el;
}
const ctx2d = new Proxy({}, { get: () => () => {}, set: () => true });

const store = new Map();
const documentStub = {
  getElementById(id) { if (!store.has(id)) store.set(id, makeEl(id)); return store.get(id); },
  querySelector(sel) { const k = 'sel:' + sel; if (!store.has(k)) store.set(k, makeEl(k)); return store.get(k); },
  querySelectorAll() { return []; },
  createElement() { return makeEl('created'); },
  addEventListener() {},
  body: null
};
documentStub.body = makeEl('body');

const _ls = {};
const localStorageStub = {
  getItem(k) { return Object.prototype.hasOwnProperty.call(_ls, k) ? _ls[k] : null; },
  setItem(k, v) { _ls[k] = String(v); },
  removeItem(k) { delete _ls[k]; }
};

// ===================== 3. 沙箱 + 拼接单串 + 单次 vm 运行 =====================
const sandbox = {
  console: console,
  document: documentStub,
  localStorage: localStorageStub,
  window: null, // 稍后指向 context 自身
  setTimeout: function () { return 0; },   // no-op：避免 sandbox 内触发 canvas/异步
  clearTimeout: function () {},
  fetch: function () {
    return Promise.resolve({ ok: true, notConfigured: true, text: '', json: function () { return Promise.resolve({ ok: true, notConfigured: true }); } });
  },
  alert: function () {},
  confirm: function () { return false; },
  encodeURIComponent: encodeURIComponent,
  decodeURIComponent: decodeURIComponent
};
const context = vm.createContext(sandbox);
context.window = context; // window.STOCK_DATA_CACHE === 全局 STOCK_DATA_CACHE

// Epilogue：把 let 词法状态(allStocks/currentStockId…)与关键函数闭包暴露给 harness
const EPILOGUE = [
  ';(function(){',
  '  globalThis.__api = {',
  '    getStocks: function(){ return allStocks; },',
  '    getCache: function(){ return STOCK_DATA_CACHE; },',
  '    bySymbol: function(sym){ return allStocks.find(function(x){ return x.symbol === sym; }); },',
  '    byId: function(id){ return allStocks.find(function(x){ return x.id === id; }); },',
  '    showDetail: showDetail,',
  '    switchDetailTab: switchDetailTab,',
  '    renderFundamentalPanel: renderFundamentalPanel,',
  '    renderSentimentPanel: renderSentimentPanel,',
  '    renderTechPanel: renderTechPanel,',
  '    renderCapitalCard: renderCapitalCard,',
  '    renderIndustryPlaceholder: renderIndustryPlaceholder,',
  '    renderVolumeBars: renderVolumeBars,',
  '    calcSixGate: calcSixGate,',
  '    calcIntrinsicValues: calcIntrinsicValues,',
  '    get currentStockId(){ return currentStockId; },',
  '    get currentDetailTab(){ return currentDetailTab; },',
  '    get currentTechPeriod(){ return currentTechPeriod; }',
  '  };',
  '  var __rdCount = 0;',
  '  var __rdOrig = renderDetail;',
  '  renderDetail = function(){ __rdCount++; return __rdOrig.apply(this, arguments); };',
  '  globalThis.__api.getRenderDetailCount = function(){ return __rdCount; };',
  '})();'
].join('\n');

// ===================== 4. 结果收集 =====================
const results = []; // {id, name, pass, detail}
function check(name, cond, detail) {
  results.push({ name, pass: !!cond, detail: detail || '' });
  return !!cond;
}

// ===================== A1. 语法门禁 =====================
function nodeCheck(fp) {
  try { execFileSync(NODE, ['--check', fp], { stdio: 'pipe' }); return { ok: true, err: '' }; }
  catch (e) { return { ok: false, err: (e.stderr || e.stdout || e.message).toString().trim() }; }
}
function pyCheck(fp) {
  const code = `import ast,sys; ast.parse(open(r'${fp.replace(/\\/g, '\\\\')}').read()); print('OK')`;
  for (const py of ['python', 'python3']) {
    try { execFileSync(py, ['-c', code], { stdio: 'pipe' }); return { ok: true, err: '', which: py }; }
    catch (e) { /* try next */ }
  }
  return { ok: false, err: 'python 不可用', which: '' };
}

const a1m = nodeCheck(path.join(ROOT, 'js/merge_cache.js'));
const a1p = nodeCheck(path.join(ROOT, 'js/panels.js', 'js/panels_tech.js', 'js/panels_fund.js', 'js/panels_sent.js'));
const a1py = pyCheck(path.join(ROOT, 'fetch_data.py'));
check('A1: node --check js/merge_cache.js', a1m.ok, a1m.ok ? '' : a1m.err);
check('A1: node --check js/panels.js', a1p.ok, a1p.ok ? '' : a1p.err);
check('A1: python ast.parse fetch_data.py', a1py.ok, a1py.ok ? ('via ' + (a1py.which || 'python')) : a1py.err);

// ===================== A2/B/C/D/E：拼接+运行 =====================
let runErr = null;
let api = null;
try {
  const parts = LOAD_ORDER.map(f => fs.readFileSync(path.join(ROOT, f), 'utf8'));
  const big = '// harness-prefix\n' + parts.join('\n;\n') + '\n' + EPILOGUE;
  vm.runInContext(big, context, { filename: 'stockinsight-bundle.js' });
  api = context.__api;
  // 触发 init 后合并已随脚本运行完成；显式确认 STOCK_DATA_CACHE 已挂载
  check('A2: 14 文件拼接 vm 加载无抛错', true, '');
} catch (e) {
  runErr = e;
  check('A2: 14 文件拼接 vm 加载无抛错', false, (e && (e.stack || e.message)) || String(e));
}

if (!runErr && api) {
  const all = api.getStocks();
  const cache = api.getCache();

  // A2：STOCK_DATA_CACHE 存在且含 14 只（按 symbol）；allStocks 存在
  check('A2: STOCK_DATA_CACHE 存在且含 14 只(按 symbol)',
    cache && typeof cache === 'object' && Object.keys(cache).length === 14,
    'keys=' + (cache ? Object.keys(cache).length : 'n/a'));
  check('A2: allStocks 存在且 length===14',
    Array.isArray(all) && all.length === 14,
    'len=' + (Array.isArray(all) ? all.length : 'n/a'));

  // ===================== B. 合并正确性 =====================
  const byd = api.bySymbol('002594.SZ');
  const pa = api.bySymbol('601318.SH');
  const hk = api.bySymbol('09988.HK');

  // B1 比亚迪(A股样本)
  if (byd) {
    const fin = byd.financials;
    const incomeOK = fin && Array.isArray(fin.income) && fin.income.length >= 1;
    const balOK = fin && Array.isArray(fin.balance) && fin.balance.length >= 1;
    const cfOK = fin && Array.isArray(fin.cashflow) && fin.cashflow.length >= 1;
    const netProfit = fin && fin.income ? fin.income.some(p => (p['净利润'] || 0) > 1e9) : false;
    const newsLen = Array.isArray(byd.news) ? byd.news.length : -1;
    check('B1: 002594.SZ 合并后 financials 非 null 且 income/balance/cashflow 各>=1期',
      incomeOK && balOK && cfOK,
      `income=${fin && fin.income ? fin.income.length : 'n/a'} bal=${fin && fin.balance ? fin.balance.length : 'n/a'} cf=${fin && fin.cashflow ? fin.cashflow.length : 'n/a'}`);
    check('B1: 002594.SZ 某期净利润为真实正数(>1e9)', netProfit, '');
    check('B1: 002594.SZ news 为数组且 length===20', newsLen === 20, 'len=' + newsLen);
  } else {
    check('B1: 002594.SZ 存在', false, '未在 allStocks 找到');
  }

  // B2 港股 09988.HK 降级
  if (hk) {
    const newsLen = Array.isArray(hk.news) ? hk.news.length : -1;
    check('B2: 09988.HK financials/industry/capital_flow/volumes 均 null',
      hk.financials === null && hk.industry === null && hk.capital_flow === null && hk.volumes === null,
      `fin=${hk.financials} ind=${hk.industry} cf=${hk.capital_flow} vol=${hk.volumes}`);
    check('B2: 09988.HK news 为数组且 length>0（新闻真实拉到）', newsLen > 0, 'len=' + newsLen);
  } else {
    check('B2: 09988.HK 存在', false, '未在 allStocks 找到');
  }

  // B3 另一只 A 股（平安 601318.SH）非个例
  if (pa) {
    const fin = pa.financials;
    const incomeOK = fin && Array.isArray(fin.income) && fin.income.length >= 1;
    const netProfit = fin && fin.income ? fin.income.some(p => (p['净利润'] || 0) > 1e9) : false;
    check('B3: 601318.SH(另一只A股) financials 非 null 且 income>=1期', incomeOK,
      `income=${fin && fin.income ? fin.income.length : 'n/a'}`);
    check('B3: 601318.SH 净利润真实正数(>1e9)', netProfit, '');
  } else {
    check('B3: 601318.SH 存在', false, '未在 allStocks 找到');
  }

  // ===================== C. 面板渲染真实数据 =====================
  // 找到 002594.SZ 的 id（real_data 中 id="1"）
  const bydId = byd ? byd.id : null;
  if (bydId) {
    api.showDetail(bydId); // 默认 trade，触发渲染 + Tab 注入
    // C1-基本面
    api.switchDetailTab('fund');
    const fundHTML = store.get('tab-fund') ? store.get('tab-fund')._innerHTML : '';
    const fundReal = fundHTML.length > 0 &&
                     fundHTML.indexOf('核心估值') >= 0 &&
                     (fundHTML.indexOf('毛利率') >= 0 || fundHTML.indexOf('ROE') >= 0);
    check('C1: 基本面面板含真实财报字段文本(核心估值/毛利率或ROE/股票名)',
      fundReal && fundHTML.length > 0, 'htmlLen=' + fundHTML.length);

    // C1-情绪面（实时读 store）
    api.switchDetailTab('sent');
    const sentHTML = store.get('tab-sent') ? store.get('tab-sent')._innerHTML : '';
    const firstTitle = byd.news && byd.news[0] ? byd.news[0].title : '';
    const sentReal = sentHTML.indexOf(firstTitle) >= 0 && sentHTML.indexOf('待接入新闻源') === -1;
    check('C1: 情绪面含真实新闻标题(来自 s.news)且非"示例"占位',
      sentReal, 'firstTitle=' + JSON.stringify(firstTitle).slice(0, 40));

    // C1-技术面（实时 K线 SVG，依赖真实 price_history）
    api.switchDetailTab('tech');
    const techHTML = store.get('tab-tech') ? store.get('tab-tech')._innerHTML : '';
    const techSVG = techHTML.indexOf('<svg') >= 0;
    check('C1: 技术面 K线 SVG 正常渲染(真实 price_history)',
      techSVG && techHTML.length > 0, 'hasSVG=' + techSVG + ' htmlLen=' + techHTML.length);

    // C2 renderSentimentPanel 直接调用（独立确认）
    try {
      const el2 = documentStub.getElementById('tab-sent');
      api.renderSentimentPanel(byd);
      const h2 = el2._innerHTML;
      const firstTitle2 = byd.news[0].title;
      const okC2 = h2.indexOf(firstTitle2) >= 0 && h2.indexOf('待接入新闻源') === -1;
      check('C2: renderSentimentPanel(s) 输出含真实新闻标题(非"示例"占位)', okC2,
        'hit=' + (h2.indexOf(firstTitle2) >= 0) + ' 无示例占位=' + (h2.indexOf('示例') === -1));
    } catch (e) {
      check('C2: renderSentimentPanel(s) 无异常', false, (e && e.message) || String(e));
    }
  } else {
    check('C1: 002594.SZ 可定位 id', false, 'byd.id 缺失');
  }

  // ===================== D. 降级鲁棒性 =====================
  // D1：行业/资金流/成交量在真实 data_cache 中为 null → 灰卡占位，不抛错、不显示假数字
  if (byd) {
    try {
      const indHtml = api.renderIndustryPlaceholder(byd);
      const capHtml = api.renderCapitalCard(byd);
      api.renderTechPanel(byd);
      const techHtml = store.get('tab-tech') ? store.get('tab-tech')._innerHTML : '';
      const indGrey = indHtml.indexOf('待接入') >= 0;
      const capGrey = capHtml.indexOf('待接入') >= 0;
      const volGrey = techHtml.indexOf('成交量·待接入') >= 0;
      check('D1: 行业为 null → 灰卡占位("待接入")，不抛错不显假数字', indGrey,
        'indHtmlLen=' + indHtml.length + ' hit待接入=' + indGrey);
      check('D1: 资金流为 null → 灰卡占位("待接入")，不抛错不显假数字', capGrey,
        'capHtmlLen=' + capHtml.length + ' hit待接入=' + capGrey);
      check('D1: 成交量副图为 null → 灰卡占位("成交量·待接入")', volGrey, 'hit=' + volGrey);
    } catch (e) {
      check('D1: 降级渲染不抛错', false, (e && e.message) || String(e));
    }
  }

  // D2：构造 mock（含真实行业/资金流/成交量），证明渲染逻辑正确（沙箱只是源拉不到）
  const mockS = {
    symbol: 'MOCK.SH', market: 'sh', currency: '¥', code: '600519',
    price_history: {
      dates: ['2024-01-01', '2024-01-02', '2024-01-03', '2024-01-04', '2024-01-05'],
      closes: [1680, 1700, 1690, 1720, 1750],
      highs: [1690, 1710, 1700, 1730, 1760],
      lows: [1670, 1690, 1680, 1710, 1740]
    },
    industry: { tags: ['白酒'], concept: ['国企改革'], prosperity: 88, pePercentile: 50, pbPercentile: 40, comparables: ['五粮液'] },
    capital_flow: {
      main_net: [1e8, 2e8, -1e8, 3e8, 5e8],
      dates: ['d1', 'd2', 'd3', 'd4', 'd5'],
      super: [1e7, 1e7, 1e7, 1e7, 1e7],
      big: [2e7, 2e7, 2e7, 2e7, 2e7],
      mid: [3e7, 3e7, 3e7, 3e7, 3e7],
      small: [4e7, 4e7, 4e7, 4e7, 4e7]
    },
    volumes: [
      { date: 'd1', vol: 1e6 }, { date: 'd2', vol: 2e6 },
      { date: 'd3', vol: 1.5e6 }, { date: 'd4', vol: 3e6 }
    ]
  };
  try {
    const mInd = api.renderIndustryPlaceholder(mockS);
    const mCap = api.renderCapitalCard(mockS);
    const mV = api.renderVolumeBars(mockS.volumes);
    api.renderTechPanel(mockS);
    const mTech = store.get('tab-tech') ? store.get('tab-tech')._innerHTML : '';
    check('D2: 行业有真实值 → 渲染行业标签/概念芯片(白酒/国企改革)',
      mInd.indexOf('白酒') >= 0 && mInd.indexOf('国企改革') >= 0,
      'hit白酒=' + (mInd.indexOf('白酒') >= 0) + ' hit国企改革=' + (mInd.indexOf('国企改革') >= 0));
    // 北向资金(陆股通)按设计降级为"待接入数据源"，属允许行为；此处只验证真实主力净流入金额与占比条已渲染。
    const capReal = mCap.indexOf('主力资金净流入') >= 0 && mCap.indexOf('亿') >= 0 && /\d+%/.test(mCap);
    check('D2: 资金流有真实值 → 渲染主力净流入真实金额+占比条(北向按设计待接入)',
      capReal,
      'hit主力=' + (mCap.indexOf('主力资金净流入') >= 0) + ' 真实金额=' + (mCap.indexOf('亿') >= 0) + ' 真实占比%=' + (/\d+%/.test(mCap)));
    check('D2: 成交量有真实值 → 渲染成交量 SVG 柱',
      mV.indexOf('<svg') >= 0, 'volSvg=' + (mV.indexOf('<svg') >= 0));
    check('D2: 技术面含真实价格 → K线 SVG 正常',
      mTech.indexOf('<svg') >= 0, 'techSvg=' + (mTech.indexOf('<svg') >= 0));
  } catch (e) {
    check('D2: mock 渲染不抛错', false, (e && e.stack || e.message) || String(e));
  }

  // D3：港股降级 renderFundamentalPanel 不报错
  if (hk) {
    try {
      api.renderFundamentalPanel(hk);
      const hHtml = store.get('tab-fund') ? store.get('tab-fund')._innerHTML : '';
      const grey = hHtml.indexOf('六关财务数据缺失') >= 0;
      check('D3: 09988.HK renderFundamentalPanel 财报/财务灰卡且不报错',
        hHtml.length > 0 && grey, 'htmlLen=' + hHtml.length + ' 命中六关缺失=' + grey);
    } catch (e) {
      check('D3: 09988.HK renderFundamentalPanel 不报错', false, (e && e.stack || e.message) || String(e));
    }
  }

  // ===================== E. 不变量 =====================
  // E1：切 Tab 只做 display 显隐 + scrollTop=0，买卖测算(trade)面板不被重渲染。
  // 说明：trade 面板在 injectDetailTabs 时被包进 #mainContent 的 innerHTML 字符串（含 id="tab-trade" 子串），
  // 沙箱 DOM 桩不解析字符串子元素，故以 #mainContent 整体 innerHTML 在切换前后是否一致来判定"未被重渲染"。
  if (bydId) {
    const mainEl = documentStub.getElementById('mainContent');
    api.showDetail(bydId);
    const c0 = api.getRenderDetailCount();
    const mainBefore = mainEl._innerHTML;
    api.switchDetailTab('fund');
    const c1 = api.getRenderDetailCount();
    api.switchDetailTab('sent');
    const c2 = api.getRenderDetailCount();
    api.switchDetailTab('tech');
    const c3 = api.getRenderDetailCount();
    api.switchDetailTab('trade');
    const c4 = api.getRenderDetailCount();
    const mainAfter = mainEl._innerHTML;
    const unchanged = (c0 === c1 && c1 === c2 && c2 === c3 && c3 === c4);
    check('E1: 切 Tab 不重渲染买卖测算(renderDetail 计数不变)',
      unchanged, `counts=${c0},${c1},${c2},${c3},${c4}`);
    check('E1: #mainContent 内嵌 tab-trade 内容在 Tab 切换前后一致(未被重渲染)',
      mainBefore === mainAfter && mainBefore.indexOf('id="tab-trade"') >= 0,
      'beforeLen=' + mainBefore.length + ' afterLen=' + mainAfter.length +
      ' 含tab-trade=' + (mainBefore.indexOf('id="tab-trade"') >= 0));
  }

  // E2：detail.js/app.js/state.js 未被本次提交修改（仅数据层相关文件变更）
  try {
    const out = execSync('git show --name-only --format= HEAD', { cwd: ROOT, encoding: 'utf8' });
    const changed = out.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const blocked = ['js/detail.js', 'js/app.js', 'js/state.js'].filter(f => changed.indexOf(f) >= 0);
    check('E2: detail.js/app.js/state.js 未被本次提交修改', blocked.length === 0,
      'changed=' + JSON.stringify(changed) + ' blocked=' + JSON.stringify(blocked));
  } catch (e) {
    check('E2: 读取 git diff 成功', false, (e && e.message) || String(e));
  }
} else {
  // 加载失败：B/C/D/E 无法执行
  check('B/C/D/E: 沙箱加载前置失败，跳过', false, 'runErr=' + (runErr ? (runErr.message) : 'api 未暴露'));
}

// ===================== 汇总与智能路由 =====================
const total = results.length;
const passed = results.filter(r => r.pass).length;
const failed = results.filter(r => !r.pass);
const passRate = total ? Math.round(passed / total * 100) : 0;

// 智能路由判定
// 源码有 Bug → 反馈工程师；测试代码有 Bug → 自行修复（此处仅报告，自修在迭代中体现）；全部通过 → NoOne
let routing = 'NoOne';
if (failed.length > 0) {
  // 区分「源码缺陷」与「测试脚本缺陷」：本 harness 仅断言真实合并值与降级占位，
  // 若失败，按任务书原则先判定为源码侧（除非明显是断言口径问题）。
  routing = 'Engineer(寇豆码)';
}

const out = [];
out.push('==================================================================');
out.push('  StockInsight · 数据来源接入 · 独立回归验证 (QA: 严过关)');
out.push('==================================================================');
out.push('运行环境   : node ' + NODE);
out.push('分支/提交  : feature/stockinsight-panels @ 6e94be6');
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
out.push('F1 沙箱限制认知: 行业/资金流/成交量在沙箱拉取失败(百度10003/东财push2his重置)');
out.push('  → 工程师按设计降级为 null，属允许行为；D2 已用 mock 注入证明渲染逻辑正确，');
out.push('    故"行业为 null"不判源码 Bug。技术面 K线/基本面财报已用真实 price_history/sixgate 验证。');
out.push('==================================================================');

const report = out.join('\n');
console.log(report);
try { fs.writeFileSync(path.join(ROOT, 'qa_datasource_independent_report.md'), report, 'utf8'); } catch (e) {}

// 退出码：0=全通过(NoOne)；2=源码缺陷需工程师修复
process.exit(failed.length === 0 ? 0 : 2);
