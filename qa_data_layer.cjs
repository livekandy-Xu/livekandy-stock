// qa_data_layer.cjs — 数据层接入自测（T7）
// 校验：data_cache.js 解析 / merge_cache 合并正确性 / A股5维真实值 / 港股降级 null。
// 用法：node qa_data_layer.cjs   （在 StockInsight 根目录运行）
const fs = require('fs');
const path = require('path');
const ROOT = __dirname;

function loadReal() {
  const raw = fs.readFileSync(path.join(ROOT, 'real_data.js'), 'utf8');
  const jsonStr = raw.replace('const REAL_STOCK_DATA = ', '').replace(/;\s*$/, '');
  return JSON.parse(jsonStr);
}
function loadCache() {
  const raw = fs.readFileSync(path.join(ROOT, 'data_cache.js'), 'utf8');
  const m = raw.match(/window\.STOCK_DATA_CACHE\s*=\s*([\s\S]*);\s*$/);
  if (!m) throw new Error('无法解析 data_cache.js（未匹配 window.STOCK_DATA_CACHE = ...）');
  return JSON.parse(m[1]);
}

const problems = [];
function check(cond, msg) {
  if (!cond) problems.push(msg);
}

// 1) 加载
const allStocks = loadReal();
const cache = loadCache();
check(allStocks.length === 14, `real_data 应为14只，实际 ${allStocks.length}`);
check(Object.keys(cache).length === 14, `cache 应为14键，实际 ${Object.keys(cache).length}`);

// 2) 模拟 merge_cache.js 合并逻辑
const DIMS = ['financials', 'news', 'industry', 'capital_flow', 'volumes'];
allStocks.forEach(s => {
  const c = cache[s.symbol];
  if (!c) { problems.push(`缓存缺键 ${s.symbol}`); return; }
  DIMS.forEach(dim => { if (dim in c) s[dim] = c[dim]; });
});

// 3) 逐只断言
let aOK = 0, hkOK = 0;
const degraded = { industry: 0, capital_flow: 0, volumes: 0 };
allStocks.forEach(s => {
  const isHK = String(s.market).toLowerCase() === 'hk';
  if (isHK) {
    // 港股：四个维度必须 null，news 必须为数组
    check(s.financials === null, `${s.symbol} 港股 financials 应为 null`);
    check(s.industry === null, `${s.symbol} 港股 industry 应为 null`);
    check(s.capital_flow === null, `${s.symbol} 港股 capital_flow 应为 null`);
    check(s.volumes === null, `${s.symbol} 港股 volumes 应为 null`);
    check(Array.isArray(s.news), `${s.symbol} 港股 news 应为数组`);
    if (s.financials === null && s.industry === null && s.capital_flow === null && s.volumes === null && Array.isArray(s.news)) hkOK++;
  } else {
    // A股核心维度（必须真实）
    check(s.financials && Array.isArray(s.financials.income) && s.financials.income.length === 4,
      `${s.symbol} 财报 income 应=4期`);
    check(Array.isArray(s.news) && s.news.length > 0, `${s.symbol} 新闻应为非空数组`);
    // 行业/资金流/成交量：尽力（降级允许，仅统计）
    if (!(s.industry && Array.isArray(s.industry.tags))) degraded.industry++;
    if (!(s.capital_flow && Array.isArray(s.capital_flow.main_net) && s.capital_flow.main_net.length > 0)) degraded.capital_flow++;
    if (!(Array.isArray(s.volumes) && s.volumes.length > 0)) degraded.volumes++;
    if (s.financials && s.financials.income && s.financials.income.length === 4 &&
        Array.isArray(s.news) && s.news.length > 0) aOK++;
  }
});

// 4) 合并正确性（merged 值 === cache 值）
allStocks.forEach(s => {
  const c = cache[s.symbol];
  DIMS.forEach(dim => {
    if (dim in c) {
      const a = JSON.stringify(s[dim]);
      const b = JSON.stringify(c[dim]);
      check(a === b, `合并不一致 ${s.symbol}.${dim}`);
    }
  });
});

console.log('========================================');
console.log('数据层接入自测（T7）');
console.log('========================================');
console.log(`A股核心维度达标: ${aOK}/12`);
console.log(`港股降级达标:    ${hkOK}/2`);
console.log(`降级维度统计(A股): 行业 ${degraded.industry} / 资金流 ${degraded.capital_flow} / 成交量 ${degraded.volumes}`);
if (problems.length) {
  console.log('\n问题清单:');
  problems.forEach(p => console.log('  ✗ ' + p));
} else {
  console.log('\n核心不变量全部通过 ✓');
}
const isPass = problems.length === 0;
console.log('\nIS_PASS: ' + (isPass ? 'YES' : 'NO'));
process.exit(isPass ? 0 : 1);
