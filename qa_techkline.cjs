// 技术面 K 线引擎 · 纯逻辑 QA（Node，不依赖 DOM）
// 覆盖：蜡烛构建 / MA / BOLL / MACD / RSI / KDJ / 多空排列 / 形态检测 / 筹码 / 周期聚合
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = __dirname;
let pass = 0, fail = 0;
const fails = [];
function check(name, cond, extra) {
  if (cond) { pass++; }
  else { fail++; fails.push(name + (extra !== undefined ? ' → ' + JSON.stringify(extra) : '')); }
}

// 加载真实数据脚本，捕获 REAL_STOCK_DATA
function loadRealData() {
  const code = fs.readFileSync(path.join(ROOT, 'real_data.js'), 'utf8') +
    '\n;globalThis.REAL_STOCK_DATA = (typeof REAL_STOCK_DATA !== "undefined") ? REAL_STOCK_DATA : null;';
  const sandbox = { console: console };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'real_data.js' });
  return sandbox.REAL_STOCK_DATA;
}
const REAL = loadRealData();
check('real_data 加载', Array.isArray(REAL) && REAL.length > 0, REAL && REAL.length);

// 加载引擎（与 qa_macro 一致：vm 沙箱读取，避免 ESM/CJS 差异）
function loadScript(rel) {
  const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const sandbox = { console: console };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: rel });
  return sandbox;
}
const TK_SB = loadScript('js/techkline.js');
const TK = TK_SB.TK;
check('TK 模块导出', TK && typeof TK.tkBuildCandles === 'function');

// 选一只真实股（分众传媒 / 贵州茅台 优先）
const stock = REAL.find(s => s.symbol === '002027') || REAL.find(s => s.symbol === '600519') || REAL[0];
check('选中测试股', !!stock, stock && stock.symbol);

// ---- 1. 蜡烛构建 ----
const cd = TK.tkBuildCandles(stock);
check('蜡烛数组等长', cd.o.length === cd.c.length && cd.h.length === cd.c.length && cd.l.length === cd.c.length && cd.v.length === cd.c.length && cd.dates.length === cd.c.length, cd.n);
check('蜡烛数量合理', cd.n >= 50, cd.n);
let ohok = true, hlok = true;
for (let i = 0; i < cd.n; i++) {
  const mx = Math.max(cd.o[i], cd.c[i]), mn = Math.min(cd.o[i], cd.c[i]);
  if (cd.h[i] < mx - 1e-6) ohok = false;
  if (cd.l[i] > mn + 1e-6) hlok = false;
}
check('最高价 >= max(开,收)', ohok);
check('最低价 <= min(开,收)', hlok);
check('成交量均为正', cd.v.every(v => v > 0));

// ---- 2. MA（含长周期 MA250） ----
const ma5 = TK.tkMA(cd.c, 5), ma250 = TK.tkMA(cd.c, 250);
check('MA5 前4为null', ma5[0] === null && ma5[3] === null && ma5[4] !== null);
check('MA250 前249为null(索引248)', ma250[248] === null && ma250[249] !== null, ma250[249]);
check('MA 值有限', ma250[cd.n - 1] != null && isFinite(ma250[cd.n - 1]));

// ---- 3. BOLL ----
const boll = TK.tkBOLL(cd.c, 20, 2);
let bollOK = true;
for (let i = 19; i < cd.n; i++) {
  if (!(boll.lower[i] <= boll.mid[i] + 1e-6 && boll.mid[i] <= boll.upper[i] + 1e-6)) bollOK = false;
}
check('BOLL 上>=中>=下', bollOK);

// ---- 4. MACD ----
const macd = TK.tkMACD(cd.c, 12, 26, 9);
check('MACD 三数组等长', macd.dif.length === cd.n && macd.dea.length === cd.n && macd.macd.length === cd.n);
check('MACD 数值有限', isFinite(TK.tkLastVal(macd.dif)) && isFinite(TK.tkLastVal(macd.macd)));

// ---- 5. RSI ----
const rsi = TK.tkRSI(cd.c, 14);
check('RSI 长度匹配', rsi.length === cd.n);
let rsiRange = true;
rsi.forEach(v => { if (v != null && (v < 0 || v > 100)) rsiRange = false; });
check('RSI ∈ [0,100]', rsiRange);

// ---- 6. KDJ ----
const kdj = TK.tkKDJ(cd.o, cd.h, cd.l, cd.c, 9, 3, 3);
check('KDJ 三数组等长', kdj.k.length === cd.n && kdj.d.length === cd.n && kdj.j.length === cd.n);
check('KDJ 含数值', TK.tkLastVal(kdj.k) != null);

// ---- 7. 多空排列判定 ----
const arrBull = TK.tkArrangement({ ma5: 12, ma10: 11, ma20: 10, ma60: 9, ma120: 8, ma250: 7 });
const arrBear = TK.tkArrangement({ ma5: 7, ma10: 8, ma20: 9, ma60: 10, ma120: 11, ma250: 12 });
const arrFlat = TK.tkArrangement({ ma5: 10, ma10: 10.5, ma20: 10, ma60: 9, ma120: 8, ma250: 7 });
check('多头排列识别', arrBull.kind === '多头', arrBull);
check('空头排列识别', arrBear.kind === '空头', arrBear);
check('交织识别', arrFlat.kind === '交织', arrFlat);
check('样本不足→交织', TK.tkArrangement({ ma5: 1, ma10: null, ma20: 1, ma60: 1, ma120: 1, ma250: 1 }).kind === '交织');

// ---- 8. 形态检测（构造金叉/死叉序列） ----
const up = [10, 10, 10.2, 10.5, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
const down = up.concat([19, 17, 15, 13, 11, 9, 8, 7, 6, 5, 4]);
const m2 = TK.tkMACD(down, 12, 26, 9);
const pats = TK.tkDetectPatterns({ n: down.length, c: down, h: down, l: down }, m2, null);
check('形态检测返回数组', Array.isArray(pats));
check('检测到金叉或死叉', pats.some(p => p.label.indexOf('金叉') >= 0) && pats.some(p => p.label.indexOf('死叉') >= 0), pats.map(p => p.label));

// ---- 9. 筹码分布 ----
const curPrice = cd.c[cd.n - 1];
const chip = TK.tkChip(cd, curPrice, 120);
check('筹码 profitPct ∈ [0,100]', chip.profitPct >= 0 && chip.profitPct <= 100, chip.profitPct);
check('筹码 trappedPct = 100 - profitPct', Math.abs(chip.trappedPct + chip.profitPct - 100) < 0.2, chip);
check('平均成本有限', isFinite(chip.avgCost));
check('分布档位=40', chip.distribution.length === 40);
const pctSum = chip.distribution.reduce((a, d) => a + d.pct, 0);
check('分布占比和≈100', Math.abs(pctSum - 100) < 0.5, pctSum);

// ---- 10. 周期聚合 ----
const wk = TK.tkAggregate(cd, 'week');
const mo = TK.tkAggregate(cd, 'month');
const dy = TK.tkAggregate(cd, 'day');
check('日线聚合保持数量', dy.n === cd.n);
check('周线聚合数量减少', wk.n < cd.n && wk.n > 0, wk.n);
check('月线聚合数量减少', mo.n < cd.n && mo.n > 0, mo.n);
check('聚合后数组等长', wk.o.length === wk.c.length && wk.h.length === wk.c.length && wk.l.length === wk.c.length && wk.v.length === wk.c.length);
check('聚合后 high>=low', wk.h.every((h, i) => h >= wk.l[i]));

// ---- 11. 关键价位 ----
const key = TK.tkKeyLevels(cd, Math.max(0, cd.n - 60), 60);
check('近高 >= 近低', key.hi >= key.lo, key);

// ---- 12. 无数据合成路径 ----
const synth = TK.tkBuildCandles({ symbol: 'TEST', current_price: 25 });
check('合成蜡烛 n=420', synth.n === 420, synth.n);
check('合成末值≈current_price', Math.abs(synth.c[synth.n - 1] - 25) < 0.5, synth.c[synth.n - 1]);

// ---- 输出 ----
console.log('\n技术面 K线引擎 QA：通过 ' + pass + ' / 失败 ' + fail);
if (fail) { console.log('失败项：'); fails.forEach(f => console.log('  ✗ ' + f)); process.exit(1); }
else console.log('全部通过 ✓');
