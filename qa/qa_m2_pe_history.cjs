// M2 回归测试（jsdom 运行时）：PEG 行 + 历史 PE(TTM) 走势图（基于真实价格+年报EPS推算）
// 目标：
//   1) calcHistoryPE 正确推算月度 PE 序列（跨年线性插值），数值正确
//   2) calcHistoryPE 边界：价格非真实(has_full_data≠true)/财报<2年/价格点不足 → 返回 null
//   3) updatePEValuation 有数据时渲染 PEG 行 + 双轴 PE 走势 SVG + 当前估值指标
//   4) updatePEValuation 无数据时诚实标「暂无历史估值数据」
//   5) #peValuationBox 容器已注入「内在估值」Tab（M1 分区未被破坏）
// 运行：node qa/qa_m2_pe_history.cjs
const fs = require('fs');
const path = require('path');
const JSDOM = require(path.join(__dirname, '..', 'node_modules', 'jsdom')).JSDOM;

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

const SCRIPTS = [
  'real_data.js','extra_stocks.js','data_cache.js','business_segments.js',
  'policy_data.js','plan_data.js','us_policy_data.js','opinion_data.js',
  'heat_data.js','social_data.js','macro_data.js','buffett_data.js',
  'macro_growth_data.js','celebrity_data.js','management_speech_data.js',
  'industry_data.js','js/fundamental_live.js',
  'js/state.js','js/stocktags.js','js/data.js','js/sidebar.js','js/list.js',
  'js/detail.js','js/panels.js','js/panels_tech.js','js/panels_fund.js',
  'js/panels_sent.js','js/techkline.js','js/policy.js','js/us_policy.js',
  'js/macro.js','js/buffett.js','js/plan_diff.js','js/macro_growth.js',
  'js/celebrity.js','js/intrinsic.js','js/pe_history.js','js/sixgate.js','js/sotp.js',
  'js/buysell.js','js/notes.js','js/research.js','js/research2.js',
  'js/tooltips.js','js/keyboard.js','js/app.js','js/merge_cache.js'
];

const dom = new JSDOM(
  '<!DOCTYPE html><html><body>' +
  '<div class="app"><div class="sidebar" id="sidebarStocks"></div>' +
  '<div class="main" id="mainContent"></div></div></body></html>',
  { runScripts: 'outside-only', url: 'http://localhost/' }
);
const win = dom.window;
win.fetch = (...args) => Promise.resolve({
  ok: true, status: 200,
  json: () => Promise.resolve({}),
  text: () => Promise.resolve(''),
});

const code = SCRIPTS.map(read).join('\n;\n') + `
;globalThis.__showDetail = showDetail;
globalThis.__switchDetailTab = switchDetailTab;
globalThis.__calcHistoryPE = calcHistoryPE;
globalThis.__updatePEValuation = updatePEValuation;
globalThis.__init = (typeof init === 'function') ? init : null;
globalThis.__getAllStocks = () => allStocks;
`;
try { win.eval(code); }
catch (e) { console.error('EVAL FAIL: ' + e.stack); process.exit(1); }
if (typeof win.__init === 'function') {
  try { win.__init(); } catch (e) { console.error('INIT FAIL: ' + e.stack); process.exit(1); }
}

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (extra ? '  >> ' + extra : '')); }
};

// ---- 构造测试股：3 年财报 + 真实价格历史（1100 日 ≈ 3 年） ----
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
const closes = dates.map(() => 100);
// 年度 EPS = profit(亿) / shares(亿股)：2022=5, 2023=6, 2024=7
const goodStock = {
  id: 'TPEG', code: '600519', market: 'sh', name: 'PEG测试', currency: '¥',
  current_price: 100, prev_close: 99, pe_ttm: 30, pb: 5, eps_ttm: 3.33,
  total_market_cap_yi: 1000, total_shares_yi: 10, dividend_yield: 2, dps_ttm: 2,
  annual_dividends: {},
  price_history: { dates, closes },
  annual_financials: {
    '2022': { revenue: 100, profit: 50 },
    '2023': { revenue: 120, profit: 60 },
    '2024': { revenue: 140, profit: 70 },
  },
  has_full_data: true,
};

// 1) calcHistoryPE 数值正确性
const ser = win.__calcHistoryPE(goodStock);
ok('calcHistoryPE 返回月度序列(≥30点)', ser && ser.length >= 30, 'len=' + (ser && ser.length));
ok('calcHistoryPE 首段 PE≈20 (2022 EPS=5, 首年常数)', ser && Math.abs(ser[0].pe - 20) < 0.5, 'pe0=' + (ser && ser[0].pe));
ok('calcHistoryPE 末段 PE≈14.29 (2024 EPS=7)', ser && Math.abs(ser[ser.length - 1].pe - 100 / 7) < 0.5, 'peLast=' + (ser && ser[ser.length - 1].pe));
ok('calcHistoryPE 各点 close 保留', ser && ser.every(r => r.close === 100));

// 2) 边界：价格非真实
const noFull = Object.assign({}, goodStock, { has_full_data: false });
ok('calcHistoryPE 价格非真实 → null', win.__calcHistoryPE(noFull) === null);
// 边界：财报<2年
const oneYear = Object.assign({}, goodStock, { annual_financials: { '2024': { revenue: 140, profit: 70 } } });
ok('calcHistoryPE 财报<2年 → null', win.__calcHistoryPE(oneYear) === null);
// 边界：价格点不足
const shortPh = Object.assign({}, goodStock, { price_history: { dates: dates.slice(0, 50), closes: closes.slice(0, 50) } });
ok('calcHistoryPE 价格点<120 → null', win.__calcHistoryPE(shortPh) === null);

// 3) updatePEValuation 有数据渲染
const box = win.document.createElement('div');
box.id = 'peValuationBox';
win.document.body.appendChild(box);
win.__updatePEValuation(goodStock);
const htmlGood = box.innerHTML;
ok('有数据: 含 PEG 行', htmlGood.indexOf('PEG') >= 0);
ok('有数据: 含历史 PE(TTM) 走势标题', htmlGood.indexOf('历史 PE(TTM)') >= 0);
ok('有数据: 渲染 SVG 折线图', htmlGood.indexOf('<svg') >= 0);
ok('有数据: 含当前估值指标(PE/PB/估算PS)', htmlGood.indexOf('当前 PE') >= 0 && htmlGood.indexOf('估算 PS') >= 0);
ok('有数据: 含推算口径说明', htmlGood.indexOf('年报归母净利润') >= 0);

// 4) updatePEValuation 无数据渲染（复用唯一 peValuationBox）
win.__updatePEValuation(noFull);
ok('无数据: 诚实标「暂无历史估值数据」', box.innerHTML.indexOf('暂无历史估值数据') >= 0);

// 5) #peValuationBox 容器已注入「内在估值」Tab（取真实内置股渲染后切换）
const stocks = win.__getAllStocks() || [];
let containerOk = false;
if (stocks.length) {
  try {
    win.__showDetail(stocks[0].id);
    win.__switchDetailTab('intrinsic');
    containerOk = !!win.document.querySelector('#mainContent #peValuationBox');
  } catch (e) { console.log('   (showDetail 渲染异常: ' + e.message + ')'); }
}
ok('容器 #peValuationBox 注入内在估值 Tab', containerOk);

console.log('\n==== M2 结果: ' + pass + ' 通过 / ' + fail + ' 失败 ====');
process.exit(fail ? 1 : 0);
