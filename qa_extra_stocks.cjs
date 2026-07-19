// QA: 验证 extra_stocks.js 为 600585/600036 补齐了全量真实数据（行情+K线+分红+财报六关）。
// 运行: node qa_extra_stocks.cjs
const fs = require('fs');
const vm = require('vm');
const path = require('path');

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name); }
}

const sandbox = { window: {}, console, JSON, Math, Date };
vm.createContext(sandbox);
const code = fs.readFileSync(path.join(__dirname, 'extra_stocks.js'), 'utf-8');
vm.runInContext(code, sandbox);
const EX = sandbox.window.EXTRA_STOCKS;

check('EXTRA_STOCKS 已定义且为数组(长度2)', Array.isArray(EX) && EX.length === 2);

const by585 = EX.find(s => s.symbol === '600585.SH');
const by036 = EX.find(s => s.symbol === '600036.SH');
check('含 600585.SH 海螺水泥', !!by585);
check('含 600036.SH 招商银行', !!by036);

check('600585 有完整行情(价格>0)', by585 && by585.current_price > 0);
check('600585 K线≥1000根', by585 && by585.price_history && by585.price_history.dates.length >= 1000);
check('600585 分红≥1条', by585 && by585.dividends.length >= 1);
check('600585 财报含 2023/2024/2025', by585 && by585.annual_financials &&
  by585.annual_financials['2023'] && by585.annual_financials['2024'] && by585.annual_financials['2025']);
check('600585 财报为亿元级(revenue>0)', by585 && by585.annual_financials['2025'].revenue > 0);
check('600585 sixgate 含 roe/gross_margin', by585 && by585.sixgate &&
  by585.sixgate.roe != null && by585.sixgate.gross_margin != null);
check('600585 非金融股(is_financial=false)', by585 && by585.is_financial === false);
check('600585 has_full_data=true', by585 && by585.has_full_data === true);

check('600036 为金融股(is_financial=true)', by036 && by036.is_financial === true);
check('600036 K线≥1000根', by036 && by036.price_history && by036.price_history.dates.length >= 1000);
check('600036 财报含 2023/2024/2025', by036 && by036.annual_financials &&
  by036.annual_financials['2023'] && by036.annual_financials['2024'] && by036.annual_financials['2025']);
check('600036 sixgate 含 roe', by036 && by036.sixgate && by036.sixgate.roe != null);

console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
