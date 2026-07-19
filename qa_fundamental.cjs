// 基本面完善（财务趋势图 / 盈利与质量 / 行业赛道趋势与同业）冒烟测试
// 覆盖：renderFinancialTrendCard / renderProfitQualityCard / renderIndustryCard /
//       computeSampleStats / percentileRank / yoyCls / INDUSTRY_DATA / renderFundamentalPanel 全路径
// 加载方式：vm 沙箱 + 假 DOM；calcSixGate/calcIntrinsicValues 以桩提供（与 qa_tech_signals 同策略），
// 新卡均直接读 real_data.js 真实字段 + INDUSTRY_DATA，不依赖桩。
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = __dirname;

let pass = 0, fail = 0;
const fails = [];
function check(name, cond, extra) {
  if (cond) { pass++; }
  else { fail++; fails.push(name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : '')); }
}
function load(file, sandbox) {
  const code = fs.readFileSync(path.join(ROOT, file), 'utf8');
  vm.runInContext(code, sandbox, { filename: file });
}
function loadCapture(file, idName) {
  let code = fs.readFileSync(path.join(ROOT, file), 'utf8');
  code += '\n;globalThis.' + idName + ' = (typeof ' + idName + ' !== "undefined") ? ' + idName + ' : null;';
  vm.runInContext(code, sandbox, { filename: file });
}

// ---- 假 DOM ----
function makeEl() {
  const el = {
    _html: '',
    set innerHTML(v) { this._html = v; },
    get innerHTML() { return this._html; },
    appendChild(c) { this._html += (c && c._html ? c._html : ''); },
    insertBefore(node) { const h = node && node._html ? node._html : ''; this._html = h + this._html; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  return el;
}
const els = {};
const document = {
  getElementById(id) { if (!els[id]) els[id] = makeEl(); return els[id]; },
  createElement() { return makeEl(); },
};

const sandbox = {
  console, document,
  showDetail: function () {}, renderDetail: function () {},
  calcSixGate: function () { return { noData: true }; },
  calcIntrinsicValues: function () { return []; },
  getIVJudge: function () { return { text: '', cls: '' }; },
  saveSettings: function () {},
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);

loadCapture('real_data.js', 'REAL_STOCK_DATA');
sandbox.allStocks = sandbox.REAL_STOCK_DATA;
loadCapture('industry_data.js', 'INDUSTRY_DATA');
loadCapture('business_segments.js', 'BUSINESS_SEGMENTS');
load('js/panels.js', sandbox);
// 真实 sixgate 引擎（提供含 gates 数组的 calcSixGate，renderLinkageCard 依赖 six.gates[4]）
try { load('js/sixgate.js', sandbox); } catch (e) { /* 失败时回退桩 */ }

const P = sandbox;
const all = P.allStocks;

// 选取代表性股票
const byd = all.find(function (x) { return x.symbol === '002594.SZ'; });       // 有 annual_financials + sixgate
const wuxi = all.find(function (x) { return x.symbol === '603259.SH'; });       // A股，sixgate 存在
const alibaba = all.find(function (x) { return x.symbol === '09988.HK'; });     // 港股，sixgate 为 null
check('样本含比亚迪', !!byd);
check('样本含药明康德(A股)', !!wuxi && wuxi.sixgate !== null);
check('样本含阿里巴巴(港股·sixgate null)', !!alibaba && alibaba.sixgate === null);

// ---- 1. INDUSTRY_DATA 完整性 ----
const idKeys = Object.keys(P.INDUSTRY_DATA || {});
check('INDUSTRY_DATA 覆盖全部 14 只', idKeys.length === all.length, idKeys.length);
const validPhase = ['hot', 'warm', 'neutral', 'cool'];
check('每条约有 industry + 合法 phaseCls + peers', all.every(function (s) {
  const d = P.INDUSTRY_DATA[s.symbol];
  return d && d.industry && d.phase && validPhase.indexOf(d.phaseCls) >= 0 && Array.isArray(d.peers) && d.peers.length > 0;
}));
// 4 个已检索行业须有真实锚点（新能源/保险/光伏储能/创新药）
['002594.SZ', '601318.SH', '300274.SZ', '600276.SH'].forEach(function (sym) {
  const d = P.INDUSTRY_DATA[sym];
  check('INDUSTRY_DATA ' + sym + ' 含已溯源锚点', d && Array.isArray(d.anchors) && d.anchors.length > 0 && d.anchors.every(function (a) { return a.year && a.text && a.src; }));
});

// ---- 2. renderFinancialTrendCard（真实 annual_financials） ----
const trendHTML = P.renderFinancialTrendCard(byd, '¥', false);
check('财务趋势卡标题', trendHTML.indexOf('财务趋势') >= 0);
check('财务趋势卡含年份标签', trendHTML.indexOf('2023') >= 0 && trendHTML.indexOf('2024') >= 0 && trendHTML.indexOf('2025') >= 0);
check('财务趋势卡含营收/净利润图例', trendHTML.indexOf('ft-rev') >= 0 && trendHTML.indexOf('ft-prof') >= 0);
check('财务趋势卡标注真实数据源', trendHTML.indexOf('real_data.js') >= 0 && trendHTML.indexOf('annual_financials') >= 0);
check('财务趋势卡含同比增速列', trendHTML.indexOf('营收YoY') >= 0 && trendHTML.indexOf('净利YoY') >= 0);
// 缺失数据降级
const fakeNoAf = { symbol: 'X.SH', annual_financials: null };
check('财务趋势卡缺失数据降级', P.renderFinancialTrendCard(fakeNoAf, '¥', false).indexOf('缺失') >= 0);

// ---- 3. renderProfitQualityCard（真实 sixgate） ----
const pqHTML = P.renderProfitQualityCard(byd, '¥', false);
check('盈利质量卡标题', pqHTML.indexOf('盈利与质量') >= 0);
check('盈利质量卡含核心比率', pqHTML.indexOf('毛利率') >= 0 && pqHTML.indexOf('ROE') >= 0 && pqHTML.indexOf('资产负债率') >= 0);
check('盈利质量卡含优/良/警标签', pqHTML.indexOf('pq-good') >= 0 && pqHTML.indexOf('pq-warn') >= 0);
check('盈利质量卡标注 sixgate 数据源', pqHTML.indexOf('sixgate') >= 0);
// 衍生提示：比亚迪 ocf_to_profit=1.75>1 且有 ROE 等，应至少有一条 note 或至少渲染 notes 容器
check('盈利质量卡含衍生提示区', pqHTML.indexOf('pq-notes') >= 0);
// sixgate 为 null → 灰卡（以港股阿里巴巴验证）
const pqNull = P.renderProfitQualityCard(alibaba, '¥', false);
check('盈利质量卡 sixgate 缺失降级', pqNull.indexOf('缺失') >= 0);

// ---- 4. computeSampleStats / percentileRank / yoyCls ----
const stats = P.computeSampleStats();
check('样本 PE 分布 n>=2', stats.pe && stats.pe.n >= 2, stats.pe && stats.pe.n);
check('样本 ROE 分布 n>=2', stats.roe && stats.roe.n >= 2, stats.roe && stats.roe.n);
check('样本 营收增速 分布 n>=2', stats.rg && stats.rg.n >= 2, stats.rg && stats.rg.n);
check('样本 负债率 分布 n>=2', stats.dr && stats.dr.n >= 2, stats.dr && stats.dr.n);
const sorted = [10, 20, 30, 40, 50];
check('percentileRank 极小值→0', P.percentileRank(sorted, 5) === 0);
check('percentileRank 极大值→100', P.percentileRank(sorted, 99) === 100);
check('percentileRank 中位→~50', Math.abs(P.percentileRank(sorted, 30) - 50) <= 15, P.percentileRank(sorted, 30));
check('yoyCls 正→up 负→down 空→""', P.yoyCls(5) === 'up' && P.yoyCls(-5) === 'down' && P.yoyCls(null) === '');

// ---- 5. renderIndustryCard（真实数据 + 样本分位） ----
const indHTML = P.renderIndustryCard(byd);
check('行业卡标题', indHTML.indexOf('行业赛道') >= 0);
check('行业卡含真实行业名', indHTML.indexOf('新能源汽车') >= 0);
check('行业卡含阶段徽标', indHTML.indexOf('ind-phase') >= 0 && indHTML.indexOf('phase-hot') >= 0);
check('行业卡含同业标杆(真实公司)', indHTML.indexOf('特斯拉') >= 0 && indHTML.indexOf('宁德时代') >= 0);
check('行业卡含已溯源锚点', indHTML.indexOf('ind-anchor') >= 0 && indHTML.indexOf('乘联会') >= 0);
check('行业卡含样本内对比(PE/ROE/营收增速/负债率)', indHTML.indexOf('PE(TTM)') >= 0 && indHTML.indexOf('ROE') >= 0 && indHTML.indexOf('营收增速') >= 0 && indHTML.indexOf('负债率') >= 0);
check('行业卡含分位条', indHTML.indexOf('ind-cmp-fill') >= 0);
// 缺失 INDUSTRY_DATA 条目 → 降级不崩
const fakeNoInd = { symbol: 'NOPE.SH', pe_ttm: 20, sixgate: { roe: 10, revenue_growth: 5, debt_ratio: 55 } };
const indNull = P.renderIndustryCard(fakeNoInd);
check('行业卡缺失条目降级', indNull.indexOf('—') >= 0 && indNull.indexOf('待接入') >= 0);

// ---- 5b. 业务板块构成与行业判断（BUSINESS_SEGMENTS 真实营收拆分）----
const bizHTML = P.renderIndustryCard(byd);
check('行业卡含「业务板块构成与行业判断」', bizHTML.indexOf('业务板块构成与行业判断') >= 0);
check('业务板块判断含真实板块名(比亚迪·交通运输设备及电气制造业)', bizHTML.indexOf('交通运输设备及电气制造业') >= 0);
check('业务板块判断给出集中度结论(高度集中于主业)', bizHTML.indexOf('高度集中于主业') >= 0);
check('业务板块判断含 HHI 指标', bizHTML.indexOf('HHI') >= 0);
check('业务板块判断联动行业标签(新能源汽车)', bizHTML.indexOf('新能源汽车') >= 0);
check('业务板块判断含毛利率列', bizHTML.indexOf('毛利') >= 0);
// 港股阿里巴巴：business_segments.js 暂无其条目 → 应优雅降级(待接入)，不崩
const bizAli = P.renderIndustryCard(alibaba);
check('阿里的业务板块判断渲染(降级·待接入)', bizAli.indexOf('业务板块构成与行业判断') >= 0 && bizAli.indexOf('待接入') >= 0);
// 中国平安 by_industry 为空 → 回退 by_product，仍应渲染板块判断
const paFind = all.find(function (x) { return x.symbol === '601318.SH'; });
const bizPA = P.renderIndustryCard(paFind);
check('平安 by_industry 空时回退 by_product 仍渲染', bizPA.indexOf('业务板块构成与行业判断') >= 0 && bizPA.indexOf('真实·产品拆分') >= 0);

// ---- 6. renderFundamentalPanel 全路径不崩 + 注入新卡 ----
function runPanel(stk) {
  const el = P.document.getElementById('tab-fund');
  el.innerHTML = '';
  try { P.renderFundamentalPanel(stk); return el.innerHTML; } catch (e) { return 'THROW:' + e.message; }
}
const fByd = runPanel(byd);
check('renderFundamentalPanel(比亚迪) 不抛错', fByd.indexOf('THROW') < 0, fByd.slice(0, 60));
check('面板注入 财务趋势卡 #fundTrend', fByd.indexOf('id="fundTrend"') >= 0);
check('面板注入 盈利质量卡 #fundProfitQuality', fByd.indexOf('id="fundProfitQuality"') >= 0);
check('面板注入 行业卡 #fundIndustryCard', fByd.indexOf('id="fundIndustryCard"') >= 0);
const fWuxi = runPanel(wuxi);
check('renderFundamentalPanel(药明·A股) 不抛错', fWuxi.indexOf('THROW') < 0, fWuxi.slice(0, 60));
check('药明面板仍含三张新卡', fWuxi.indexOf('id="fundTrend"') >= 0 && fWuxi.indexOf('id="fundProfitQuality"') >= 0 && fWuxi.indexOf('id="fundIndustryCard"') >= 0);
const fAli = runPanel(alibaba);
check('renderFundamentalPanel(阿里·港股) 不抛错', fAli.indexOf('THROW') < 0, fAli.slice(0, 60));
check('阿里面板含财务趋势(港股有 annual_financials)', fAli.indexOf('id="fundTrend"') >= 0);

// ---- 7. 无数据占位诚实化（不泄露内部槽位名 / 开发者用语）----
// 7a. 政策卡：原"待接入（槽位 s.policy.timeline）"泄露内部槽位名 → 改为诚实文案 + 指向行业赛道卡
const polHTML = P.renderPolicyPlaceholder(byd);
check('政策卡不泄露内部槽位名 s.policy.timeline', polHTML.indexOf('s.policy.timeline') < 0);
check('政策卡诚实标注"暂无政策事件时间线数据"', polHTML.indexOf('该个股暂无政策事件时间线数据') >= 0);
check('政策卡引导至真实行业阶段（行业赛道）', polHTML.indexOf('行业赛道') >= 0 && polHTML.indexOf('ind-phase') >= 0);
check('政策卡不伪造"倾向"标签（中性未标·待接入）', polHTML.indexOf('（待接入）') < 0);
// 7b. 买卖资金卡：原"数据槽位：s.capital_flow（…待接入）"泄露槽位名 → 改为诚实标注离线未接入
const capHTML = P.renderCapitalCard(byd);
check('买卖资金卡不泄露内部槽位名 s.capital_flow', capHTML.indexOf('s.capital_flow') < 0 && capHTML.indexOf('数据槽位') < 0);
check('买卖资金卡诚实标注离线原型未接入', capHTML.indexOf('离线原型未接入') >= 0 || capHTML.indexOf('未接入（离线原型）') >= 0);

// ---- 汇总 ----
console.log('\n==== qa_fundamental 结果 ====');
console.log('PASS ' + pass + ' / FAIL ' + fail);
if (fail) {
  console.log('\n失败项：');
  fails.forEach(function (f) { console.log('  - ' + f); });
  process.exit(1);
} else {
  console.log('全部通过 ✅');
}
