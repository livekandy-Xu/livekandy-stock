// 技术面 图②(近5年+上市标注) 与 图③(季度3线+可调控件) 测试（vm + 桩）
// 锁定不变量：
//   1) macro_growth.js 暴露 getCPIClamped / getIndustryGrowthYear / setManualIndustryGrowthYear /
//      getAllIndustryGrowthYears / tpiQuarterFactor / tpiApplyGrowth / tpiResetGrowth
//   2) getCPIClamped(2026) 回落最新值 0.0（不编造 3.5%）；getCPIClamped(2024)=0.2；2019=2.9
//   3) getIndustryGrowthYear：未映射且无手动 → 默认 10；映射(002594.SZ→C38) → 真实(-0.2@2024, 4.5@2020)
//   4) setManualIndustryGrowthYear 覆盖后 getAllIndustryGrowthYears 反映手动值
//   5) renderTechPriceIndustryChart 输出含 3 条线(price/cpi/ind) 同轴；新算法：首点=P0×(1+当季增速)，逐季连乘(上季×(1+当季增速))；默认行业10%投影>真实
//   6) 图③ 底部含逐年度行业增速输入(默认10%)、可调控件；映射股显示真实值
//   7) renderTechPriceFundChart 取最近 5 个年度；上市未满5年 → src-tag-warn 徽标
// 运行：node qa/qa_tech_price_ind.cjs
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

function fakeEl() {
  return {
    innerHTML: '', className: '', style: {}, scrollTop: 0,
    classList: { toggle(){}, add(){}, remove(){}, contains(){ return false; } },
    querySelectorAll(){ return []; }, querySelector(){ return null; },
    insertAdjacentHTML(){}, getAttribute(){ return null; }, addEventListener(){},
    outerHTML: '', dataset: {}, value: '',
  };
}
const store = new Map();
const localStorage = {
  getItem(k){ return store.has(k)?store.get(k):null; },
  setItem(k,v){ store.set(k,String(v)); },
  removeItem(k){ store.delete(k); },
  get length(){ return store.size; }, key(i){ return Array.from(store.keys())[i]||null; },
};
function tipAttr(s){ return String(s==null?'':s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function escapeHTML(s){ return String(s==null?'':s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
const sandbox = {
  console, alert(){}, localStorage, tipAttr, escapeHTML, Math, Array, Object, JSON, Date, String, Number, parseInt, parseFloat, isNaN, isFinite, Map, Set,
  window: { addEventListener(){} },
  registerDetailTab: function(){},
  document: { getElementById(){ return fakeEl(); }, querySelector(){ return fakeEl(); }, querySelectorAll(){ return []; }, createElement(){ return fakeEl(); }, addEventListener(){} },
  navigator:{ sendBeacon(){ return false; } },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

function run(code, label, bridge){
  try { vm.runInContext(code + (bridge ? '\n;' + bridge : ''), sandbox, { filename: label }); }
  catch(e){ console.error('LOAD FAIL ' + label + ': ' + e.message); process.exit(1); }
}

// 加载数据层 + 图表层（顺序与 prototype.html 一致：macro_growth_data → stock_listing → macro_growth → panels_tech）
run(read('macro_growth_data.js'), 'macro_growth_data.js',
  'if (typeof MACRO_GROWTH !== "undefined") globalThis.MACRO_GROWTH = MACRO_GROWTH;');
run(read('stock_listing.js'), 'stock_listing.js',
  'if (window.STOCK_LISTING) globalThis.STOCK_LISTING = window.STOCK_LISTING;');
run(read('js/macro_growth.js'), 'js/macro_growth.js',
  'if (window.MacroGrowth) globalThis.MacroGrowth = window.MacroGrowth;' +
  'if (window.tpiQuarterFactor) globalThis.tpiQuarterFactor = window.tpiQuarterFactor;' +
  'if (window.renderCPICard) globalThis.renderCPICard = window.renderCPICard;');
run(read('js/panels_tech.js'), 'js/panels_tech.js');

// 构造合成股票：月度价格（恒定 100，便于验证投影数学）+ 覆盖 2019Q1–2026Q2
function buildPH(startY, endY, price) {
  const dates = [], closes = [];
  for (let y = startY; y <= endY; y++) {
    for (let m = 1; m <= 12; m++) {
      dates.push(y + '-' + String(m).padStart(2,'0') + '-01');
      // 恒定价（图③测试）；若传入函数则按函数
      closes.push(typeof price === 'function' ? price(y, m) : price);
    }
  }
  return { dates, closes };
}

console.log('--- 1. macro_growth 接口 ---');
check('MacroGrowth.getCPIClamped 为函数', typeof sandbox.MacroGrowth.getCPIClamped === 'function');
check('MacroGrowth.getIndustryGrowthYear 为函数', typeof sandbox.MacroGrowth.getIndustryGrowthYear === 'function');
check('MacroGrowth.setManualIndustryGrowthYear 为函数', typeof sandbox.MacroGrowth.setManualIndustryGrowthYear === 'function');
check('MacroGrowth.getAllIndustryGrowthYears 为函数', typeof sandbox.MacroGrowth.getAllIndustryGrowthYears === 'function');
check('tpiQuarterFactor 为函数', typeof sandbox.tpiQuarterFactor === 'function');

console.log('--- 2. CPI clamp（越界年不编造）---');
check('getCPIClamped(2026) = 0.0（回落最新值，非 3.5）', sandbox.MacroGrowth.getCPIClamped(2026) === 0.0, sandbox.MacroGrowth.getCPIClamped(2026));
check('getCPIClamped(2024) = 0.2', sandbox.MacroGrowth.getCPIClamped(2024) === 0.2);
check('getCPIClamped(2019) = 2.9', sandbox.MacroGrowth.getCPIClamped(2019) === 2.9);
check('对比 getCPI(2026) 旧兜底 = 3.5（保留向后兼容）', sandbox.MacroGrowth.getCPI(2026) === 3.5);

console.log('--- 3. 行业增速 getter：默认10% / 真实NBS ---');
check('未映射 TEST.SZ 缺省 = 10', sandbox.MacroGrowth.getIndustryGrowthYear('TEST.SZ', 2022) === 10);
check('映射 002594.SZ(C38) 2024 = -0.2（真实）', sandbox.MacroGrowth.getIndustryGrowthYear('002594.SZ', 2024) === -0.2);
check('映射 002594.SZ(C38) 2020 = 4.5（真实）', sandbox.MacroGrowth.getIndustryGrowthYear('002594.SZ', 2020) === 4.5);
const gmap = sandbox.MacroGrowth.getAllIndustryGrowthYears('002594.SZ', [2020, 2024]);
check('getAllIndustryGrowthYears 反映真实', gmap[2020] === 4.5 && gmap[2024] === -0.2, gmap);

console.log('--- 4. 手动覆盖行业增速 ---');
sandbox.MacroGrowth.setManualIndustryGrowthYear('TEST.SZ', 2022, 15);
check('手动 15 后 getIndustryGrowthYear = 15', sandbox.MacroGrowth.getIndustryGrowthYear('TEST.SZ', 2022) === 15);
const gmap2 = sandbox.MacroGrowth.getAllIndustryGrowthYears('TEST.SZ', [2020, 2022]);
check('getAllIndustryGrowthYears 反映手动 15', gmap2[2022] === 15 && gmap2[2020] === 10, gmap2);

console.log('--- 5. 图③ 季度3线（默认行业10%）---');
// 清除前面测试残留的手动覆盖，保证本节使用默认 10%（无手动）
sandbox.MacroGrowth.setManualIndustryGrowth('TEST.SZ', []);
sandbox.MacroGrowth.tpiResetCPI('TEST.SZ');
const stockInd = { symbol: 'TEST.SZ', currency: '¥', price_history: buildPH(2019, 2026, 100) };
const indHtml = sandbox.renderTechPriceIndustryChart(stockInd);
check('图③ 输出含 真实股价线(tpf-line-price)', /class="tpf-line tpf-line-price"/.test(indHtml));
check('图③ 输出含 CPI投影线(tpf-line-cpi)', /class="tpf-line tpf-line-cpi"/.test(indHtml));
check('图③ 输出含 行业增速投影线(tpf-line-ind)', /class="tpf-line tpf-line-ind"/.test(indHtml));
check('图③ 含 3 条 polyline', (indHtml.match(/<polyline /g) || []).length === 3);
check('图③ 含底部可调控件 .tpi-ctrl', /class="tpi-ctrl"/.test(indHtml));
check('图③ 含逐年度输入 .tpi-input', /class="tpi-input"/.test(indHtml));
check('图③ 注明未编造10年（全部可用季度）', /未编造 10 年/.test(indHtml));

// 解析三条线坐标（像素）并校验数学
function parseLine(html, cls) {
  const m = html.match(new RegExp('<polyline points="([^"]*?)" class="tpf-line ' + cls + '"'));
  if (!m) return null;
  return m[1].trim().split(/\s+/).map(function (p) { var a = p.split(','); return { x: +a[0], y: +a[1] }; });
}
const pricePts = parseLine(indHtml, 'tpf-line-price');
const cpiPts = parseLine(indHtml, 'tpf-line-cpi');
const indPts = parseLine(indHtml, 'tpf-line-ind');
check('三条线点数一致且 > 20 季', pricePts && cpiPts && indPts && pricePts.length === cpiPts.length && cpiPts.length === indPts.length && pricePts.length > 20, pricePts && pricePts.length);
// 真实线恒定 100（像素应一致）
const priceYs = pricePts.map(function (p) { return p.y; });
check('真实股价线像素恒定（合成恒定价）', Math.max.apply(null, priceYs) - Math.min.apply(null, priceYs) < 1e-6, [Math.min.apply(null, priceYs), Math.max.apply(null, priceYs)]);
// 新算法：首点 = P0×(1+当季 CPI/行业增速)，之后每季 = 上季结果 ×(1+当季增速)（rc 定义后校验）

// 重算 ind/cpi 真实值（与图表「新算法」同公式）以校验像素
const n = pricePts.length;
const y1 = 360 - 48, y0 = 24;
function recompute(nQ, manualMap) {
  const indV = [], cpiV = []; let cA = 1, iA = 1;
  for (let j = 0; j < nQ; j++) {
    const yr = 2019 + Math.floor(j / 4);
    const cF = sandbox.tpiQuarterFactor(sandbox.MacroGrowth.getCPIClamped(yr));
    let iPct = 10;
    if (manualMap && manualMap[yr] != null) iPct = manualMap[yr];
    const iF = sandbox.tpiQuarterFactor(iPct);
    cA *= (1 + cF); iA *= (1 + iF);
    cpiV.push(100 * cA); indV.push(100 * iA);
  }
  const all = [100].concat(cpiV, indV);
  const maxV = Math.max.apply(null, all), minV = Math.min.apply(null, all);
  const vR = (maxV - minV) || 1;
  const pMin = Math.max(0, minV - vR * 0.12), pMax = maxV + vR * 0.12;
  const yP = function (v) { return y1 - ((v - pMin) / (pMax - pMin || 1)) * (y1 - y0); };
  return { indV: indV, cpiV: cpiV, yP: yP };
}
const rc = recompute(n, null);
// —— 新算法校验：首点应用当季增速，逐季连乘，每季像素与重算一致 ——
check('CPI 投影首点 = P0×(1+当季CPI季因子)', Math.abs(cpiPts[0].y - rc.yP(rc.cpiV[0])) < 0.5, { got: cpiPts[0].y, exp: rc.yP(rc.cpiV[0]) });
check('行业投影首点 = P0×(1+当季行业增速季因子)', Math.abs(indPts[0].y - rc.yP(rc.indV[0])) < 0.5, { got: indPts[0].y, exp: rc.yP(rc.indV[0]) });
let recOk = true, recMsg = '';
for (let j = 1; j < n; j++) {
  const yr = 2019 + Math.floor(j / 4);
  const cExp = rc.cpiV[j - 1] * (1 + sandbox.tpiQuarterFactor(sandbox.MacroGrowth.getCPIClamped(yr)));
  const iExp = rc.indV[j - 1] * (1 + sandbox.tpiQuarterFactor(10));
  if (Math.abs(rc.cpiV[j] - cExp) > 1e-6 || Math.abs(rc.indV[j] - iExp) > 1e-6) { recOk = false; recMsg = 'j=' + j; break; }
}
check('CPI/行业投影逐季连乘（每季=上季×(1+当季增速)）', recOk, recMsg);
let pxOk = true, pxMax = 0, pxAt = -1, pxWhat = '';
for (let j = 0; j < n; j++) {
  const dc = Math.abs(cpiPts[j].y - rc.yP(rc.cpiV[j]));
  const di = Math.abs(indPts[j].y - rc.yP(rc.indV[j]));
  if (dc > pxMax) { pxMax = dc; pxAt = j; pxWhat = 'cpi'; }
  if (di > pxMax) { pxMax = di; pxAt = j; pxWhat = 'ind'; }
  if (dc > 0.5 || di > 0.5) { pxOk = false; }
}
check('CPI/行业投影每季像素 ≈ 重算(新算法) [max=' + pxMax.toFixed(3) + ' @j=' + pxAt + ' ' + pxWhat + ']', pxOk);
check('行业投影末点像素 ≈ 重算(默认10%)', Math.abs(indPts[n - 1].y - rc.yP(rc.indV[n - 1])) < 0.5, { got: indPts[n - 1].y, exp: rc.yP(rc.indV[n - 1]) });
check('行业投影末值 > 150（10%复利体现增长）', rc.indV[n - 1] > 150, rc.indV[n - 1]);
check('行业投影末值像素 < 真实价像素（值更大→更靠上）', indPts[n - 1].y < pricePts[0].y - 5, [indPts[n - 1].y, pricePts[0].y]);

// 手动覆盖 15% 后重渲染：输入值反映 15，且投影更陡（末值更大）
sandbox.MacroGrowth.setManualIndustryGrowthYear('TEST.SZ', 2022, 15);
const indHtml2 = sandbox.renderTechPriceIndustryChart(stockInd);
check('手动覆盖后 2022 输入值 = 15', /id="tpi_g_TEST\.SZ_2022" value="15"/.test(indHtml2));
const indPts2 = parseLine(indHtml2, 'tpf-line-ind');
const rc2 = recompute(n, { 2022: 15 });
check('手动 15% 后行业投影末值 > 默认10% 末值', rc2.indV[n - 1] > rc.indV[n - 1], { v15: rc2.indV[n - 1], v10: rc.indV[n - 1] });
check('手动 15% 后末点像素 ≈ 重算', Math.abs(indPts2[n - 1].y - rc2.yP(rc2.indV[n - 1])) < 0.5, { got: indPts2[n - 1].y, exp: rc2.yP(rc2.indV[n - 1]) });

console.log('--- 6. 图③ 映射股显示真实NBS值 ---');
const mappedStock = { symbol: '002594.SZ', currency: '¥', price_history: buildPH(2019, 2026, 100) };
const mappedHtml = sandbox.renderTechPriceIndustryChart(mappedStock);
check('映射股 2020 输入值 = 4.5（真实）', /id="tpi_g_002594\.SZ_2020" value="4\.5"/.test(mappedHtml));
check('映射股 2024 输入值 = -0.2（真实）', /id="tpi_g_002594\.SZ_2024" value="-0\.2"/.test(mappedHtml));

console.log('--- 7. 图② 近5年 + 上市标注 ---');
const fundStock = {
  symbol: 'TESTF.SZ', currency: '¥',
  annual_financials: {
    2019: { revenue: 100, profit: 10 }, 2020: { revenue: 110, profit: 12 },
    2021: { revenue: 120, profit: 14 }, 2022: { revenue: 130, profit: 15 },
    2023: { revenue: 140, profit: 16 }, 2024: { revenue: 150, profit: 18 },
    2025: { revenue: 160, profit: 20 }
  },
  price_history: buildPH(2019, 2025, 50)
};
const fundHtml = sandbox.renderTechPriceFundChart(fundStock);
check('图② 取最近 5 年（标题含「近 5 年」）', /近 5 年/.test(fundHtml));
// x 轴年份标签：应含 2021..2025，不含 2019/2020
const xlYears = (fundHtml.match(/class="tpf-xl"[^>]*>(\d{4})<\/text>/g) || []).map(function (s) { return s.match(/>(\d{4})</)[1]; });
check('图② x轴含 2021', xlYears.indexOf('2021') >= 0, xlYears);
check('图② x轴含 2025', xlYears.indexOf('2025') >= 0, xlYears);
check('图② x轴不含 2019（已切片）', xlYears.indexOf('2019') < 0, xlYears);
check('图② x轴不含 2020（已切片）', xlYears.indexOf('2020') < 0, xlYears);
check('图② 含 5 个年度柱/标签', xlYears.length === 5, xlYears.length);
// 净利润线修复：① 净利润线须存在；② 营收柱须绘制在净利润线之前（否则被遮挡）；③ 净利润数值标签存在
check('图② 含 净利润线(tpf-line-prof)', /class="tpf-line tpf-line-prof"/.test(fundHtml));
check('图② 净利润数值标签(tpf-vl-prof)存在', /tpf-vl-prof/.test(fundHtml));
const iRect2 = fundHtml.indexOf('<rect');
const iProf2 = fundHtml.indexOf('class="tpf-line tpf-line-prof"');
check('图② 营收柱绘制在净利润线之前（不被遮挡）', iRect2 >= 0 && iProf2 >= 0 && iRect2 < iProf2, [iRect2, iProf2]);

// 上市未满5年：STOCK_LISTING 设近期上市
sandbox.STOCK_LISTING = sandbox.STOCK_LISTING || {};
sandbox.STOCK_LISTING['TEST2.SZ'] = '2024-01-01';
const newStock = {
  symbol: 'TEST2.SZ', currency: '¥',
  annual_financials: { 2022: { revenue: 10, profit: 1 }, 2023: { revenue: 11, profit: 1.2 }, 2024: { revenue: 12, profit: 1.3 }, 2025: { revenue: 13, profit: 1.5 } },
  price_history: buildPH(2022, 2025, 30)
};
const newHtml = sandbox.renderTechPriceFundChart(newStock);
check('上市未满5年 → 含警告徽标 src-tag-warn', /src-tag-warn/.test(newHtml));
check('上市未满5年 → 文案含「未满 5 年」', /未满 5 年/.test(newHtml));
check('上市未满5年 → 文案含上市时间 2024-01-01', /2024-01-01/.test(newHtml));

console.log('--- 8. CPI 手动覆盖 + 图③ 对比表 + 3线区分 ---');
check('MacroGrowth.setManualCPIYear 为函数', typeof sandbox.MacroGrowth.setManualCPIYear === 'function');
check('MacroGrowth.tpiApplyCPI / tpiResetCPI 为函数', typeof sandbox.MacroGrowth.tpiApplyCPI === 'function' && typeof sandbox.MacroGrowth.tpiResetCPI === 'function');
check('renderCPICard 为函数', typeof sandbox.renderCPICard === 'function');
// 手动覆盖 CPI：优先于真实
sandbox.MacroGrowth.setManualCPIYear(2022, 5);
check('CPI 手动 5 后 getCPIClamped(2022) = 5', sandbox.MacroGrowth.getCPIClamped(2022) === 5, sandbox.MacroGrowth.getCPIClamped(2022));
check('CPI 手动覆盖不污染未覆盖年（2024 仍 0.2）', sandbox.MacroGrowth.getCPIClamped(2024) === 0.2);
sandbox.MacroGrowth.tpiResetCPI('TEST.SZ'); // 清空手动 → 回落真实
check('tpiResetCPI 后 getCPIClamped(2022) 回落真实 2.0', sandbox.MacroGrowth.getCPIClamped(2022) === 2.0, sandbox.MacroGrowth.getCPIClamped(2022));

// 图③：对比表 + CPI 输入 + 图例区分
const stockFlat = { symbol: 'TESTF.SZ', currency: '¥', price_history: buildPH(2019, 2026, 250) };
const flatHtml = sandbox.renderTechPriceIndustryChart(stockFlat);
check('图③ 含对比表 .tpi-table', /class="tpi-table"/.test(flatHtml));
check('图③ 含逐年度 CPI 输入 .tpi-ctrl-cpi', /class="tpi-ctrl tpi-ctrl-cpi"/.test(flatHtml));
check('图③ 含 CPI 输入 id tpi_c_', /id="tpi_c_TESTF\.SZ_2022"/.test(flatHtml));
check('图③ 图例标注 CPI(蓝)', /CPI 通胀投影\(蓝\)/.test(flatHtml));
check('图③ 图例标注 行业(紫)', /行业增速投影\(紫\)/.test(flatHtml));
check('图③ 图例标注 真实(金·实线)', /真实股价季均\(金·实线\)/.test(flatHtml));
check('图③ 真实股价被压缩 → 偏离提示 .tpi-dev', /class="src-tag-warn tpi-dev"/.test(flatHtml));
// 表行数 = 季数
const rowCount = (flatHtml.match(/<tr>/g) || []).length - 1; // 减表头
check('对比表行数 = 季数(>20)', rowCount > 20, rowCount);

// CPI 数据源卡
const cpiCard = sandbox.renderCPICard(stockFlat);
check('CPI 卡含真实来源（国家统计局）', /国家统计局/.test(cpiCard));
check('CPI 卡含柱状 .mig-bar', /class="mig-bar"/.test(cpiCard));
check('CPI 卡含 techCpi 容器', /id="techCpi"/.test(cpiCard));

// 手动覆盖 CPI 后图③ 输入反映手动值 + 投影线变化
sandbox.MacroGrowth.setManualCPIYear(2022, 8);
const flatHtml2 = sandbox.renderTechPriceIndustryChart(stockFlat);
check('CPI 手动 8 后输入值 = 8', /id="tpi_c_TESTF\.SZ_2022" value="8"/.test(flatHtml2));
const cpiCard2 = sandbox.renderCPICard(stockFlat);
check('CPI 卡显示手动覆盖标识', /src-tag-warn[^>]*>\s*手动/.test(cpiCard2));
sandbox.MacroGrowth.tpiResetCPI('TESTF.SZ');

console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
