// 端到端证明：真实 state.js 合并逻辑 + 真实 panels_tech.js::renderTechPriceFundChart
// 复现用户场景：localStorage 陈旧 3 年 + live 文件 5 年 → 渲染价格vs营收图应显示 5 年（非 3 年）。
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

// —— 1) 提取真实 mergeFullData + mergeLiveFinancials —— //
const ssrc = fs.readFileSync(path.join(ROOT, 'js', 'state.js'), 'utf8');
const sstart = ssrc.indexOf('function mergeFullData');
const send = ssrc.indexOf('// 离线兜底：把 fetch_analyst_forecast.py');
const scode = ssrc.slice(sstart, send);

// —— 2) 加载真实 panels_tech.js（桩掉注册/全局） —— //
global.registerDetailTab = function () {};
global.tipAttr = function (s) { return String(s).replace(/"/g, '&quot;'); };
global.STOCK_LISTING = undefined;
const tsrc = fs.readFileSync(path.join(ROOT, 'js', 'panels_tech.js'), 'utf8');
const tFactory = new Function(tsrc + '\n return { renderTechPriceFundChart };');
const { renderTechPriceFundChart } = tFactory();

// —— 3) 构造复现场景 —— //
const live5 = {
  '2021': { revenue: 2161.42, profit: 30.45 }, '2022': { revenue: 4240.61, profit: 166.22 },
  '2023': { revenue: 6023.15, profit: 300.41 }, '2024': { revenue: 7771.02, profit: 402.54 },
  '2025': { revenue: 8039.65, profit: 326.19 }
};
const stale3 = { // 模拟旧污染服务器落盘的 3 年（缺 2021/2022）
  '2023': { revenue: 6023.15, profit: 300.41 }, '2024': { revenue: 7771.02, profit: 402.54 },
  '2025': { revenue: 8039.65, profit: 326.19 }
};

const allStocks = [{
  symbol: '002594.SZ', currency: '¥', name: '比亚迪',
  annual_financials: undefined,
  price_history: {
    dates: ['2021-06-30', '2022-06-30', '2023-06-30', '2024-06-30', '2025-06-30'],
    closes: [250, 280, 260, 300, 320]
  }
}];
const LIVE_FINANCIALS = { bySymbol: { '002594.SZ': { annual_financials: live5 } } };
function loadFullDataMap() { return { '002594.SZ': { annual_financials: stale3 } }; }

const { mergeFullData, mergeLiveFinancials } = new Function(
  'allStocks', 'LIVE_FINANCIALS', 'loadFullDataMap',
  scode + '\n return { mergeFullData, mergeLiveFinancials };'
)(allStocks, LIVE_FINANCIALS, loadFullDataMap);

// —— 4) 跑真实 bootstrap 合并顺序（修复后） —— //
mergeFullData();
mergeLiveFinancials();
const byd = allStocks[0];
const mergedYears = Object.keys(byd.annual_financials).filter(y => /^\d{4}$/.test(y)).sort();
console.log('[合并后] annual_financials 年份:', mergedYears, '=>', mergedYears.length, '年');

// —— 5) 真实渲染 —— //
const html = renderTechPriceFundChart(byd);
const yearLabels = (html.match(/tpf-xl[^>]*>(\d{4})</g) || []).map(x => x.replace(/.*>(\d{4})<.*/, '$1'));
const isPlaceholder = html.indexOf('年报财务数据缺失') >= 0;
console.log('[渲染] 年度标签:', yearLabels, '=>', yearLabels.length, '年 | placeholder?', isPlaceholder);

const ok = mergedYears.length === 5 && yearLabels.length === 5 && !isPlaceholder;
console.log(ok ? 'E2E_PRICE_FUND_5Y PASS' : 'E2E_PRICE_FUND_5Y FAIL');
process.exit(ok ? 0 : 1);
