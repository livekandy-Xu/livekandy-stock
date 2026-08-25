// QA: detail.js 日期校验修复验证
// 目标：复现"RangeError: Invalid time value"崩溃场景（price_history.dates 含空串/None/非法格式），
// 确认 calcSignalWinRate / calcArrivalRatio 不再抛错，且对非法数据返回中性结果。
// 方法：Node vm 沙箱加载 js/detail.js（仅函数声明，无顶层 DOM 副作用），直接调用两个纯函数。
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const code = fs.readFileSync(path.join(ROOT, 'js/detail.js'), 'utf8');

const sandbox = {
  window: {}, document: { getElementById: () => null, createElement: () => ({ style: {}, setAttribute(){}, appendChild(){} }),
    addEventListener(){}, head: { appendChild(){} }, body: { appendChild(){} }, documentElement: {} },
  console, setTimeout, clearTimeout, setInterval, clearInterval,
  Math, Date, JSON, Array, Object, String, Number, isNaN, parseInt, parseFloat,
};
sandbox.global = sandbox;
vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: 'js/detail.js' });

const calcSignalWinRate = sandbox.calcSignalWinRate;
const calcArrivalRatio = sandbox.calcArrivalRatio;
if (typeof calcSignalWinRate !== 'function' || typeof calcArrivalRatio !== 'function') {
  console.error('FAIL: 函数未定义（detail.js 未正确加载）'); process.exit(1);
}

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? ' :: ' + extra : '')); }
}

function mkStock(dates, closes, opts) {
  opts = opts || {};
  return {
    buy_price: opts.buy_price != null ? opts.buy_price : 10,
    sell_price: opts.sell_price != null ? opts.sell_price : 20,
    price_history: { dates, closes, highs: closes.slice(), lows: closes.slice(), raw_closes: closes.slice() },
  };
}

// 正常数据基准（不应崩溃且给出数值结果）
const goodDates = ['2024-01-01','2024-01-02','2024-01-03','2024-01-04','2024-01-05'];
const goodCloses = [12,11,9,10,21];
let threw = false, r;
try { r = calcSignalWinRate(mkStock(goodDates, goodCloses), 180); } catch(e){ threw = true; console.log('   throw:', e.message); }
check('正常数据: calcSignalWinRate 不抛错', !threw, threw && 'threw');
check('正常数据: 返回 signals 数值', r && typeof r.signals === 'number');

threw = false;
try { r = calcArrivalRatio(mkStock(goodDates, goodCloses), 180); } catch(e){ threw = true; console.log('   throw:', e.message); }
check('正常数据: calcArrivalRatio 不抛错', !threw, threw && 'threw');

// 崩溃场景复现 —— 原版在这些输入上会抛 RangeError
const crashCases = [
  { name: '空 dates []', dates: [], closes: [] },
  { name: '末位空串 [...,""]', dates: ['2024-01-01','2024-01-02',''], closes: [12,11,10] },
  { name: '末位 None 字符串', dates: ['2024-01-01','None'], closes: [12,11] },
  { name: '末位 NaN 字符串', dates: ['2024-01-01','NaN'], closes: [12,11] },
  { name: '全非法', dates: ['', 'None', 'NaN'], closes: [12,11,10] },
  { name: '含 null 末位', dates: ['2024-01-01', null], closes: [12,11] },
  { name: '含非法中段 (Number)', dates: [20240101, '2024-01-02', 'bad'], closes: [12,11,10] },
];

for (const c of crashCases) {
  threw = false;
  try { r = calcSignalWinRate(mkStock(c.dates, c.closes), 180); }
  catch(e){ threw = true; console.log('   [' + c.name + '] throw:', e.message); }
  check('CRASH-GUARD calcSignalWinRate [' + c.name + ']', !threw);
  if (!threw) check('  -> 中性返回 signals 数值 [' + c.name + ']', r && typeof r.signals === 'number', JSON.stringify(r));

  threw = false;
  try { r = calcArrivalRatio(mkStock(c.dates, c.closes), 180); }
  catch(e){ threw = true; console.log('   [' + c.name + '] throw:', e.message); }
  check('CRASH-GUARD calcArrivalRatio [' + c.name + ']', !threw);
  if (!threw) check('  -> 中性返回 buyPct 数值 [' + c.name + ']', r && typeof r.buyPct === 'number', JSON.stringify(r));
}

// 混合数据：非法项被跳过，仅有效日期参与计算（不崩溃且给出合理结果）
const mixed = ['bad', '2024-01-01', '', '2024-01-02', 'None', '2024-01-03'];
const mixedCloses = [99, 12, 99, 9, 99, 21];
threw = false;
try { r = calcSignalWinRate(mkStock(mixed, mixedCloses), 180); } catch(e){ threw = true; console.log('   throw:', e.message); }
check('混合非法数据: calcSignalWinRate 跳过非法项不崩溃', !threw);
threw = false;
try { r = calcArrivalRatio(mkStock(mixed, mixedCloses), 180); } catch(e){ threw = true; console.log('   throw:', e.message); }
check('混合非法数据: calcArrivalRatio 跳过非法项不崩溃', !threw);

// 灵敏度反向验证：若直接裸调用 new Date(todayStr).toISOString() 在空末位上必抛（证明确实命中根因）
threw = false;
try { const d = new Date(['2024-01-01',''][1]); d.toISOString(); } catch(e){ threw = true; }
check('反向验证: 原根因(空末位 toISOString)确会抛错', threw);

console.log('\n==== QA RESULT: PASS=' + pass + ' FAIL=' + fail + ' ====');
process.exit(fail === 0 ? 0 : 1);
