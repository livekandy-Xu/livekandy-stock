// QA: 数据严谨性三件事 R1(研报全文弹层) / R2(财报类型标注) / R3(数据说明卡)
// vm 加载真实文件，模拟浏览器多 <script> 共享全局词法作用域。
// 注意：const 顶层声明不挂 ctx，须在合并脚本内显式 globalThis.X = X 暴露；
//       panels_fund.js 顶层调用 registerDetailTab（定义于 panels.js），vm 内须先 stub。
const fs = require('fs');
const vm = require('vm');

const ctx = {
  console,
  document: {
    getElementById: function () { return null; },
    createElement: function () { return { style: {}, setAttribute: function () {}, appendChild: function () {}, innerHTML: '' }; },
    querySelector: function () { return null; },
    addEventListener: function () {},
  },
  window: { addEventListener: function () {} },
  localStorage: (function () { var s = {}; return { getItem: function (k) { return s[k] || null; }, setItem: function (k, v) { s[k] = v; } }; })(),
  encodeURIComponent,
  setTimeout: function () {},
};
vm.createContext(ctx);

function run(src, label) {
  try { vm.runInContext(src, ctx, { filename: label }); return true; }
  catch (e) { console.log('  [run FAIL] ' + label + ': ' + e.message); return false; }
}

// ---- Run A: 研报 + 数据说明卡（R1 / R3）----
const combinedA =
  fs.readFileSync('js/research_reports.js', 'utf8') + '\n' +
  fs.readFileSync('js/research_reports_neodata.js', 'utf8') + '\n' +
  fs.readFileSync('js/research_track.js', 'utf8') + '\n' +
  fs.readFileSync('js/section_data_rigor.js', 'utf8') + '\n' +
  'globalThis.RESEARCH_REPORTS = (typeof RESEARCH_REPORTS!=="undefined")?RESEARCH_REPORTS:undefined;' +
  'globalThis.RESEARCH_REPORTS_NEODATA = (typeof RESEARCH_REPORTS_NEODATA!=="undefined")?RESEARCH_REPORTS_NEODATA:undefined;' +
  'globalThis.DATA_RIGOR = (typeof DATA_RIGOR!=="undefined")?DATA_RIGOR:undefined;';
run(combinedA, 'combinedA');

// ---- Run B: 财报面板（R2），先 stub registerDetailTab ----
const combinedB = 'function registerDetailTab(){};\n' +
  fs.readFileSync('js/panels_fund.js', 'utf8');
run(combinedB, 'combinedB(panels_fund)');

let pass = 0, fail = 0;
function ok(name, cond) { if (cond) { pass++; console.log('  PASS ' + name); } else { fail++; console.log('  FAIL ' + name); } }

// ============ R1 研报全文弹层 ============
ok('R1 rtSanitizeFullText 是函数', typeof ctx.rtSanitizeFullText === 'function');
ok('R1 删抽屉后 openResearchDrawer 已移除（有意改造）', typeof ctx.openResearchDrawer === 'undefined');
const raw = '<footer>免责声明</footer><script>evil()</script># 比亚迪 目标价120元。' + 'x'.repeat(9000);
const san = ctx.rtSanitizeFullText(raw, false, 'rid1');
ok('R1 去除 <footer>/<script> 且转义', typeof san === 'string' && san.indexOf('<script>') < 0 && san.indexOf('evil()') < 0 && san.indexOf('免责声明') < 0);
ok('R1 超 8000 字触发截断(长度<原文)', typeof san === 'string' && san.length < raw.length);
ok('R1 截断附「展开全部」按钮', typeof san === 'string' && san.indexOf('展开全部') >= 0);

// R1 原文列：删抽屉后改为「直链/诚实标注」，不再弹窗
if (ctx.RESEARCH_REPORTS && ctx.RESEARCH_REPORTS.bySymbol && ctx.RESEARCH_REPORTS.bySymbol['600519.SH']) {
  ctx._rtInstFilter = 'ALL';
  const htmlMoutai = ctx.rtDataHTML('600519.SH', ctx.RESEARCH_REPORTS.bySymbol['600519.SH']);
  ok('R1 原文列不再弹抽屉(无「查看全文」)', htmlMoutai.indexOf('查看全文') < 0);
  ok('R1 原文列渲染直链或诚实标注', htmlMoutai.indexOf('查看研报原文') >= 0 || htmlMoutai.indexOf('全文·无原文深链') >= 0 || htmlMoutai.indexOf('脱水·无原文链') >= 0);
} else {
  console.log('  · 跳过 R1 原文列渲染检查：RESEARCH_REPORTS 无 600519.SH 数据');
}
// R1 东财 pdfUrl 深链未被破坏
if (ctx.RESEARCH_REPORTS && ctx.RESEARCH_REPORTS.bySymbol && ctx.RESEARCH_REPORTS.bySymbol['002594.SZ']) {
  const byd = ctx.RESEARCH_REPORTS.bySymbol['002594.SZ'].reports;
  ok('R1 东财研报仍含 pdf.dfcfw.com 深链', byd.some(function (r) { return r.pdfUrl && r.pdfUrl.indexOf('pdf.dfcfw.com') >= 0; }));
} else {
  ok('R1 东财研报仍含 pdf.dfcfw.com 深链', false);
}

// ============ R2 财报原文类型标注 ============
ok('R2 rtFilingTypeLabel 是函数', typeof ctx.rtFilingTypeLabel === 'function');
if (typeof ctx.rtFilingTypeLabel === 'function') {
  ok("R2 annual → 年报", ctx.rtFilingTypeLabel('annual') === '年报');
  ok("R2 interim → 中报", ctx.rtFilingTypeLabel('interim') === '中报');
  ok("R2 q1 → 一季报", ctx.rtFilingTypeLabel('q1') === '一季报');
  ok("R2 q3 → 三季报", ctx.rtFilingTypeLabel('q3') === '三季报');
  ok("R2 other → 其他", ctx.rtFilingTypeLabel('other') === '其他');
}

// ============ R3 数据说明卡（四板块·四要素） ============
ok('R3 DATA_RIGOR 存在', typeof ctx.DATA_RIGOR !== 'undefined' && !!ctx.DATA_RIGOR);
if (ctx.DATA_RIGOR) {
  const keys = ['tech_range', 'fund_quarterly', 'fund_fcf', 'sentiment'];
  ok('R3 四板块齐全', keys.every(function (k) { return !!ctx.DATA_RIGOR[k]; }));
  keys.forEach(function (k) {
    var d = ctx.DATA_RIGOR[k];
    ok('R3 ' + k + ' 含四要素(来源/验证/方法/获取时间)', !!(d.source && d.verify && d.method && d.fetchedAtKey));
  });
  ok('R3 getSectionDataRigorBtnHTML 是函数', typeof ctx.getSectionDataRigorBtnHTML === 'function');
  ok('R3 openDataRigorDrawer 是函数', typeof ctx.openDataRigorDrawer === 'function');
  ok('R3 hxRigorFetchedAt 是函数', typeof ctx.hxRigorFetchedAt === 'function');
  var allSource = keys.map(function (k) { return ctx.DATA_RIGOR[k].source; }).join(' ');
  ok('R3 数据源文案覆盖真实免费源(腾讯/新浪/东财/NeoData/巨潮/港交所)',
    /腾讯/.test(allSource) && /新浪/.test(allSource) && /东财|NeoData/.test(allSource) && /巨潮|港交所/.test(allSource));
  var allVerify = keys.map(function (k) { return ctx.DATA_RIGOR[k].verify; }).join(' ');
  ok('R3 验证方法均提及交叉验证/比对', /交叉|比对|校验|一致/.test(allVerify));
}

// ============ R4 实时交叉验证（运行时多源比对） ============
ok('R4 drCrossValidate 是函数', typeof ctx.drCrossValidate === 'function');
ok('R4 drCVFund / drCVResearch 是函数', typeof ctx.drCVFund === 'function' && typeof ctx.drCVResearch === 'function');
if (typeof ctx.drCrossValidate === 'function') {
  var cvTech = ctx.drCrossValidate('tech_range', '600519.SH');
  ok('R4 走势：实时双源比对异步启动(同步返回 pending 占位，触发后台比对)', cvTech.status === 'pending' && /比对中/.test(cvTech.text));
  var cvSent = ctx.drCrossValidate('sentiment', '600519.SH');
  ok('R4 研报：返回多源覆盖结论(pass/na)', cvSent.status === 'pass' || cvSent.status === 'na');
}

// 注入合成双源（新浪单季【累计YTD】+ 东财年报）验证 drCVFund 通过/偏差两路
// 注：revenue_yi 为 YTD 累计值（真实口径），单季=差分；全年=年末累计500
run(
  "var QUARTERLY_FINANCIALS={bySymbol:{'T.ST':[" +
    "{period:'20250331',revenue_yi:100},{period:'20250630',revenue_yi:220}," +
    "{period:'20250930',revenue_yi:350},{period:'20251231',revenue_yi:500}]}};" +
    "var LIVE_FINANCIALS={bySymbol:{'T.ST':{annual_financials:{'2025':{revenue:500}}}}};",
  'inject-synthetic-fund'
);
if (typeof ctx.drCVFund === 'function') {
  var cvPass = ctx.drCVFund('T.ST');
  ok('R4 财报：单季求和(500)≈东财年报(500) → 通过', cvPass.status === 'pass' && /一致性通过/.test(cvPass.text));
  // 偏差路：东财年报改为 600（偏差 16.7% > 2%）
  run("LIVE_FINANCIALS.bySymbol['T.ST'].annual_financials['2025'].revenue=600;", 'inject-deviate');
  var cvFail = ctx.drCVFund('T.ST');
  ok('R4 财报：单季求和(500) vs 东财年报(600) 偏差>2% → 标「校验偏差」', cvFail.status === 'fail' && /校验偏差/.test(cvFail.text) && /16\.7/.test(cvFail.text));
}

// R4 数据说明卡 HTML 含「实时交叉验证」行
if (typeof ctx.getSectionDataRigorHTML === 'function') {
  var htmlRigor = ctx.getSectionDataRigorHTML('fund_quarterly', 'T.ST');
  ok('R4 数据说明卡含「实时交叉验证」行', htmlRigor.indexOf('实时交叉验证') >= 0);
}

console.log('\nPASS ' + pass + ' / FAIL ' + fail + (fail === 0 ? ' ✅' : ' ❌'));
process.exit(fail === 0 ? 0 : 1);

