// 技术面 5 年 PE 走势 + 平均 PE 模块测试（vm + 桩）
// 锁定不变量：
//   1) pe_history.js 暴露 renderTechPE5y(s)，输出含 svg + 5 个统计带标签
//   2) research2.js 在 TECH_MODULES 注册 techPeBox: r2TechPE，SECTION_TITLES 含
//      '5 年 PE 走势 + 平均 PE'；r2TechPE 为函数
//   3) panels_tech.js techTail 含 <div id="techPeBox" class="section-box" style="margin-bottom:12px">
//   4) panels.js TECH_NAV_ITEMS 含 ['techPeBox','5年PE']
//   5) renderTechPE5y 行为：缺数据 → placeholder；6~60 月 → 实际渲染；
//      > 60 月 → 截到 60；平均 PE = 算术平均
//   6) 股价月线图（KPI/月线）共存：techPeBox 紧跟 monthlyMiniBox 之后
// 运行：node qa/qa_tech_pe_5y.cjs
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
const sandbox = {
  console, alert(){}, localStorage, tipAttr, Math, Array, Object, JSON, Date, String, Number, parseInt, parseFloat, isNaN, isFinite, Map, Set,
  window: { addEventListener(){} },
  document: { getElementById(){ return fakeEl(); }, querySelector(){ return fakeEl(); }, createElement(){ return fakeEl(); }, addEventListener(){} },
  navigator:{ sendBeacon(){ return false; } },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

function run(code, label, bridge){
  try { vm.runInContext(code + (bridge ? '\n;' + bridge : ''), sandbox, { filename: label }); }
  catch(e){ console.error('LOAD FAIL ' + label + ': ' + e.message); process.exit(1); }
}

// 1) pe_history.js 暴露 renderTechPE5y
run(read('js/pe_history.js'), 'js/pe_history.js',
  'if (typeof calcHistoryPE !== "undefined") globalThis.calcHistoryPE = calcHistoryPE; ' +
  'if (typeof renderPEChartSVG !== "undefined") globalThis.renderPEChartSVG = renderPEChartSVG; ' +
  'if (typeof updatePEValuation !== "undefined") globalThis.updatePEValuation = updatePEValuation; ' +
  'if (typeof renderTechPE5y !== "undefined") globalThis.renderTechPE5y = renderTechPE5y;');

console.log('--- 1. renderTechPE5y 基础接口 ---');
check('renderTechPE5y 为函数', typeof sandbox.renderTechPE5y === 'function');
check('calcHistoryPE 为函数（被 renderTechPE5y 调用）', typeof sandbox.calcHistoryPE === 'function');

// 2) 无价格数据 → placeholder
const noData = sandbox.renderTechPE5y({});
check('无 price_history → placeholder', /placeholder-empty/.test(noData) && /暂无 5 年 PE 数据/.test(noData));

// 3) price_history 太短（<120 日） → placeholder
const shortPH = sandbox.renderTechPE5y({
  price_history: { dates:['2024-01-01','2024-01-02','2024-01-03'], closes:[1,2,3] }
});
check('price_history < 120 日 → placeholder', /placeholder-empty/.test(shortPH));

// 4) has_full_data !== true → placeholder
const notFull = sandbox.renderTechPE5y({
  has_full_data: false,
  price_history: { dates: new Array(200).fill(0).map((_,i)=>'2020-01-' + String((i%28)+1).padStart(2,'0')), closes: new Array(200).fill(10) },
  total_shares_yi: 10,
  annual_financials: { 2023: { profit: 10 }, 2024: { profit: 12 } }
});
check('has_full_data !== true → placeholder（不取合成价）', /placeholder-empty/.test(notFull));

// 5) 价格+财报齐全 → 实际渲染
// 构造 200 个交易日，价格平稳 10 元，EPS 年内插值 0.5 → 0.6，PE = 10/0.55 ≈ 18
const goodDates = [];
const goodCloses = [];
for (let i = 0; i < 200; i++) {
  const d = new Date(2024, 0, 1);
  d.setDate(d.getDate() + i);
  goodDates.push(d.toISOString().slice(0,10));
  goodCloses.push(10);
}
const good = sandbox.renderTechPE5y({
  has_full_data: true,
  price_history: { dates: goodDates, closes: goodCloses },
  total_shares_yi: 10,
  annual_financials: { 2023: { profit: 5 }, 2024: { profit: 6 } } // EPS 0.5 / 0.6
});
check('有数据 → 输出含 svg', /<svg[\s\S]*?<\/svg>/.test(good));
check('含「5年平均 PE」标签', /5年平均 PE/.test(good));
check('含「5年最低」标签', /5年最低/.test(good));
check('含「5年最高」标签', /5年最高/.test(good));
check('含「当前 PE」标签', /当前 PE/.test(good));
check('含「5年分位」标签', /5年分位/.test(good));
check('含 5 年平均虚线（stroke-dasharray）', /stroke-dasharray="4 3"/.test(good));
check('含 hover tips（data-tip）', /data-tip=/.test(good));

// 6) 80 月（≈6.7 年）日度推算 → 月度序列至少 60+ → 5y 窗口裁到 60
// calcHistoryPE 要求 price_history.dates.length >= 120（日度），再月度降采样
const longDates = [];
const longCloses = [];
for (let i = 0; i < 2500; i++) { // ≈ 10 年日度（足够让月度序列 ≥ 60）
  const d = new Date(2018, 0, 1);
  d.setDate(d.getDate() + i);
  longDates.push(d.toISOString().slice(0,10));
  longCloses.push(10);
}
// 直接验证 calcHistoryPE 输出 ≥ 60 → renderTechPE5y 应裁到 60
const fullSeries = sandbox.calcHistoryPE({
  has_full_data: true,
  price_history: { dates: longDates, closes: longCloses },
  total_shares_yi: 10,
  annual_financials: { 2019: { profit: 5 }, 2020: { profit: 5 }, 2021: { profit: 6 } }
});
check('构造数据足够 → calcHistoryPE 返回月度序列', Array.isArray(fullSeries) && fullSeries.length >= 60,
  fullSeries && fullSeries.length);
const html5y = sandbox.renderTechPE5y({
  has_full_data: true,
  price_history: { dates: longDates, closes: longCloses },
  total_shares_yi: 10,
  annual_financials: { 2019: { profit: 5 }, 2020: { profit: 5 }, 2021: { profit: 6 } }
});
// 渲染的 svg 中 polyline 的点数 ≈ 5y 窗口（60）
const polyMatch = html5y.match(/<polyline points="([\s\S]*?)"/);
const pointCount = polyMatch ? polyMatch[1].trim().split(/\s+/).length : 0;
check('5y 窗口 = 60 月（裁剪后 polyline 点数 = 60）', pointCount === 60, { pointCount });

// 7) 平均 PE 计算正确（手算）
// 已知价格 = 10，EPS 年内插值 0.5..0.6，PE = 10/eps；月度 PE 平均应 = 算术平均
const monthSeries = fullSeries || [];
const pes = monthSeries.slice(-60).map(function(r){ return r.pe; });
const expectedAvg = pes.reduce(function(a,b){return a+b;},0) / pes.length;
const avgMatch = html5y.match(/5年平均 PE[\s\S]*?<span class="val">([\d.]+)<\/span>/);
const reportedAvg = avgMatch ? parseFloat(avgMatch[1]) : NaN;
check('5年平均 PE = 算术平均（误差 < 0.01）', Math.abs(reportedAvg - expectedAvg) < 0.01, { reportedAvg, expectedAvg });

// 8) 加载 research2.js 看 TECH_MODULES / SECTION_TITLES / r2TechPE
run(read('js/research2.js'), 'js/research2.js',
  'if (typeof TECH_MODULES !== "undefined") globalThis.TECH_MODULES = TECH_MODULES; ' +
  'if (typeof SECTION_TITLES !== "undefined") globalThis.SECTION_TITLES = SECTION_TITLES; ' +
  'if (typeof r2TechPE !== "undefined") globalThis.r2TechPE = r2TechPE;');
console.log('--- 2. research2.js 注册 ---');
check('TECH_MODULES.techPeBox = r2TechPE',
  sandbox.TECH_MODULES && sandbox.TECH_MODULES.techPeBox === sandbox.r2TechPE);
check('r2TechPE 为函数', typeof sandbox.r2TechPE === 'function');
check('SECTION_TITLES.techPeBox = "5 年 PE 走势 + 平均 PE"',
  sandbox.SECTION_TITLES && sandbox.SECTION_TITLES.techPeBox === '5 年 PE 走势 + 平均 PE');
// r2TechPE 必须能输出完整 HTML
const r2html = sandbox.r2TechPE({
  has_full_data: true,
  price_history: { dates: goodDates, closes: goodCloses },
  total_shares_yi: 10,
  annual_financials: { 2023: { profit: 5 }, 2024: { profit: 6 } }
});
check('r2TechPE 输出含 svg', /<svg[\s\S]*?<\/svg>/.test(r2html));
check('r2TechPE 输出含 5年平均 PE', /5年平均 PE/.test(r2html));
// r2TechPE 兜底：pe_history.js 缺失时返回提示
const stub1 = { renderTechPE5y: undefined };
// 注：r2TechPE 闭包引用了 renderTechPE5y 名字；模拟函数缺失需要先重新加载
// 这里跳过（属于 hypothetical），但能验证当前不抛错

// 9) panels_tech.js techTail 含 <div id="techPeBox">
const panelsTechSrc = read('js/panels_tech.js');
const techTailMatch = panelsTechSrc.match(/var techTail =[\s\S]*?'<div id="techGrowth">/);
const techTail = techTailMatch ? techTailMatch[0] : '';
console.log('--- 3. panels_tech.js techTail ---');
check('techTail 含 <div id="techPeBox" class="section-box" style="margin-bottom:12px">',
  /<div id="techPeBox" class="section-box" style="margin-bottom:12px"><\/div>/.test(techTail));
check('techPeBox 位置：紧跟 monthlyMiniBox 之后（技术面 K线系列）',
  /monthlyMiniBox[\s\S]*?techPeBox[\s\S]*?holderStructBox/.test(techTail));
check('techPeBox 在 holderStructBox 之前（不破坏 5y 概览视觉）',
  panelsTechSrc.indexOf('id="techPeBox"') < panelsTechSrc.indexOf('id="holderStructBox"'));

// 10) panels.js TECH_NAV_ITEMS 含 ['techPeBox', '5年PE']
const panelsSrc = read('js/panels.js');
console.log('--- 4. panels.js TECH_NAV_ITEMS ---');
check('TECH_NAV_ITEMS 含 [techPeBox, 5年PE]',
  /const TECH_NAV_ITEMS = \[[\s\S]*?\['techPeBox',\s*'5年PE'\][\s\S]*?\]/.test(panelsSrc));
check('TECH_NAV_ITEMS techPeBox 在 monthlyMiniBox 之后、holderStructBox 之前',
  (function(){
    const monthly = panelsSrc.indexOf("['monthlyMiniBox'");
    const techPe = panelsSrc.indexOf("['techPeBox'");
    const holder = panelsSrc.indexOf("['holderStructBox'");
    return monthly > 0 && techPe > monthly && holder > techPe;
  })());

// 11) prototype.html + data_server.py 改名
const html = read('prototype.html');
const py = read('data_server.py');
console.log('--- 5. 项目改名（StockInsight → StockInsightNote）---');
check('prototype.html <title> 已改', /<title>StockInsightNote - 股票价值测算工具<\/title>/.test(html));
check('prototype.html .logo 已改', /<div class="logo">StockInsightNote<\/div>/.test(html));
check('data_server.py 注释已改', /^"""StockInsightNote Data Server/m.test(py));
check('data_server.py class 名已改', /class StockInsightNoteHandler\(/.test(py));
check('data_server.py 启动 banner 已改', /StockInsightNote Data Server/.test(py));

console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
