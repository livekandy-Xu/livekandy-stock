// 数据完整性回归（vm + 桩）：锁定 2026-07-30 「把完整数据都更新」修复
// 锁定不变量：
//   1) 全部 14 只个股 has_full_data === true（否则 calcHistoryPE 整体返回 null，PE 5y / 历史PE 全空）
//   2) 两只港股(09988.HK / 01810.HK) 六关 sixgate 不再为 null，且 7 个字段齐全（此前 0/0 灰显）
//   3) 全部个股 annual_financials 覆盖 2019–2025（>=7 年，>=5 年达标），每年 revenue/profit 均 > 0
//   4) 两只港股 annual_financials 含 2025（此前缺 2025，仅 6 年）
// 运行：node qa/qa_data_completeness.cjs
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + name); }
  else { fail++; console.log('  \u2717 ' + name + (extra !== undefined ? '  => ' + JSON.stringify(extra) : '')); }
}

// 解析 real_data.js 中的 REAL_STOCK_DATA
const src = read('real_data.js');
const m = src.match(/const REAL_STOCK_DATA\s*=\s*(\[[\s\S]*?\]);\s*$/);
if (!m) { console.error('无法解析 REAL_STOCK_DATA'); process.exit(1); }
const all = JSON.parse(m[1]);
const by = {};
all.forEach(s => { by[s.symbol] = s; });

console.log('--- 1. has_full_data 全员 true（PE 5y / 历史PE 前置条件）---');
let hfdBad = all.filter(s => s.has_full_data !== true).map(s => s.symbol);
check('全部 14 只 has_full_data === true', hfdBad.length === 0, hfdBad);

console.log('--- 2. 港股六关 sixgate 齐全（此前 0/0 灰显）---');
['09988.HK', '01810.HK'].forEach(sym => {
  const sg = by[sym] && by[sym].sixgate;
  const fields = ['gross_margin', 'net_margin', 'revenue_growth', 'profit_growth', 'debt_ratio', 'roe', 'ocf_to_profit', 'fetched_period'];
  const missing = fields.filter(f => sg == null || sg[f] == null);
  check(sym + ' sixgate 7 字段非 null', missing.length === 0, missing);
});

console.log('--- 3. 年度财报覆盖 2019–2025，每年 rev/profit > 0 ---');
let afBad = [];
all.forEach(s => {
  const af = s.annual_financials || {};
  const yrs = Object.keys(af);
  if (yrs.length < 5) afBad.push(s.symbol + ':only' + yrs.length + 'yrs');
  ['2019', '2020', '2021', '2022', '2023', '2024', '2025'].forEach(y => {
    const r = af[y];
    if (!r || !(r.revenue > 0) || !(r.profit > 0)) afBad.push(s.symbol + ':' + y + (r ? '(rev/prof)' : '(missing)'));
  });
});
check('全部个股 2019–2025 完整且 rev/profit>0', afBad.length === 0, afBad.slice(0, 10));

console.log('--- 4. 两只港股含 2025（此前缺）---');
['09988.HK', '01810.HK'].forEach(sym => {
  const af = by[sym].annual_financials || {};
  check(sym + ' 含 2025 财报', !!(af['2025'] && af['2025'].revenue > 0 && af['2025'].profit > 0), af['2025']);
});

console.log('\nRESULT pass=' + pass + ' fail=' + fail);
process.exit(fail === 0 ? 0 : 1);
