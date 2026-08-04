// 5 年 PE 走势图叠加「真实 ROE 走势」测试（vm + 桩）
// 锁定不变量：
//   1) pe_history.js 暴露 getRoeHistory / mapRoeToSeriesIndex / peRoeAxis / renderTechPE5y
//   2) 有 ROE 数据 → 紫色 ROE 折线 + 右轴百分比刻度 + 逐点 data-tip（含年份与 ROE%）+ 最新 ROE 指标
//   3) 无 / 空 ROE 数据 → 降级文案「ROE 走势：暂无数据（数据源未提供）」且不抛错、不画紫线
//   4) 年度→x 轴映射：落在 5 年窗口外的年份被丢弃，窗口内年份定位到该年最后一个月
//   5) 既有逻辑不被破坏：PE 折线（首个 polyline，60 点）、平均 PE 虚线、5 项统计带均保留
//   6) js/roe_history.js 真实产物：结构正确、年份升序、roe 为有限数值（不含伪造占位）
// 运行：node qa/qa_tech_pe_roe_overlay.cjs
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

function tipAttr(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const sandbox = {
  console, tipAttr, Math, Array, Object, JSON, Date, String, Number,
  parseInt, parseFloat, isNaN, isFinite, Map, Set,
  document: undefined,
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

function run(code, label, bridge) {
  try { vm.runInContext(code + (bridge ? '\n;' + bridge : ''), sandbox, { filename: label }); }
  catch (e) { console.error('LOAD FAIL ' + label + ': ' + e.message); process.exit(1); }
}

run(read('js/pe_history.js'), 'js/pe_history.js',
  'globalThis.calcHistoryPE = calcHistoryPE;' +
  'globalThis.renderTechPE5y = renderTechPE5y;' +
  'globalThis.getRoeHistory = getRoeHistory;' +
  'globalThis.mapRoeToSeriesIndex = mapRoeToSeriesIndex;' +
  'globalThis.peRoeAxis = peRoeAxis;' +
  'globalThis.peNiceStep = peNiceStep;');

console.log('--- 1. 接口暴露 ---');
check('renderTechPE5y 为函数', typeof sandbox.renderTechPE5y === 'function');
check('getRoeHistory 为函数', typeof sandbox.getRoeHistory === 'function');
check('mapRoeToSeriesIndex 为函数', typeof sandbox.mapRoeToSeriesIndex === 'function');
check('peRoeAxis 为函数', typeof sandbox.peRoeAxis === 'function');

// ---- 构造 7 年日度价格（价格 10 元恒定），保证月度序列 > 60 ----
const dates = [], closes = [];
for (let i = 0; i < 2500; i++) {
  const d = new Date(2019, 0, 1);
  d.setDate(d.getDate() + i);
  dates.push(d.toISOString().slice(0, 10));
  closes.push(10);
}
function mkStock(symbol) {
  return {
    symbol: symbol,
    has_full_data: true,
    price_history: { dates: dates, closes: closes },
    total_shares_yi: 10,
    annual_financials: { 2019: { profit: 5 }, 2020: { profit: 5 }, 2021: { profit: 6 } },
  };
}
const baseStock = mkStock('X.SH');
const fullSeries = sandbox.calcHistoryPE(baseStock);
const win = fullSeries.slice(-60);
const winYears = Array.from(new Set(win.map((r) => parseInt(r.date.slice(0, 4), 10)))).sort();
console.log('  · 5y 窗口: ' + win[0].date + ' ~ ' + win[win.length - 1].date + '，覆盖年份 ' + winYears.join('/'));
check('月度序列 ≥ 60（构造有效）', fullSeries.length >= 60, fullSeries.length);

// ---- 合成 ROE：取窗口内 5 个年份 + 1 个窗口外年份（应被丢弃）----
const inWindowYears = winYears.slice(0, 5);
const outYear = winYears[0] - 1; // 窗口起点前一年 → 必然在窗口外
const synthRoe = [{ year: outYear, roe: 99.9, roeWeighted: 99.9 }].concat(
  inWindowYears.map((y, i) => ({ year: y, roe: 10 + i * 5.5, roeWeighted: 11 + i * 5.5 }))
);
sandbox.ROE_HISTORY = { meta: { source: 'synthetic' }, bySymbol: { 'X.SH': synthRoe } };

console.log('--- 2. getRoeHistory / 年度→x 映射 ---');
const got = sandbox.getRoeHistory(baseStock);
check('getRoeHistory 返回全部 6 个年度点（升序）',
  got.length === 6 && got[0].year < got[5].year, got.map((r) => r.year));
check('未知 symbol → 空数组', sandbox.getRoeHistory({ symbol: 'NOPE.SZ' }).length === 0);
check('无 symbol → 空数组', sandbox.getRoeHistory({}).length === 0);
const mapped = sandbox.mapRoeToSeriesIndex(win, got);
check('窗口外年份被丢弃（6 → 5 点）', mapped.length === 5, mapped.map((p) => p.year));
check('映射点均落在 0..59 索引内',
  mapped.every((p) => p.i >= 0 && p.i < 60), mapped.map((p) => p.i));
check('映射索引严格递增（按年排序）',
  mapped.every((p, i) => i === 0 || p.i > mapped[i - 1].i), mapped.map((p) => p.i));
check('每个年份定位到该年在窗口内的最后一个月',
  mapped.every((p) => {
    const sameYear = win.map((r, i) => ({ y: parseInt(r.date.slice(0, 4), 10), i }))
      .filter((o) => o.y === p.year);
    return sameYear.length > 0 && sameYear[sameYear.length - 1].i === p.i;
  }));

console.log('--- 3. ROE 右轴刻度 ---');
const ax = sandbox.peRoeAxis([10, 15.5, 21, 26.5, 32]);
check('正值区间以 0 为下界', ax.lo === 0, ax);
check('上界 ≥ 最大值', ax.hi >= 32, ax);
check('刻度数量 2~8 且升序',
  ax.ticks.length >= 2 && ax.ticks.length <= 8 && ax.ticks.every((v, i) => i === 0 || v > ax.ticks[i - 1]), ax.ticks);
const axNeg = sandbox.peRoeAxis([-8, -2, 5]);
check('含负值（亏损年）时下界 < 0 且上界 > 0', axNeg.lo < 0 && axNeg.hi > 0, axNeg);
const axFlat = sandbox.peRoeAxis([7, 7, 7]);
check('全等值不产生 0 跨度（不除零）', axFlat.hi > axFlat.lo && isFinite(axFlat.hi), axFlat);

console.log('--- 4. 有 ROE 数据 → 叠加渲染 ---');
const withRoe = sandbox.renderTechPE5y(baseStock);
check('输出含 svg', /<svg[\s\S]*?<\/svg>/.test(withRoe));
check('含紫色 ROE 折线 stroke="#8E44AD"', /<polyline[^>]*stroke="#8E44AD"/.test(withRoe));
const roePolyPts = (withRoe.match(/<polyline[^>]*stroke="#8E44AD"[^>]*points="([^"]*)"/) ||
  withRoe.match(/<polyline points="([^"]*)"[^>]*stroke="#8E44AD"/) || [])[1];
check('ROE 折线点数 = 5（窗口内年份数）',
  roePolyPts && roePolyPts.trim().split(/\s+/).length === 5,
  roePolyPts && roePolyPts.trim().split(/\s+/).length);
check('ROE 折线自带 data-tip', /<polyline[^>]*stroke="#8E44AD"[^>]*data-tip="[^"]+"/.test(withRoe));
check('含右轴 ROE 百分比刻度标签（class pe-axis-y pe-roe）',
  /class="pe-axis-y pe-roe"[^>]*>[-\d.]+%<\/text>/.test(withRoe));
check('右轴刻度锚点为 start（画在右侧图外）',
  /class="pe-axis-y pe-roe" text-anchor="start"/.test(withRoe));
const roeTipCount = (withRoe.match(/data-tip="[^"]*年报[^"]*ROE[^"]*"/g) || []).length;
check('逐点 ROE 命中圆 data-tip 数量 = 5', roeTipCount === 5, roeTipCount);
inWindowYears.forEach((y, i) => {
  const val = (10 + i * 5.5).toFixed(2);
  check('data-tip 含 ' + y + ' 年 ROE ' + val + '%',
    withRoe.indexOf(y + ' 年报　ROE ' + val + '%') > 0);
});
check('tooltip 含加权 ROE 口径行', /加权 ROE：/.test(withRoe));
check('tooltip 含 ROE 口径说明', /ROE 口径：净资产收益率（摊薄，东方财富年报）/.test(withRoe));
check('data-tip 已转义（不含裸 < > "）',
  (withRoe.match(/data-tip="[^"]*"/g) || []).every((t) => !/[<>]/.test(t.slice(10, -1))));
check('含「最新 ROE」指标标签', /最新 ROE（\d{4}）/.test(withRoe));
check('指标标签数值带 % 与紫色', /<span class="val" style="color:#8E44AD">[\d.]+%<\/span>/.test(withRoe));
check('图表标题注明 ROE 口径（年度·东方财富）',
  /ROE 净资产收益率（紫线·右轴，年度·东方财富）/.test(withRoe));
check('说明区注明真实抓取非推算', /真实抓取非推算/.test(withRoe));
check('窗口外年份 99.9% 未出现在图上', withRoe.indexOf('99.90%') < 0);
check('ROE 点标记圆（实心紫）存在', /<circle[^>]*r="3.2"[^>]*fill="#8E44AD"/.test(withRoe));

console.log('--- 5. 既有 PE 逻辑未被破坏 ---');
const firstPoly = (withRoe.match(/<polyline points="([^"]*)"/) || [])[1];
check('首个 polyline 仍是 PE 折线（60 点）',
  firstPoly && firstPoly.trim().split(/\s+/).length === 60,
  firstPoly && firstPoly.trim().split(/\s+/).length);
check('PE 折线颜色仍为 #e8743b', /<polyline[^>]*stroke="#e8743b"/.test(withRoe));
check('平均 PE 虚线保留（stroke-dasharray="4 3"）', /stroke-dasharray="4 3"/.test(withRoe));
['5年平均 PE', '5年最低', '5年最高', '当前 PE', '5年分位'].forEach((k) => {
  check('统计带保留「' + k + '」', withRoe.indexOf(k) > 0);
});
check('PE 逐月 data-tip 仍在（60 个）',
  (withRoe.match(/data-tip="[\d-]{10} PE [\d.]+"/g) || []).length === 60,
  (withRoe.match(/data-tip="[\d-]{10} PE [\d.]+"/g) || []).length);
check('PE 分位说明保留', /分位 = 5 年月度 PE 中 ≤ 当前 PE 的占比/.test(withRoe));

console.log('--- 6. 降级：空 / 缺失 ROE 数据 ---');
sandbox.ROE_HISTORY = { meta: {}, bySymbol: {} };
let emptyHtml = '';
let threw = false;
try { emptyHtml = sandbox.renderTechPE5y(mkStock('X.SH')); } catch (e) { threw = true; console.log('    err: ' + e.message); }
check('空 bySymbol 不抛错', !threw);
check('空 bySymbol → 降级文案', /ROE 走势：暂无数据（数据源未提供）/.test(emptyHtml));
check('空 bySymbol → 不画紫线', !/#8E44AD/.test(emptyHtml));
check('空 bySymbol → PE 图仍正常渲染', /<svg[\s\S]*?<\/svg>/.test(emptyHtml) && /5年平均 PE/.test(emptyHtml));
check('空 bySymbol → 标题不含 ROE 图例', !/紫线·右轴/.test(emptyHtml));

sandbox.ROE_HISTORY = { meta: {}, bySymbol: { 'X.SH': [] } };
const emptyArr = sandbox.renderTechPE5y(mkStock('X.SH'));
check('symbol 对应空数组 → 降级文案', /ROE 走势：暂无数据（数据源未提供）/.test(emptyArr));
check('symbol 对应空数组 → 不画紫线', !/#8E44AD/.test(emptyArr));

delete sandbox.ROE_HISTORY;
let noGlobal = '', threw2 = false;
try { noGlobal = sandbox.renderTechPE5y(mkStock('X.SH')); } catch (e) { threw2 = true; console.log('    err: ' + e.message); }
check('ROE_HISTORY 全局缺失 → 不抛错', !threw2);
check('ROE_HISTORY 全局缺失 → 降级文案', /ROE 走势：暂无数据（数据源未提供）/.test(noGlobal));

sandbox.ROE_HISTORY = { bySymbol: { 'X.SH': [{ year: 1990, roe: 5 }] } };
const outOfWindow = sandbox.renderTechPE5y(mkStock('X.SH'));
check('年份全在窗口外 → 专属降级文案（不谎报数据源缺失）',
  /ROE 走势：暂无数据（年度 ROE 未落在近 5 年窗口内）/.test(outOfWindow));

sandbox.ROE_HISTORY = { bySymbol: { 'X.SH': [{ year: winYears[1], roe: null }, { year: winYears[2], roe: 'abc' }] } };
const badVals = sandbox.renderTechPE5y(mkStock('X.SH'));
check('非法 roe 值被过滤（不渲染 NaN）', !/NaN/.test(badVals) && !/#8E44AD/.test(badVals));

// 单点 ROE（只有 1 年落在窗口）→ 只画点不画线，不抛错
sandbox.ROE_HISTORY = { bySymbol: { 'X.SH': [{ year: winYears[2], roe: 12.34 }] } };
const onePt = sandbox.renderTechPE5y(mkStock('X.SH'));
check('单点 ROE → 有标记圆但无折线',
  /<circle[^>]*fill="#8E44AD"/.test(onePt) && !/<polyline[^>]*stroke="#8E44AD"/.test(onePt));
check('单点 ROE → 仍有右轴刻度与 tooltip',
  /class="pe-axis-y pe-roe"/.test(onePt) && /12\.34%/.test(onePt));

console.log('--- 7. 真实产物 js/roe_history.js ---');
const roeFile = path.join(ROOT, 'js', 'roe_history.js');
check('js/roe_history.js 存在', fs.existsSync(roeFile));
if (fs.existsSync(roeFile)) {
  const realBox = { console };
  realBox.globalThis = realBox;
  vm.createContext(realBox);
  vm.runInContext(read('js/roe_history.js') + '\n;globalThis.ROE_HISTORY = ROE_HISTORY;', realBox, { filename: 'roe_history.js' });
  const RH = realBox.ROE_HISTORY;
  check('导出 const ROE_HISTORY 且含 bySymbol', !!(RH && RH.bySymbol));
  check('meta 标注数据源为 akshare 东方财富', /akshare/.test((RH.meta || {}).source || ''));
  const syms = Object.keys(RH.bySymbol || {});
  check('覆盖 symbol 数 ≥ 5', syms.length >= 5, syms.length);
  const sample = ['300274.SZ', '600585.SH', '002594.SZ', '600036.SH', '600887.SH'];
  sample.forEach((sym) => {
    const arr = RH.bySymbol[sym];
    check(sym + ' 有 ROE 年度序列（≥3 年）', Array.isArray(arr) && arr.length >= 3,
      Array.isArray(arr) ? arr.length : arr);
  });
  let schemaOk = true, ascOk = true, finiteOk = true;
  syms.forEach((sym) => {
    const arr = RH.bySymbol[sym];
    if (!Array.isArray(arr)) { schemaOk = false; return; }
    arr.forEach((r, i) => {
      if (typeof r.year !== 'number' || typeof r.roe !== 'number') schemaOk = false;
      if (!isFinite(r.roe) || !isFinite(r.year)) finiteOk = false;
      if (i > 0 && arr[i - 1].year >= r.year) ascOk = false;
    });
  });
  check('全部条目 schema = {year:number, roe:number}', schemaOk);
  check('全部条目年份严格升序', ascOk);
  check('全部 roe 为有限数值（无 NaN/null 占位）', finiteOk);
  check('无港股 symbol（该接口不覆盖，已跳过）',
    syms.every((x) => !/\.HK$/.test(x)), syms.filter((x) => /\.HK$/.test(x)));

  // 真实股票 + 真实 ROE 走一遍渲染
  sandbox.ROE_HISTORY = RH;
  const realStock = mkStock('600036.SH');
  const realHtml = sandbox.renderTechPE5y(realStock);
  check('真实 600036.SH ROE 渲染出紫线', /<polyline[^>]*stroke="#8E44AD"/.test(realHtml));
  const realTips = (realHtml.match(/data-tip="[^"]*年报[^"]*ROE[^"]*"/g) || []).length;
  check('真实 600036.SH 逐点 tooltip ≥ 4 个', realTips >= 4, realTips);
}

console.log('--- 8. prototype.html / CSS 注册 ---');
const html = read('prototype.html');
check('prototype.html 引入 js/roe_history.js', /<script src="js\/roe_history\.js"><\/script>/.test(html));
check('roe_history.js 在 pe_history.js 之前加载',
  html.indexOf('js/roe_history.js') < html.indexOf('js/pe_history.js'));
const css = read('app-theme.css');
check('app-theme.css 定义 .pe-axis-y.pe-roe 紫色', /\.pe-axis-y\.pe-roe\{\s*fill:#8E44AD;/.test(css));

console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
