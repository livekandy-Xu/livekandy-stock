// 回归测试：技术面图②（价格 vs 营收/净利）与图③（价格 vs 行业增长/通胀）
// 断言：① 每股票图表渲染成功；② 年份轴 >=5；③ 图③ 接入真实 CPI；
//       ④ NBS 制造业股接入真实行业增速(>=5年)；服务业/保险走手动填写；⑤ 数据层 CPI/行业序列校验。
const fs = require('fs');
const vm = require('vm');

function matchClose(src, openIdx) {
  let depth = 0, i = openIdx, q = null;
  while (i < src.length) {
    const c = src[i];
    if (q) { if (c === '\\') { i += 2; continue; } if (c === q) q = null; i++; continue; }
    if (c === '"' || c === "'") { q = c; i++; continue; }
    if (c === '`') { q = c; i++; continue; }
    if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) return i; }
    i++;
  }
  throw new Error('unmatched brace near ' + openIdx);
}

// 从 panels.js 抽取图②③ 函数源码（含前置 tpfFmtNum 助手），避免加载整套 panels 依赖
function extractChartFns(panelSrc) {
  const start = panelSrc.indexOf('function tpfFmtNum(v)');
  if (start < 0) throw new Error('tpfFmtNum not found');
  const fn3 = panelSrc.indexOf('function renderTechPriceIndustryChart(s)');
  const braceOpen = panelSrc.indexOf('{', fn3);
  const braceClose = matchClose(panelSrc, braceOpen);
  return panelSrc.slice(start, braceClose + 1);
}

// —— 构造沙箱上下文 ——
const ctx = {};
ctx.window = ctx;
ctx.global = ctx;
ctx.globalThis = ctx;
ctx.console = console;
ctx.localStorage = { _m: {}, getItem(k) { return (k in this._m) ? this._m[k] : null; }, setItem(k, v) { this._m[k] = v; } };
ctx.escapeHTML = function (s) { return String(s == null ? '' : s); };
ctx.document = { getElementById() { return null; } };
vm.createContext(ctx);

// 载入数据层
vm.runInContext(fs.readFileSync('real_data.js', 'utf8') + '\n;globalThis.__D = REAL_STOCK_DATA;', ctx);
const STOCKS = ctx.__D;
if (!Array.isArray(STOCKS) || !STOCKS.length) throw new Error('REAL_STOCK_DATA empty');

vm.runInContext(fs.readFileSync('macro_growth_data.js', 'utf8'), ctx);
vm.runInContext(fs.readFileSync('industry_data.js', 'utf8'), ctx);
vm.runInContext(fs.readFileSync('js/macro_growth.js', 'utf8'), ctx);

// 载入图②③ 函数
vm.runInContext(extractChartFns(fs.readFileSync('js/panels.js','utf8') + fs.readFileSync('js/panels_tech.js','utf8') + fs.readFileSync('js/panels_fund.js','utf8') + fs.readFileSync('js/panels_sent.js','utf8')), ctx);
const f2 = ctx.renderTechPriceFundChart;
const f3 = ctx.renderTechPriceIndustryChart;
if (typeof f2 !== 'function' || typeof f3 !== 'function') throw new Error('chart fns not exposed');

// —— 断言 ——
let pass = 0, fail = 0, warns = 0;
function check(cond, msg) { if (cond) pass++; else { fail++; console.log('  ✗ FAIL: ' + msg); } }
function warn(msg) { warns++; console.log('  ⚠ WARN: ' + msg); }

STOCKS.forEach(function (s) {
  const sym = s.symbol;
  // 图②
  const o2 = f2(s);
  check(typeof o2 === 'string' && o2.indexOf('id="techPriceFund"') >= 0, sym + ' 图② 渲染容器存在');
  if (o2.indexOf('id="techPriceFund"') >= 0) {
    const y2 = (o2.match(/class="tpf-xl"/g) || []).length;
    check(y2 >= 5, sym + ' 图② 年份轴 >=5 (实际 ' + y2 + ')');
    check(o2.indexOf('tpf-bar') >= 0, sym + ' 图② 含营收柱');
    check(o2.indexOf('tpf-line-prof') >= 0, sym + ' 图② 含净利线');
    check(o2.indexOf('tpf-line-price') >= 0, sym + ' 图② 含股价线');
  }
  // 图③
  const o3 = f3(s);
  check(typeof o3 === 'string' && o3.indexOf('id="techPriceInd"') >= 0, sym + ' 图③ 渲染容器存在');
  if (o3.indexOf('id="techPriceInd"') >= 0) {
    const y3 = (o3.match(/class="tpf-xl"/g) || []).length;
    check(y3 >= 5, sym + ' 图③ 年份轴 >=5 (实际 ' + y3 + ')');
    check(o3.indexOf('tpf-line-cpi') >= 0, sym + ' 图③ 接入真实 CPI 通胀线');
    const ser = ctx.MacroGrowth.getIndustryGrowthSeries(sym);
    const manual = ctx.MacroGrowth.getManualIndustryGrowth(sym);
    if (ser && ser.length) {
      check(o3.indexOf('tpf-line-grow') >= 0, sym + ' 图③ 接入真实行业增速线');
      check(o3.indexOf('已接入') >= 0, sym + ' 图③ 状态标记"已接入"');
      check(ser.length >= 5, sym + ' 行业增速真实序列 >=5年 (实际 ' + ser.length + ')');
    } else if (!manual || !manual.length) {
      check(o3.indexOf('待手动填写') >= 0, sym + ' 图③ 行业增速缺失→手动填写提示');
      check(o3.indexOf('tpf-line-grow') < 0, sym + ' 图③ 无增长线时不画(诚实)');
    } else {
      check(o3.indexOf('tpf-line-grow') >= 0, sym + ' 图③ 使用手动行业增速');
    }
  }
});

// —— 数据层校验 ——
check(ctx.MacroGrowth.getCPI(2024) === 0.2, 'CPI 2024 = 0.2 (真实 NBS)');
check(ctx.MacroGrowth.getCPI(2019) === 2.9, 'CPI 2019 = 2.9');
check(ctx.MacroGrowth.getCPI(2099) === 3.5, 'CPI 缺失年 → 3.5 兜底');
['002594.SZ', '300274.SZ', '600887.SH', '600276.SH', '002327.SZ', '01810.HK'].forEach(function (sym) {
  const ser = ctx.MacroGrowth.getIndustryGrowthSeries(sym);
  check(ser && ser.length === 5, sym + ' 制造业行业增速=5年');
  if (ser) {
    const yrs = ser.map(function (d) { return d.year; }).join(',');
    check(yrs === '2020,2021,2022,2023,2024', sym + ' 行业增速年份 2020-2024 (实际 ' + yrs + ')');
  }
});
// 服务业/保险应路由到手动填写
['601318.SH', '002027.SZ', '09988.HK', '603259.SH', '300033.SZ', '002416.SZ', '600133.SH', '002555.SZ'].forEach(function (sym) {
  const ser = ctx.MacroGrowth.getIndustryGrowthSeries(sym);
  check(!ser || ser.length === 0, sym + ' 服务/保险股无 NBS 序列(走手动)');
});

// 年报覆盖 >=5 年（图表数据基础）
STOCKS.forEach(function (s) {
  const af = s.annual_financials || {};
  const n = Object.keys(af).filter(function (y) { return /^\d{4}$/.test(y); }).length;
  check(n >= 5, s.symbol + ' 年报年份 >=5 (实际 ' + n + ')');
});

console.log('\n========================================');
console.log('技术面图②③ 回归测试： PASS=' + pass + '  FAIL=' + fail + '  WARN=' + warns);
console.log('样本股数：' + STOCKS.length);
console.log('========================================');
process.exit(fail ? 1 : 0);
