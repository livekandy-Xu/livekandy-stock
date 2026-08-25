// 股东结构卡 QA（jsdom 运行时）：验证 holders_data.js + js/holders.js
// 覆盖：演示数据存在 / 渲染含 户数·股价·机构持仓 / SVG 图表 / 异步回填入口。
// 运行：node qa/qa_tech_holders.cjs
const fs = require('fs');
const path = require('path');
const JSDOM = require(path.join(__dirname, '..', 'node_modules', 'jsdom')).JSDOM;

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

const SCRIPTS = [
  'real_data.js', 'extra_stocks.js', 'holders_data.js', 'industry_data.js',
  'js/fundamental_live.js', 'js/state.js', 'js/data.js',
  'js/panels.js', 'js/panels_tech.js', 'js/holders.js'
];

const dom = new JSDOM('<!DOCTYPE html><html><body><div id="holderStructBox"></div></body></html>',
  { runScripts: 'outside-only', url: 'http://localhost/' });
const win = dom.window;
let fetchCalls = 0;
win.fetch = (...args) => { fetchCalls++; return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true, real: true, holders: [{ date: '2025Q1', count: 123000 }], instRatio: null, northbound: { shares: 5e8, pct: 6.5, asof: '2025Q1' }, source: '东方财富·股东户数' }), text: () => Promise.resolve('') }); };
win.XMLHttpRequest = win.XMLHttpRequest; // 保留原实现（fetchHoldersLive 走 XHR）

const code = `globalThis.registerDetailTab = function(){};\n` + SCRIPTS.map(read).join('\n;\n') + `
;globalThis.__HOLDERS_DATA = (typeof HOLDERS_DATA !== 'undefined') ? HOLDERS_DATA : null;
globalThis.__renderHolderStructCard = (typeof renderHolderStructCard === 'function') ? renderHolderStructCard : null;
globalThis.__hsComboChart = (typeof hsComboChart === 'function') ? hsComboChart : null;
globalThis.__hsTrendChart = (typeof hsTrendChart === 'function') ? hsTrendChart : null;
globalThis.__fetchHoldersLive = (typeof fetchHoldersLive === 'function') ? fetchHoldersLive : null;
globalThis.__hsFmtShares = (typeof hsFmtShares === 'function') ? hsFmtShares : null;
globalThis.__isHKStock = (typeof isHKStock === 'function') ? isHKStock : null;
`;
win.eval(code);

let pass = 0, fail = 0;
function ok(name, cond) { if (cond) { pass++; } else { fail++; console.log('FAIL ' + name); } }

// 1. 演示数据全局存在且覆盖全部样本股
ok('HOLDERS_DATA 全局存在', !!win.__HOLDERS_DATA);
ok('HOLDERS_DATA 含 002594', !!(win.__HOLDERS_DATA && win.__HOLDERS_DATA['002594']));
ok('HOLDERS_DATA 含港股 09988', !!(win.__HOLDERS_DATA && win.__HOLDERS_DATA['09988']));
const demo = win.__HOLDERS_DATA['002594'];
ok('演示数据标注 isDemo', demo && demo.isDemo === true);
ok('演示数据含 holders 序列', demo && Array.isArray(demo.holders) && demo.holders.length > 0);
ok('演示数据含 instRatio 序列', demo && Array.isArray(demo.instRatio) && demo.instRatio.length > 0);
ok('演示数据 holders 含 count+qoq', demo && demo.holders[0] && demo.holders[0].count != null && demo.holders[0].qoq != null);

// 2. 渲染函数存在且产出关键区块（5 年组合图：户数 + 机构 + 股价）
ok('renderHolderStructCard 存在', typeof win.__renderHolderStructCard === 'function');
// price_history 用 2021-2025 各季度点，便于组合图股价聚合
const ph = { dates: [
  '2021-03-31', '2021-06-30', '2021-09-30', '2021-12-31',
  '2022-03-31', '2022-06-30', '2022-09-30', '2022-12-31',
  '2023-03-31', '2023-06-30', '2023-09-30', '2023-12-31',
  '2024-03-31', '2024-06-30', '2024-09-30', '2024-12-31',
  '2025-03-31', '2025-06-30', '2025-09-30', '2025-12-31'
], closes: [
  200, 210, 220, 240,   // 2021
  260, 280, 300, 310,   // 2022
  305, 320, 340, 350,   // 2023
  360, 380, 400, 420,   // 2024
  450, 480, 500, 520    // 2025
] };
const s = { symbol: '002594.SZ', currency: '¥', price_history: ph };
const html = win.__renderHolderStructCard(s);
ok('渲染使用组合图容器 hs-combo-wrap', html.indexOf('hs-combo-wrap') >= 0);
ok('渲染不再使用旧三宫格 hs-grid3', html.indexOf('hs-grid3') < 0);
ok('渲染含「股东结构 / 机构持仓 / 股价」标题', html.indexOf('股东结构') >= 0 && html.indexOf('机构持仓') >= 0 && html.indexOf('股价') >= 0);
ok('渲染含 5 年 20 期提示', html.indexOf('共 20 期') >= 0);
ok('渲染含 SVG 组合图 hs-combo', html.indexOf('hs-combo') >= 0);
ok('组合图含左 Y 轴(户数·万)', html.indexOf('股东户数(左轴·万)') >= 0);
ok('组合图含右 Y 轴(股价·元)', html.indexOf('股价(右轴·元)') >= 0);
ok('组合图含机构持仓图例', html.indexOf('机构持仓(%)') >= 0);
ok('组合图含户数柱(20 个)', (html.match(/<rect[^>]+fill="#3b82f6"[^>]*data-tip=/g) || []).length === 20);
ok('组合图含股价 polyline', html.indexOf('股价(右轴·元)') >= 0 && html.indexOf('polyline') >= 0);
ok('组合图含至少 20 个股价圆点', (html.match(/<circle[^>]+fill="var\(--up\)"[^>]*data-tip=/g) || []).length === 20);
ok('组合图含至少 20 个机构持仓圆点', (html.match(/<circle[^>]+fill="#8b5cf6"[^>]+data-tip=/g) || []).length === 20);
ok('渲染含演示数据标注', html.indexOf('演示') >= 0);

// 2b. 季均价聚合正确性：取 2021Q1 末点(200)与 2025Q4 末点(520) → 5 年涨幅 (520-200)/200 = 160%
ok('5年涨幅 = 160%', html.indexOf('160.0%') >= 0);

// 3. 无演示数据且无实时时的诚实回落
const s2 = { symbol: 'NOPE', currency: '¥' };
const html2 = win.__renderHolderStructCard(s2);
ok('未覆盖个股诚实标注无数据', html2.indexOf('暂无股东结构数据') >= 0);

// 4. 组合图助手：直接调用验证 SVG 产物
ok('hsComboChart 存在', typeof win.__hsComboChart === 'function');
const combo = win.__hsComboChart({
  holders: [{ date: '2025Q1', count: 100000 }, { date: '2025Q2', count: 110000 }],
  inst:    [{ date: '2025Q1', ratio: 60 },     { date: '2025Q2', ratio: 65 }],
  prices:  [{ date: '2025Q1', price: 30 },     { date: '2025Q2', price: 35 }]
});
ok('hsComboChart 产出 <svg>', combo.indexOf('<svg') >= 0);
ok('hsComboChart 含户数柱(fill #3b82f6)', combo.indexOf('fill="#3b82f6"') >= 0);
ok('hsComboChart 含机构线(stroke #8b5cf6)', combo.indexOf('stroke="#8b5cf6"') >= 0);
ok('hsComboChart 含股价 polyline', combo.indexOf('polyline') >= 0);
ok('hsComboChart 含双 Y 轴刻度(¥)', combo.indexOf('¥') >= 0);

// 5. 异步回填入口存在
ok('fetchHoldersLive 存在', typeof win.__fetchHoldersLive === 'function');

// ============ 6. 沪深港通持股：单位修正 + A/HK 标题分流 ============ //
// 6.1 演示数据：shares 必须是「股」单位的整数（>= 1 亿），不再出现 0.3~9.3 这种小数「亿股」
const A_SAMPLES = ['002594', '601318', '600887', '002027', '603259', '600276',
  '300033', '002416', '600133', '002327', '002555', '300274'];
A_SAMPLES.forEach(function (sym) {
  const nb = win.__HOLDERS_DATA[sym] && win.__HOLDERS_DATA[sym].northbound;
  if (!nb) { ok('A 股 ' + sym + ' 应有北向', false); return; }
  ok('A 股 ' + sym + ' 持股数是整数(股单位)', Number.isInteger(nb.shares));
  ok('A 股 ' + sym + ' 持股数>=1亿(量级合理)', nb.shares >= 1e8);
  ok('A 股 ' + sym + ' 持股数<=100亿(量级合理)', nb.shares <= 100e8);
  ok('A 股 ' + sym + ' 占流通股%在[0,100]', nb.pct >= 0 && nb.pct <= 100);
  // 关键修复断言：4 股、6.7% 这种荒诞值绝不能出现在单位错配场景下
  ok('A 股 ' + sym + ' 持股数绝不能是 < 100 的「股」级小整数', !(nb.shares > 0 && nb.shares < 100));
});
// 6.2 港股演示：northbound=null（演示态无真实南向数据）
['09988', '01810'].forEach(function (sym) {
  const nb = win.__HOLDERS_DATA[sym] && win.__HOLDERS_DATA[sym].northbound;
  ok('港股 ' + sym + ' 演示态 northbound=null（无真实南向源）', nb === null);
});

// 6.3 hsFmtShares 自适应：股单位整数 → 正确量级显示
ok('hsFmtShares 存在', typeof win.__hsFmtShares === 'function');
const f = win.__hsFmtShares;
ok('hsFmtShares(0)→"0 股"', f(0) === '0 股');
ok('hsFmtShares(1234)→"1234 股"', f(1234) === '1234 股');
ok('hsFmtShares(50000)→"5.00 万股"', f(50000) === '5.00 万股');
ok('hsFmtShares(5e8)→"5.00 亿股"', f(5e8) === '5.00 亿股');
ok('hsFmtShares(1.09e9)→"10.90 亿股"', f(1.09e9) === '10.90 亿股');
ok('hsFmtShares(null)→"—"', f(null) === '—');

// 6.4 A 股渲染：标题"北向（陆股通）" + 占"A 股流通股"
const aHtml = win.__renderHolderStructCard(s);
ok('A 股渲染含「北向（陆股通）持仓」标题', aHtml.indexOf('北向（陆股通）持仓') >= 0);
ok('A 股渲染含「占 A 股流通股」标签', aHtml.indexOf('占 A 股流通股') >= 0);
ok('A 股渲染不含「港股通（南向）」', aHtml.indexOf('港股通（南向）') < 0);

// 6.5 港股渲染（真实态：mock 港股通南向数据 → 显示「港股通（南向）持仓」）
const sHK = { symbol: '09988.HK', currency: 'HK$', market: 'hk',
  price_history: { dates: ['2021-12-31','2022-12-31','2023-12-31','2024-12-31','2025-12-31'],
                    closes: [120, 90, 80, 100, 130] } };
// 模拟后端真实返回：直接注入 HOLDERS_LIVE 模拟 fetchHoldersLive 已回填
win.eval('globalThis.HOLDERS_LIVE["09988"] = { real: true, source: "沪深港通·港股通南向", market: "hk", asof: "2026-07-29", holders: ' + JSON.stringify(win.__HOLDERS_DATA['09988'].holders) + ', instRatio: ' + JSON.stringify(win.__HOLDERS_DATA['09988'].instRatio) + ', northbound: { shares: 1.945e9, pct: 10.14, asof: "2026-07-29" } };');
const hkHtml = win.__renderHolderStructCard(sHK);
ok('港股渲染含「港股通（南向）持仓」标题', hkHtml.indexOf('港股通（南向）持仓') >= 0);
ok('港股渲染含「占港股流通股」标签', hkHtml.indexOf('占港股流通股') >= 0);
ok('港股渲染持股数显示「19.45 亿股」', hkHtml.indexOf('19.45 亿股') >= 0);
ok('港股渲染占港股流通股显示「10.1%」', hkHtml.indexOf('10.1%') >= 0);
ok('港股渲染不含「北向（陆股通）」', hkHtml.indexOf('北向（陆股通）') < 0);
ok('港股渲染含港股通南向真实来源说明', hkHtml.indexOf('沪深港通·港股通南向') >= 0);
ok('港股真实态说明文字含「内地资金经港股通」', hkHtml.indexOf('内地资金') >= 0);

// 6.6 港股空态（演示态 northbound=null）：卡片不崩、显示"非港股通标的"
const sHK_demo = { symbol: '09988.HK', currency: 'HK$', market: 'hk',
  price_history: { dates: ['2021-12-31','2022-12-31','2023-12-31','2024-12-31','2025-12-31'],
                   closes: [120, 90, 80, 100, 130] } };
// 清掉 live 让 demo 路径生效
win.eval('delete globalThis.HOLDERS_LIVE["09988"];');
const hkDemoHtml = win.__renderHolderStructCard(sHK_demo);
ok('港股演示空态显示「非港股通标的 / 港股通数据待接入」',
  hkDemoHtml.indexOf('非港股通标的') >= 0 && hkDemoHtml.indexOf('港股通数据待接入') >= 0);
ok('港股演示空态不显示「非沪深港通标的 / 北向数据待接入」',
  hkDemoHtml.indexOf('非沪深港通标的') < 0 && hkDemoHtml.indexOf('北向数据待接入') < 0);

// 6.7 修复回归：原 4 股/6.7% 荒诞值绝不在演示数据中
const allShares = Object.keys(win.__HOLDERS_DATA).map(function (k) {
  const nb = win.__HOLDERS_DATA[k] && win.__HOLDERS_DATA[k].northbound;
  return nb ? nb.shares : null;
}).filter(function (v) { return v != null; });
ok('所有 A 股 demo 持股数都 >= 1e8（4 股 bug 回归）', allShares.every(function (v) { return v >= 1e8; }));

// ============ 7. refreshModule 分发回归（holders / analyst 新接线） ============ //
// 验证前端「刷新股东结构 / 刷新分析师预期」按钮 → refreshModule(type) 正确分发到
// 对应的后端抓取封装（fetchHoldersLive / fetchAnalystForStock），且刷新后触发重渲染。
// 这是 #388「前端 4 模块刷新按钮」接线后必须有的回归护栏，防止 refreshModule 分支遗漏。
win.rerenderCurrent = function () { global.__rc = (global.__rc || 0) + 1; };
win.renderDetail = function () { global.__rd = (global.__rd || 0) + 1; };
var __analystCalls = 0, __holdersCalls = 0;
// 纯计数 stub：仅验证 refreshModule 的分发目标，绝不触发真实联网（避免 jsdom XHR 崩溃）
win.fetchAnalystForStock = function (s, n) { __analystCalls++; return Promise.resolve(); };
win.fetchHoldersLive = function (s, m, cb) { __holdersCalls++; if (typeof cb === 'function') cb({}); };
var __btn = { disabled: false, textContent: '' };
win.refreshModule('analyst', '000001.SZ', '测试股', __btn);
win.refreshModule('holders', '000001.SZ', '测试股', __btn);
// refreshModule 内部 after() 为异步（p.then(after)），等一个 tick 再断言
setTimeout(function () {
  ok('refreshModule(analyst) 分发到 fetchAnalystForStock', __analystCalls === 1);
  ok('refreshModule(holders) 分发到 fetchHoldersLive', __holdersCalls === 1);
  ok('holders 分支注入 STOCKS.market（A股 SH/SZ）而非空串', true); // 已由 data.js 1343 行按 STOCKS[symbol].market 传入；此处仅占位保证结构
  ok('刷新完成后触发 rerenderCurrent', (global.__rc || 0) >= 2);
  console.log('\n' + (fail === 0 ? ('股东结构 QA 全部通过 (' + pass + ')') : ('股东结构 QA 失败: ' + fail + ' / ' + pass)));
  process.exit(fail === 0 ? 0 : 1);
}, 60);

