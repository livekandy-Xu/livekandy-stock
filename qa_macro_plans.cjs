// 验证：首页宏观经济新增两模块
//  - 巴菲特指数（总市值/GDP）卡片：数据 15 年 + 图表 SVG + 区域解读
//  - 重点规划逐字对比：三规划主要指标表 + 指导思想句级 LCS 逐字 diff（删红/增绿）
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const ROOT = __dirname;

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  => ' + JSON.stringify(extra) : '')); }
}

const sandbox = {
  console,
  localStorage: (() => { const m = new Map(); return { getItem: k => m.has(k)?m.get(k):null, setItem:(k,v)=>m.set(k,String(v)), removeItem:k=>m.delete(k) }; })(),
  alert: () => {}, confirm: () => true, window: {}
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);
function load(f) { vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), sandbox, { filename: f }); }

load('buffett_data.js');
load('plan_data.js');
load('js/policy.js');      // 提供 escapeHTML
load('js/buffett.js');
load('js/plan_diff.js');

console.log('--- 巴菲特指数数据 ---');
const bd = sandbox.getBuffettData();
check('BUFFETT_DATA 存在', !!bd);
check('年份 15 个（2011–2025）', bd.years && bd.years.length === 15, bd.years && bd.years.length);
check('ratio 与 years 等长', bd.ratio && bd.ratio.length === 15);
check('gdp 与 years 等长', bd.gdp && bd.gdp.length === 15);
check('末值=2025 年 82.5%', bd.ratio[14] === 82.5, bd.ratio[14]);
check('市值计算 2025≈115.5万亿', sandbox.buffettMarketCap(82.5, 140.0) === 115.5, sandbox.buffettMarketCap(82.5, 140.0));
check('区域判定 82.5%→合理', /合理/.test(sandbox.buffettZoneOf(82.5, bd.zones).label), sandbox.buffettZoneOf(82.5, bd.zones));
check('区域判定 40%→深度低估', /深度低估/.test(sandbox.buffettZoneOf(40, bd.zones).label));

console.log('--- 巴菲特指数卡片渲染 ---');
const bCard = sandbox.renderBuffettIndicatorCard();
check('卡片含 SVG 图', bCard.indexOf('buffett-chart-svg') >= 0);
check('卡片含面积+折线', bCard.indexOf('buffett-area') >= 0 && bCard.indexOf('buffett-line') >= 0);
check('卡片含末值 82.5%', bCard.indexOf('82.5%') >= 0);
check('卡片含合理区间解读', bCard.indexOf('合理区间') >= 0);
check('卡片含历史极值(2007/144)', bCard.indexOf('144') >= 0);
const bChart = sandbox.renderBuffettChart(bd.years, bd.ratio, bd.gdp, bd.thresholds, bd.zones);
check('图表 polyline 存在', bChart.indexOf('<polyline') >= 0);
check('图表阈值线(虚线)存在', bChart.indexOf('buffett-thresh') >= 0);
check('图表区域带存在', bChart.indexOf('buffett-zone-fair') >= 0);

console.log('--- 重点规划数据 ---');
const plans = sandbox.getNationalPlans();
check('NATIONAL_PLANS 3 个规划', plans.length === 3, plans.length);
check('含十二五/十三五/十四五', plans[0].name === '十二五规划' && plans[1].name === '十三五规划' && plans[2].name === '十四五规划');
check('十二五含 15 项指标', plans[0].targets.length === 15, plans[0].targets.length);
check('指导思想为逐字原文(十二五含"以科学发展为主题")', plans[0].guiding.indexOf('以科学发展为主题') >= 0);
check('指导思想为逐字原文(十四五含"双循环")', plans[2].guiding.indexOf('双循环') >= 0);

console.log('--- 规划逐字对比渲染 ---');
const pDiff = sandbox.renderPlanLiteralDiff();
check('含三规划指标对比表', pDiff.indexOf('plan-target-table') >= 0);
check('指标表含 GDP 年均增长', pDiff.indexOf('GDP 年均增长') >= 0);
check('含发展理念演进', pDiff.indexOf('plan-phil-row') >= 0);
check('含逐字 diff 块', pDiff.indexOf('plan-diff-block') >= 0);
check('diff 产生删除(红)标注', pDiff.indexOf('plan-diff-del') >= 0);
check('diff 产生新增(绿)标注', pDiff.indexOf('plan-diff-add') >= 0);
check('diff 含 gov.cn 来源', pDiff.indexOf('gov.cn') >= 0);

console.log('--- 句级 LCS diff 正确性 ---');
// 十二五→十三五：指导思想为换代式整体重写，应无逐句保留（same=0），且全部旧句标删、新句标增
const d1213 = sandbox.planClauseDiff(plans[0].guiding, plans[1].guiding);
const same1213 = d1213.A.filter((c,i)=>d1213.inA[i]).length;
check('十二五↔十三五 为整体重写(保留句=0)', same1213 === 0, same1213);
check('十二五↔十三五 全部旧句标删', d1213.A.every((c,i)=>!d1213.inA[i]));
check('十二五↔十三五 全部新句标增', d1213.B.every((c,j)=>!d1213.inB[j]));
// 十三五→十四五：应存在大量逐句保留（same>0），证明是"延续+改写"而非整体重写
const d1314 = sandbox.planClauseDiff(plans[1].guiding, plans[2].guiding);
const same1314 = d1314.A.filter((c,i)=>d1314.inA[i]).length;
check('十三五↔十四五 存在逐句保留(>0)', same1314 > 0, same1314);
// 十四五新增"推动高质量发展"/"双循环"/"统筹发展和安全"应作为 add
const bFlow1415 = sandbox.renderClauseFlow(d1314.B, d1314.inB, 'add');
check('十四五 新增"以推动高质量发展为主题"', bFlow1415.indexOf('以推动高质量发展为主题') >= 0);
check('十四五 新增"双循环"', bFlow1415.indexOf('双循环') >= 0);
check('十四五 新增"统筹发展和安全"', bFlow1415.indexOf('统筹发展和安全') >= 0);

console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
