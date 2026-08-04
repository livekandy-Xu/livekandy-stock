// 价值评估参考窗口化 QA（jsdom 运行时）
// 目标：验证 calcSignalWinRate 已按窗口裁剪信号计数 + 新增卖出信号/成功到达/平均恢复。
// 用户原报告：把比亚迪买入价设 57.77,4 个窗口全是 7 次,完全一致。
// 修复后应当：4 个窗口信号数互不相同；且 6 月窗口在历史不算很长的股票上可能为 0。
// 运行：node qa/qa_eval_signals.cjs
const fs = require('fs');
const path = require('path');
const JSDOM = require(path.join(path.resolve(__dirname, '..'), 'node_modules', 'jsdom')).JSDOM;

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

const SCRIPTS = [
  'real_data.js', 'js/state.js', 'js/detail.js'
];

const dom = new JSDOM(
  '<!DOCTYPE html><html><body><div id="evaluationBox"></div></body></html>',
  { runScripts: 'outside-only', url: 'http://localhost/' }
);
const win = dom.window;
win.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) });

// calcSignalWinRate 是 detail.js 内的 const-less 函数,顶层会被 vm 隐式全局
const code = `globalThis.registerDetailTab = function(){};\n` +
  SCRIPTS.map(read).join('\n;\n') + `
;globalThis.__csr = (typeof calcSignalWinRate === 'function') ? calcSignalWinRate : null;
globalThis.__ue = (typeof updateEvaluation === 'function') ? updateEvaluation : null;
globalThis.__car = (typeof calcArrivalRatio === 'function') ? calcArrivalRatio : null;
`;
try { win.eval(code); } catch (e) { console.error('EVAL FAIL: ' + e.stack); process.exit(1); }

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; }
  else { fail++; console.log('FAIL ' + name + (extra ? '  >> ' + extra : '')); }
}

if (!win.__csr) { console.error('calcSignalWinRate 未暴露'); process.exit(1); }

// ---- 构造 1100 个交易日（≈ 3 年）确定价格历史 ----
function genDates(n, y, m, d) {
  const out = []; let cur = new Date(y, m - 1, d);
  for (let i = 0; i < n; i++) {
    const yy = cur.getFullYear();
    const mm = String(cur.getMonth() + 1).padStart(2, '0');
    const dd = String(cur.getDate()).padStart(2, '0');
    out.push(yy + '-' + mm + '-' + dd);
    cur.setDate(cur.getDate() + 1);
  }
  return out;
}
const dates = genDates(1100, 2022, 1, 1);

// 确定性价格曲线：前 365 天在 100 上方波动,中段 365-730 跌到 50-60 区间,后段 730-1100 在 60-90 区间
const closes = [];
for (let i = 0; i < 1100; i++) {
  if (i < 365) closes.push(100 + (i % 7) - 3);  // 97..103, 不跌破 60
  else if (i < 730) closes.push(55 + (i % 11) - 4);  // 51..62, 跌穿 60
  else closes.push(70 + (i % 13) - 6);  // 64..77
}

const stock = {
  symbol: 'TEST', name: '测试股', currency: '¥',
  current_price: closes[closes.length - 1],
  buy_price: 60, sell_price: 90,
  price_history: { dates, closes }
};

// === 1. 基础返回字段 ===
const r180 = win.__csr(stock, 180);
ok('返回 signals 字段', typeof r180.signals === 'number', JSON.stringify(r180));
ok('返回 sellSignals 字段', typeof r180.sellSignals === 'number');
ok('返回 wins 字段', typeof r180.wins === 'number');
ok('返回 winRate 字段', typeof r180.winRate === 'number');
ok('返回 avgRecoveryDays 字段', typeof r180.avgRecoveryDays === 'number');
ok('返回 recoverySamples 字段', typeof r180.recoverySamples === 'number');

// === 2. 窗口化裁剪：4 窗口结果应互不相同 ===
const r365 = win.__csr(stock, 365);
const r730 = win.__csr(stock, 730);
const r1095 = win.__csr(stock, 1095);
console.log(`  6m=${r180.signals} 1y=${r365.signals} 2y=${r730.signals} 3y=${r1095.signals}`);
console.log(`  6m.sell=${r180.sellSignals} 1y.sell=${r365.sellSignals} 2y.sell=${r730.sellSignals} 3y.sell=${r1095.sellSignals}`);

ok('4 窗口买入信号数非全相等', !(r180.signals === r365.signals && r365.signals === r730.signals && r730.signals === r1095.signals),
   `${r180.signals},${r365.signals},${r730.signals},${r1095.signals}`);
ok('6m 窗口买入信号 < 1y 窗口', r180.signals <= r365.signals,
   `6m=${r180.signals} 1y=${r365.signals}`);
ok('1y 窗口买入信号 <= 2y 窗口', r365.signals <= r730.signals);
ok('2y 窗口买入信号 <= 3y 窗口', r730.signals <= r1095.signals);

// === 3. 卖出信号：我们的曲线卖价 90 始终未到,3 年窗口应都为 0 ===
ok('3y 窗口卖出信号 = 0 (价格始终 < 90)', r1095.sellSignals === 0);
ok('3y 窗口成功到达 = 0', r1095.wins === 0);
ok('3y 窗口平均恢复 = -1 (无成功案例)', r1095.avgRecoveryDays === -1);

// === 4. 极端不变量：信号数为 0 时,胜率 = 0,平均恢复 = -1 ===
ok('无信号时 winRate = 0', r1095.winRate === 0);

// === 5. 还原用户报告：BYD-style 数据,买价 57.77,4 窗口不应全等 ===
//     模拟一个 2.5 年数据,3 年窗口覆盖 100% 历史
const bydDates = genDates(900, 2022, 1, 1); // 2.5y
const bydCloses = [];
for (let i = 0; i < 900; i++) {
  // 模拟反复跌穿 57.77,3 年内累计约 6-10 次
  if (i < 300) bydCloses.push(80 + (i % 5));
  else if (i < 600) bydCloses.push(50 + (i % 7) - 3);  // 47..53, 跌穿 57.77
  else bydCloses.push(70 + (i % 9) - 4);  // 66..75
}
const byd = {
  symbol: '002594', name: '比亚迪', currency: '¥',
  current_price: bydCloses[bydCloses.length - 1],
  buy_price: 57.77, sell_price: 99.97,
  price_history: { dates: bydDates, closes: bydCloses }
};
const byd180 = win.__csr(byd, 180);
const byd365 = win.__csr(byd, 365);
const byd730 = win.__csr(byd, 730);
const byd1095 = win.__csr(byd, 1095);
console.log(`  BYD 6m=${byd180.signals} 1y=${byd365.signals} 2y=${byd730.signals} 3y=${byd1095.signals}`);
ok('BYD 4 窗口不全等', !(byd180.signals === byd365.signals && byd365.signals === byd730.signals && byd730.signals === byd1095.signals),
   `${byd180.signals},${byd365.signals},${byd730.signals},${byd1095.signals}`);
// 6m 窗口（约 180 日）应只看到最近的低位段;不应是 3y 窗口的全量计数
ok('BYD 6m 信号数 <= 3y 信号数', byd180.signals <= byd1095.signals,
   `6m=${byd180.signals} 3y=${byd1095.signals}`);

// === 6. 边界：缺数据 / 缺价 ===
const noHistory = { symbol: 'X', buy_price: 10, sell_price: 20 };
const r0 = win.__csr(noHistory, 365);
ok('无历史数据时 signals = 0', r0.signals === 0);

const noBuy = { symbol: 'X', buy_price: 0, sell_price: 20, price_history: stock.price_history };
const r1 = win.__csr(noBuy, 365);
ok('无买入价时 signals = 0', r1.signals === 0);

const inverted = { symbol: 'X', buy_price: 100, sell_price: 50, price_history: stock.price_history };
const r2 = win.__csr(inverted, 365);
ok('买价 > 卖价时 signals = 0', r2.signals === 0);

// === 7. 简单曲线校验：单次跌穿→再涨破,应正确配对 ===
//     价格序列: 100,80(穿 60),50,60(穿 60?已下),80(穿 60 反弹),100(穿 90)
//     简化：[100, 50, 50, 50, 50, 80, 100] （索引 0..6, 全在 1y 窗口内）
const tinyDates = genDates(7, 2025, 1, 1);
const tinyCloses = [100, 50, 50, 50, 50, 80, 100];
const tiny = {
  symbol: 'TINY', name: '小', currency: '¥',
  current_price: 100, buy_price: 60, sell_price: 90,
  price_history: { dates: tinyDates, closes: tinyCloses }
};
const tr = win.__csr(tiny, 365);
ok('小曲线 6m 窗口下穿一次', tr.signals === 1, `signals=${tr.signals}`);
ok('小曲线 6m 窗口上破一次', tr.sellSignals === 1, `sellSignals=${tr.sellSignals}`);
ok('小曲线 6m 窗口成功到达一次', tr.wins === 1, `wins=${tr.wins}`);
// 从 索引 1（穿 60）到 索引 6（穿 90）= 5 天
ok('小曲线 6m 平均恢复 = 5天', tr.avgRecoveryDays === 5, `avg=${tr.avgRecoveryDays}`);

// === 8. updateEvaluation 渲染：表头应含「卖出信号」+ 不含「期望收益」+ 不含「离屏」 ===
if (typeof win.__ue === 'function') {
  win.__ue(stock);
  const html = win.document.getElementById('evaluationBox').innerHTML;
  ok('表头含「卖出信号」', html.indexOf('卖出信号') >= 0);
  ok('表头仍含「买入信号」', html.indexOf('买入信号') >= 0);
  ok('表头仍含「成功到达」', html.indexOf('成功到达') >= 0);
  ok('表头仍含「胜率」', html.indexOf('胜率') >= 0);
  ok('表头仍含「平均恢复」', html.indexOf('平均恢复') >= 0);
  ok('渲染中 4 窗口买入信号展示', html.match(/\d+次/g) && html.match(/\d+次/g).length >= 4);
}

// === 9. 日内极值回归：收盘价未到买价但最低价到达 → 应计入买入信号（修复 09988 类问题）===
const loDates = genDates(10, 2025, 1, 1);
const loCloses = [100, 95, 99, 96, 97, 98, 99, 100, 101, 102]; // 全部 > 88.88,收盘价不触发
const loLows = [100, 95, 88.65, 96, 97, 98, 99, 100, 101, 102]; // 索引2最低价 88.65 ≤ 88.88
const loStock = {
  symbol: 'LO', name: '低触', currency: '¥',
  current_price: 102, buy_price: 88.88, sell_price: 200,
  price_history: { dates: loDates, closes: loCloses, lows: loLows, highs: loCloses.map(function (c) { return c + 2; }) }
};
const loR = win.__csr(loStock, 365);
ok('收盘价未到但最低价到达 → 计入买入信号', loR.signals === 1, `signals=${loR.signals}`);

// 缺 lows 时回落 closes → 同一场景不应计信号（保护"无 OHLC 用收盘价"的回退）
const loNoLow = {
  symbol: 'LO2', name: '无低', currency: '¥',
  current_price: 102, buy_price: 88.88, sell_price: 200,
  price_history: { dates: loDates, closes: loCloses }
};
const loR2 = win.__csr(loNoLow, 365);
ok('缺 lows 时回落 closes（该场景不计信号）', loR2.signals === 0, `signals=${loR2.signals}`);

// calcArrivalRatio（天数占比）同样应以最低价判断"到达"
const loAr = win.__car(loStock, 365);
ok('天数占比：最低价到达 → 买入天数占比 > 0', loAr.buyPct > 0, `buyPct=${loAr.buyPct}`);

console.log('\n' + pass + ' pass, ' + fail + ' fail');
process.exit(fail > 0 ? 1 : 0);
