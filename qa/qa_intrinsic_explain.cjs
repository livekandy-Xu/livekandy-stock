// QA: 验证 calcIntrinsicValues 为每个结果（含「不适用」分支）写入非空 explain 字段。
// 运行: node qa/qa_intrinsic_explain.cjs
const fs = require('fs');
const vm = require('vm');
const path = require('path');

// 仅 intrinsic.js 依赖全局 getIVJudge / escapeHTML（定义于 data.js），此处打桩。
global.getIVJudge = (/* devPct */) => ({ text: 'QA', cls: 'judge-invalid' });
global.escapeHTML = (s) => (s == null ? '' : String(s));

// 加载 intrinsic.js 到全局上下文（其使用全局函数声明，非模块导出）。
const code = fs.readFileSync(path.join(__dirname, '..', 'js', 'intrinsic.js'), 'utf8');
vm.runInThisContext(code);

// 最小 mock 股票：带财报、低估值分红(>=1%触发DDM)、有总股本(触发PSR)。
const s = {
  name: '测试股份',
  code: '600519',
  currency: '¥',
  current_price: 100,
  eps_ttm: 4.0,
  pe_ttm: 25.0,
  pb: 8.0,
  dividend_yield: 2.0,
  dps_ttm: 2.0,
  total_shares_yi: 12.56,
  annual_financials: {
    2021: { revenue: 1000, profit: 500 },
    2022: { revenue: 1100, profit: 550 },
    2023: { revenue: 1200, profit: 600 },
    2024: { revenue: 1300, profit: 650 }
  }
};

const results = calcIntrinsicValues(s);

let allOk = true;
console.log('=== 方法 explain 字段校验 ===');
for (const r of results) {
  const hasExplain = typeof r.explain === 'string' && r.explain.trim().length > 0;
  const notApplicable = r.verdict && r.verdict.text === '不适用';
  if (!hasExplain) allOk = false;
  console.log(
    `[${hasExplain ? 'OK' : 'FAIL'}] ${r.name}` +
    `${notApplicable ? '(不适用)' : ''} | explain长度=${r.explain ? r.explain.length : 0}`
  );
}

console.log('\n=== 抽样 explain 文案 ===');
for (const r of results) {
  console.log(`\n● ${r.name}：\n${r.explain}`);
}

if (!allOk) {
  console.error('\n[结果] 存在 explain 为空的记录，校验未通过。');
  process.exit(1);
}
console.log('\n[结果] 全部 ' + results.length + ' 条记录均含非空 explain，校验通过。');
