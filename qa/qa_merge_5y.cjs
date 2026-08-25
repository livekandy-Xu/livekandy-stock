// 回归验证：state.js 的 mergeFullData + mergeLiveFinancials 合并顺序与按年 union 逻辑。
// 用「真实函数代码」（从 state.js 提取）注入桩后运行，模拟：
//   - 场景A：localStorage 陈旧 3 年 + live 文件 5 年  → 期望结果 5 年（补齐缺失年份）
//   - 场景B：localStorage 5 年 + live 5 年            → 期望 5 年（不丢年份）
//   - 场景C：localStorage 空 + live 5 年              → 期望 5 年（整块兜底）
//   - 场景D（反面）：旧逻辑只整块补（缺失时才补）且顺序颠倒 → 应被新逻辑修正
const fs = require('fs');
const src = fs.readFileSync(__dirname + '/../js/state.js', 'utf8');
const start = src.indexOf('function mergeFullData');
const end = src.indexOf('// 离线兜底：把 fetch_analyst_forecast.py');
if (start < 0 || end < 0) { console.error('FAIL: 找不到函数区间'); process.exit(1); }
const code = src.slice(start, end);

function yearsOf(af) {
  return Object.keys(af || {}).filter(y => /^\d{4}$/.test(y)).sort();
}

function runScenario(name, localAF, liveAF) {
  const allStocks = [{ symbol: '002594.SZ', annual_financials: undefined }];
  const LIVE_FINANCIALS = { bySymbol: { '002594.SZ': { annual_financials: liveAF } } };
  function loadFullDataMap() {
    return localAF ? { '002594.SZ': { annual_financials: localAF } } : {};
  }
  const factory = new Function('allStocks', 'LIVE_FINANCIALS', 'loadFullDataMap',
    code + '\n return { mergeFullData, mergeLiveFinancials };');
  const { mergeFullData, mergeLiveFinancials } = factory(allStocks, LIVE_FINANCIALS, loadFullDataMap);
  // 模拟 bootstrap 调用顺序（修复后）：先 mergeFullData 再 mergeLiveFinancials
  mergeFullData();
  mergeLiveFinancials();
  const byd = allStocks[0];
  const yrs = yearsOf(byd.annual_financials);
  console.log(`[${name}] 合并后年份:`, yrs, '=>', yrs.length, '年');
  return yrs.length;
}

const live5 = {
  '2021': { revenue: 1, profit: 1 }, '2022': { revenue: 2, profit: 2 },
  '2023': { revenue: 3, profit: 3 }, '2024': { revenue: 4, profit: 4 },
  '2025': { revenue: 5, profit: 5 }
};
const stale3 = {
  '2023': { revenue: 3, profit: 3 }, '2024': { revenue: 4, profit: 4 }, '2025': { revenue: 5, profit: 5 }
};
const stale3b = { // 另一种陈旧：只 2022-2024
  '2022': { revenue: 2, profit: 2 }, '2023': { revenue: 3, profit: 3 }, '2024': { revenue: 4, profit: 4 }
};

let pass = true;
const a = runScenario('A: localStorage3年 + live5年', stale3, live5);
pass = pass && a === 5;
const b = runScenario('B: localStorage5年 + live5年', JSON.parse(JSON.stringify(live5)), live5);
pass = pass && b === 5;
const c = runScenario('C: localStorage空 + live5年', null, live5);
pass = pass && c === 5;
const d = runScenario('D: localStorage3年(2022-24) + live5年', stale3b, live5);
pass = pass && d === 5;

console.log(pass ? 'QA_MERGE_5Y PASS (4/4 场景均达到5年)' : 'QA_MERGE_5Y FAIL');
process.exit(pass ? 0 : 1);
