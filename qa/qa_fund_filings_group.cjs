const fs = require('fs');
const vm = require('vm');
const code = fs.readFileSync('js/panels_fund.js', 'utf8');
const ctx = {
  console,
  document: { getElementById: () => null },
  window: {},
  ffEsc: s => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'),
  rtFilingTypeLabel: t => t,
  registerDetailTab: () => {},
};
vm.createContext(ctx);
try { vm.runInContext(code, ctx); } catch (e) { console.error('LOAD FAIL:', e.message); process.exit(1); }
if (typeof ctx.renderFundFilingsList !== 'function') { console.error('FAIL: renderFundFilingsList not defined'); process.exit(1); }

// 复刻 600519 真实数据形态：FY2025 年报(全文,period有) + 摘要(other,period NULL) 均 2026-04 披露；2026 Q1；FY2024 年报 2025-04 披露
const items = [
  {doc_id:'a1', symbol:'600519.SH', ann_date:'2026-04-17', title:'贵州茅台2025年年度报告', filing_type:'annual', period:'20251231', source_url:'http://x', pdf_path:'p.pdf', pdf_status:'ok'},
  {doc_id:'a2', symbol:'600519.SH', ann_date:'2026-04-17', title:'贵州茅台2025年年度报告摘要', filing_type:'other', period:null, source_url:'http://y', pdf_path:null, pdf_status:null},
  {doc_id:'q1', symbol:'600519.SH', ann_date:'2026-04-25', title:'贵州茅台2026年第一季度报告', filing_type:'q1', period:'20260331', source_url:'http://z', pdf_path:null, pdf_status:null},
  {doc_id:'a3', symbol:'600519.SH', ann_date:'2025-04-03', title:'贵州茅台2024年年度报告', filing_type:'annual', period:'20241231', source_url:'http://w', pdf_path:null, pdf_status:null},
];
const html = ctx.renderFundFilingsList(items);

let fails = 0;
function assert(cond, msg){ if(!cond){ console.error('  FAIL:', msg); fails++; } else { console.log('  PASS:', msg); } }

const g2026 = (html.split('data-ff-year="2026"')[1] || '');
const g2025 = (html.split('data-ff-year="2025"')[1] || '');

console.log('[T1] 2025年报全文+摘要同归2026年(按披露年)');
assert(g2026.includes('贵州茅台2025年年度报告') && g2026.includes('贵州茅台2025年年度报告摘要'), '全文与摘要均在2026年组');

console.log('[T2] 2025年报全文已移出2025年组(旧行为修正)');
assert(!g2025.includes('贵州茅台2025年年度报告'), '2025年报全文不在2025年组');

console.log('[T3] 2024年报归2025年(按披露年)');
assert(g2025.includes('贵州茅台2024年年度报告'), '2024年报在2025年组');

console.log('[T4] 行内报告期标签渲染');
assert(html.includes('报告期 2025'), '出现「报告期 2025」标签');

console.log('[T5] 2026组内顺序：Q1 → 年报(annual) → 摘要(other)');
const iq = g2026.indexOf('2026年第一季度报告');
const ia = g2026.indexOf('贵州茅台2025年年度报告');
const is = g2026.indexOf('贵州茅台2025年年度报告摘要');
assert(iq >= 0 && ia >= 0 && is >= 0 && iq < ia && ia < is, '顺序 Q1→年报→摘要 正确');

console.log(fails ? ('\n=== QA: ' + fails + ' FAILED ===') : '\n=== QA: ALL PASSED ===');
process.exit(fails ? 1 : 0);
