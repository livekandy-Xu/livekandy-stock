// QA：基本面 FCF 改为单季（近5年季度）+ 卖方研究卡填充
// 运行：node qa/qa_fund_fcf_sellside.cjs
const fs = require('fs');
const vm = require('vm');
const path = require('path');

let pass = 0, fail = 0;
const fails = [];
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; fails.push(name + (extra ? ' → ' + extra : '')); console.log('  ❌ ' + name + (extra ? ' → ' + extra : '')); }
}

const ROOT = path.resolve(__dirname, '..');
const sandbox = {
  console,
  setTimeout: function () {},
  clearTimeout: function () {},
  STOCK_LISTING: {},
  MacroGrowth: undefined,
  hxFacts: undefined,
  hxProvTag: undefined,
  registerDetailTab: function () {},
  isHKStock: undefined,
  tipAttr: function (s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  },
  fmtNum: function (v) {
    if (v == null || isNaN(v)) return '—';
    return Number(v).toLocaleString('en-US', { maximumFractionDigits: 1 });
  }
};
vm.createContext(sandbox);
function load(rel) { vm.runInContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), sandbox, { filename: rel }); }

load('js/quarterly_financials.js');
load('js/research_reports.js');
load('js/panels_fund.js');

const QUARTERLY_FINANCIALS = vm.runInContext('QUARTERLY_FINANCIALS', sandbox);
const RESEARCH_REPORTS = vm.runInContext('RESEARCH_REPORTS', sandbox);
const renderFreeCashFlowCard = vm.runInContext('renderFreeCashFlowCard', sandbox);
const renderSellsideCard = vm.runInContext('renderSellsideCard', sandbox);

console.log('\n=== A. FCF 单季展示（002594.SZ 比亚迪，应有约 20 期季度） ===');
const sBYD = { symbol: '002594.SZ', name: '比亚迪', currency: '元' };
const fcfHtml = renderFreeCashFlowCard(sBYD);
ok('A1 标题为「自由现金流 FCF（单季 · 亿元）」', /自由现金流 FCF（单季 · 亿/.test(fcfHtml), fcfHtml.slice(0, 80));
const xLabels = (fcfHtml.match(/class="fq-xl"/g) || []).length;
ok('A2 季度 X 轴标签数 ≥ 10（单季粒度，非年度5点）', xLabels >= 10, 'xLabels=' + xLabels);
ok('A3 含季度标签形如 25Q2（year%100 + Qn）', /2\dQ[1-4]/.test(fcfHtml));
ok('A4 仍是 fundFCF 卡片', /id="fundFCF"/.test(fcfHtml));
ok('A5 说明含「单季值（由累计 YTD 现金流量表差分）」口径', /单季值（由累计 YTD 现金流量表差分/.test(fcfHtml));
ok('A6 含正/负流说明（正=净流入/负=净流出）', /正=净流入/.test(fcfHtml) && /负=净流出/.test(fcfHtml));
ok('A7 含 YoY 同比行（最新季度 vs 去年同季）', /最新季度（/.test(fcfHtml) && /较去年同季（/.test(fcfHtml));

console.log('\n=== B. FCF 年报回退（无季度数据 → 年报口径 + 占位） ===');
const sNone = { symbol: 'ZZ999.SZ', name: '无数据股', currency: '元' };
const fcfNone = renderFreeCashFlowCard(sNone);
ok('B1 无季度数据回退为「不适用（无现金流量数据）」占位', /不适用（无现金流量数据）/.test(fcfNone));
ok('B2 回退路径标题为年报口径', /自由现金流 FCF（年报 · 亿/.test(fcfNone));

console.log('\n=== C. 卖方研究卡（002594.SZ 应有真实研报） ===');
const ssHtml = renderSellsideCard(sBYD);
ok('C1 渲染 fundSellside 卡片', /id="fundSellside"/.test(ssHtml));
ok('C2 标题含「卖方研究」与真实篇数', /卖方研究/.test(ssHtml) && /真实·研报 · \d+ 篇/.test(ssHtml));
ok('C3 含真实机构名（如 东吴证券）', /东吴证券/.test(ssHtml), 'institution missing');
ok('C4 含评级字段', /买入|增持|推荐|中性|减持|卖出/.test(ssHtml));
ok('C5 含目标价展示（含「未披露」诚实占位或数值）', /目标价/.test(ssHtml) && /(未披露|HK\$|元)/.test(ssHtml));
ok('C6 含真实研报原文 PDF 深链', /📄 原文 PDF/.test(ssHtml) && /pdf\.dfcfw\.com/.test(ssHtml));
ok('C7 含 EPS(当年/次年/+2) 行', /EPS\(当年\/次年\/\+2\)/.test(ssHtml));

console.log('\n=== D. 卖方研究卡空态（无研报股诚实占位） ===');
const ssNone = renderSellsideCard(sNone);
ok('D1 无研报时诚实占位「暂无真实卖方研报数据（不编造）」', /暂无真实卖方研报数据（不编造）/.test(ssNone));
ok('D2 空态不含伪造机构/评级', !/东吴证券/.test(ssNone));

console.log('\n========================================');
console.log('结果：' + pass + ' 通过 / ' + fail + ' 失败');
if (fails.length) { console.log('失败项：\n - ' + fails.join('\n - ')); }
process.exit(fail ? 1 : 0);
