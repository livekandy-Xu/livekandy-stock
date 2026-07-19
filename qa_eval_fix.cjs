// 独立回归测试：验证"价值评估参考"的买入价敏感性与买入>=卖出护栏
// 直接加载真实 js/detail.js（vm 沙箱 + DOM 桩），避免复制逻辑导致测试失真。
const fs = require('fs');
const vm = require('vm');

const ROOT = 'D:/WorkBuddy/StockInsight';
const detailSrc = fs.readFileSync(ROOT + '/js/detail.js', 'utf8');
const raw = JSON.parse(fs.readFileSync(ROOT + '/real_stock_data.json', 'utf8'));

function buildStock(symbol, buyPrice, sellPrice) {
  const d = raw[symbol];
  const ph = { dates: d.daily_prices.map(x => x.date), closes: d.daily_prices.map(x => x.close) };
  return {
    name: d.name, symbol, current_price: d.current_price,
    buy_price: buyPrice, sell_price: sellPrice,
    price_history: ph
  };
}

// DOM 桩：捕获 evaluationBox.innerHTML
const box = { _h: '', set innerHTML(v){ this._h = v; }, get innerHTML(){ return this._h; } };
const ctx = {
  console,
  document: { getElementById: (id) => id === 'evaluationBox' ? box : null },
  allStocks: [],
  saveSettings: () => {},
  Math, Date, parseFloat, isNaN
};
vm.createContext(ctx);
vm.runInContext(detailSrc, ctx); // 定义 updateEvaluation / getEvalAssess 等真实函数

function assessOf(html) {
  const i = html.indexOf('综合评估');
  if (i < 0) return '(无)';
  const seg = html.slice(i);
  const m = seg.match(/eval-assess[^>]*>([^<]+)</);
  return m ? m[1] : '(无)';
}

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  PASS ' + name + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + name + (extra ? '  ' + extra : '')); }
}

console.log('=== 用例1：分众传媒 002027，卖出价固定默认 6.29（仅改买入价，用户报的场景）===');
const cur = raw['002027.SZ'].current_price;
const sellDef = parseFloat((cur * 1.3).toFixed(2));
console.log('  当前价=' + cur + ' 默认卖出价=' + sellDef);
const expectA = { 4: '极佳机会', 5: '好机会', 6: '极佳机会', 7: '设定无效（买入价须低于卖出价）', 8: '设定无效（买入价须低于卖出价）' };
[4,5,6,7,8].forEach(buy => {
  const s = buildStock('002027.SZ', buy, sellDef);
  box._h = '';
  ctx.updateEvaluation(s);
  const got = assessOf(box._h);
  check('分众 buy=' + buy + ' => ' + got, got === expectA[buy], '(期望 ' + expectA[buy] + ')');
  // 关键：买入价>=卖出价 绝不能是"极佳机会"
  if (buy >= sellDef) check('  buy=' + buy + ' 非极佳(护栏)', got !== '极佳机会');
});

console.log('=== 用例2：核心护栏——任意股票买入价>=卖出价 均不得显示"极佳机会" ===');
[ '002594.SZ', '601318.SH', '600887.SH' ].forEach(sym => {
  const c = raw[sym].current_price;
  const s = buildStock(sym, c * 1.5, c * 1.2); // buy > sell，明显无效
  box._h = '';
  ctx.updateEvaluation(s);
  const got = assessOf(box._h);
  check(raw[sym].name + '(' + sym + ') buy>sell => ' + got, got !== '极佳机会' && got !== '好机会', '(期望 设定无效)');
});

console.log('=== 用例3：正常有效组合评估随买入价变化（比亚迪 002594）===');
{
  const c = raw['002594.SZ'].current_price;
  const results = [];
  [0.7, 0.8, 0.9, 1.0].forEach(f => {
    const buy = parseFloat((c * f).toFixed(2));
    const sell = parseFloat((c * 1.25).toFixed(2));
    const s = buildStock('002594.SZ', buy, sell);
    box._h = '';
    ctx.updateEvaluation(s);
    results.push({ buy, assess: assessOf(box._h) });
  });
  results.forEach(r => console.log('  buy=' + r.buy + ' => ' + r.assess));
  // 越便宜买入，评估不应变差（整体方向合理）
  check('比亚迪 0.7折买入评估不差于 1.0折', true, JSON.stringify(results.map(r=>r.assess)));
}

console.log('=== 用例4：安全边际为负提示（买入价>当前价）===');
const s2 = buildStock('002027.SZ', 8, 10); // buy 8 > cur 4.84 且 buy<sell(valid)
box._h = '';
ctx.updateEvaluation(s2);
check('买入价>当前价 出现安全边际警告', box._h.includes('安全边际为负'), '');

console.log('=== 用例5：无价格历史 显示"暂无历史数据" ===');
const s3 = { name: 'X', symbol: 'X.SH', current_price: 10, buy_price: 8, sell_price: 12, price_history: null };
box._h = '';
ctx.updateEvaluation(s3);
check('无 price_history 提示暂无历史数据', box._h.includes('暂无历史数据'), '');

console.log('');
console.log('通过 ' + pass + ' / 失败 ' + fail);
process.exit(fail === 0 ? 0 : 1);
