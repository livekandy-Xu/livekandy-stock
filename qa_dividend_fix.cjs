// 独立回归：股息率数据获取统一性与准确性
// 主测运行时数据源 real_data.js（REAL_STOCK_DATA，prototype.html 实际加载），
// 并以真实 data.js / state.js 验证刷新/初始化不再污染股息率。
const fs = require('fs');
const vm = require('vm');
const path = require('path');

let pass = 0, fail = 0;
function check(name, cond, info) {
  if (cond) { pass++; console.log('  ✅ ' + name + (info ? '  ' + info : '')); }
  else { fail++; console.log('  ❌ ' + name + (info ? '  ' + info : '')); }
}
function approx(a, b, tol) { return Math.abs(a - b) <= (tol == null ? 0.05 : tol); }

const root = __dirname;

// ---- 解析运行时数据源 real_data.js ----
const dataSrcFile = fs.readFileSync(path.join(root, 'real_data.js'), 'utf8');
const m = dataSrcFile.match(/const REAL_STOCK_DATA = (\[[\s\S]*\]);/);
if (!m) { console.log('❌ 无法解析 REAL_STOCK_DATA'); process.exit(1); }
const stocks = JSON.parse(m[1]);
const bySym = {};
stocks.forEach(s => { bySym[s.symbol] = s; });

console.log('=== 用例1：运行时源 real_data.js 股息率修正（真实值核对）===');
console.log('  运行时股票总数: ' + stocks.length);

const pingan = bySym['601318.SH'];
check('中国平安 dividend_yield ≈ 5.45%（真实 5.46%）', approx(pingan.dividend_yield, 5.45, 0.1), 'got=' + pingan.dividend_yield);

const foc = bySym['002027.SZ'];
check('分众传媒 dividend_yield 已修正（原 11.75% → 7.02%，真实 ~6-7%）', approx(foc.dividend_yield, 7.02, 0.05), 'got=' + foc.dividend_yield);
check('分众传媒 dps_ttm 已修正（原 0.57 → 0.34，剔除过期2024年度分红）', approx(foc.dps_ttm, 0.34, 0.001), 'got=' + foc.dps_ttm);

const sungrow = bySym['300274.SZ'];
check('阳光电源 dividend_yield 已修正（原 1.2% → 1.43%，真实 TTM ~1.43%）', approx(sungrow.dividend_yield, 1.43, 0.05), 'got=' + sungrow.dividend_yield);
check('阳光电源 dps_ttm 已修正（1.64 → 1.96）', approx(sungrow.dps_ttm, 1.96, 0.001), 'got=' + sungrow.dps_ttm);

const ali = bySym['09988.HK'];
check('阿里巴巴 dividend_yield 已补全（原 0% → 1.11%，真实 ~1.04%）', approx(ali.dividend_yield, 1.11, 0.05), 'got=' + ali.dividend_yield);
check('阿里巴巴 dps_ttm 已补全（原 0 → 1.03）', approx(ali.dps_ttm, 1.03, 0.001), 'got=' + ali.dps_ttm);
check('阿里巴巴 已补分红记录（不再空数组）', ali.dividends && ali.dividends.length >= 1, 'len=' + (ali.dividends ? ali.dividends.length : 0));

console.log('=== 用例2：全部股票股息率自洽性（dividend_yield ≈ dps_ttm/现价）===');
let inconsistent = 0;
stocks.forEach(s => {
  if (s.dps_ttm > 0 && s.current_price > 0) {
    const derived = s.dps_ttm / s.current_price * 100;
    if (Math.abs(s.dividend_yield - derived) > 0.05) {
      inconsistent++;
      console.log('   不自洽: ' + s.symbol + ' ' + (s.name||'') + ' 存储=' + s.dividend_yield + ' 推导=' + derived.toFixed(2));
    }
  }
});
check('所有有分红的股票股息率与 dps_ttm/现价 自洽', inconsistent === 0, inconsistent === 0 ? '' : (inconsistent + ' 只不自洽'));

console.log('=== 用例3：统一推导函数 syncDividendYield（真实 data.js）===');
const dataSrc = fs.readFileSync(path.join(root, 'js/data.js'), 'utf8');
const ctx = { console, localStorage: { getItem: () => null, setItem: () => {} }, document: {}, Math, Date, parseFloat, isNaN };
vm.createContext(ctx);
vm.runInContext(dataSrc, ctx);
check('syncDividendYield 已定义', typeof ctx.syncDividendYield === 'function');

const s1 = { dps_ttm: 2.7, current_price: 49.53 };
ctx.syncDividendYield(s1);
check('平安 推导 2.7/49.53 ≈ 5.45', approx(s1.dividend_yield, 5.45, 0.01), 'got=' + s1.dividend_yield);

const s2 = { dps_ttm: 0, current_price: 100 };
ctx.syncDividendYield(s2);
check('dps_ttm=0 时不推导（保持原值，不被错误列覆盖）', s2.dividend_yield === undefined || s2.dividend_yield === 0, 'got=' + s2.dividend_yield);

console.log('=== 用例4：刷新路径不再污染股息率（源码审计）===');
check('refreshAllStockData 已移除 parts[length-4] 股息率读取', !/parts\[parts\.length\s*-\s*4\]/.test(dataSrc));
check('addStockByCode 已移除 parts[37/38/40] 猜测股息率',
  !/parseFloat\(parts\[37\]\)/.test(dataSrc) && !/parseFloat\(parts\[38\]\)/.test(dataSrc) && !/parseFloat\(parts\[40\]\)/.test(dataSrc));
check('刷新 onload 调用 syncDividendYield 而非覆盖', /syncDividendYield\(task\.stock\)/.test(dataSrc));
// 仅审计 quotes-only 持久化 persistStockQuote 不写股息率字段；
// 完整数据持久化 saveFullData 写入 dps_ttm/dividend_yield 属有意行为（来自服务端准确分红计算），不在本审计范围。
const pqBody = (dataSrc.match(/function persistStockQuote\([\s\S]*?\n\}/) || [''])[0];
check('persistStockQuote 不再写入 dividend_yield/dps_ttm', !/dividend_yield: s\.dividend_yield/.test(pqBody) && !/dps_ttm: s\.dps_ttm/.test(pqBody));

console.log('=== 用例5：init 统一推导 + 持久化快照不覆盖股息率（state.js）===');
const stateSrc = fs.readFileSync(path.join(root, 'js/state.js'), 'utf8');
check('state.js init 调用 syncDividendYield 统一推导', /allStocks\.forEach\(s => syncDividendYield\(s\)\)/.test(stateSrc));
check('init 合并持久化快照时不再覆盖 dividend_yield/dps_ttm',
  !/if \(q\.dividend_yield != null\) s\.dividend_yield = q\.dividend_yield/.test(stateSrc)
  && !/if \(q\.dps_ttm != null\) s\.dps_ttm = q\.dps_ttm/.test(stateSrc));

console.log('\\n==== 结果: ' + pass + ' 通过, ' + fail + ' 失败 ====');
process.exit(fail > 0 ? 1 : 0);
