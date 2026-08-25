// 快速回归：财报跟踪卡删除「下载该期摘要」、新增「自由现金流」行
const fs = require('fs');
const vm = require('vm');

const ctx = {
  console, Array, Object, String, Number, Date, Math, JSON,
  parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
  document: { getElementById: () => null },
  window: undefined,
  rtEsc: s => String(s == null ? '' : s),
  fmtNum: v => (v == null || v === '' || !isFinite(Number(v))) ? '—' : Number(v).toFixed(2),
  yoyCls: () => '',
  tipAttr: s => String(s == null ? '' : s).replace(/\n/g, ' '),
  buildDisclosureLink: () => ({ url: '', label: '' }),
  fundGap: () => '',
  fundQuarterProvTag: () => '',
  getQuarterlyRowsBySymbol: () => [],
  _qtrackNarr: () => '',
  isHKStock: () => false,
  registerDetailTab: () => {},
  decorateSectionExplainDetailTab: () => {},
  noteDecorateDetailTab: () => {},
  initDetailNavSpy: () => {},
  rsRenderSubset: () => {}
};
ctx.window = ctx;

const files = [
  'js/quarterly_financials.js',
  'js/panels_fund.js'
].map(f => fs.readFileSync(f, 'utf8')).join('\n;\n');

vm.createContext(ctx);
vm.runInContext(files, ctx, { timeout: 5000 });

const s = { symbol: '002594.SZ', name: '比亚迪' };
const html = ctx.renderQuarterlyTrackCard(s);

let pass = 0, fail = 0;
function ok(label, cond) { if (cond) { pass++; console.log('  ✅', label); } else { fail++; console.log('  ❌', label); } }

ok('表头不再包含「下载该期摘要」按钮', !/下载该期摘要/.test(html));
ok('表头不再包含 mdBtn 调用', !/qtrackDownloadMD/.test(html));
ok('表头不再包含 ⤓ 官方下载图标', !/⤓/.test(html));
ok('表格包含「自由现金流(亿)」行', /自由现金流\(亿\)/.test(html));
ok('表头不再包含 data-filing-period 注入锚点', !/data-filing-period/.test(html));
ok('保留「经营现金流(亿)」行', /经营现金流\(亿\)/.test(html));

console.log(`\n结果: ${pass} 通过 / ${fail} 失败 ${fail === 0 ? '✅' : '❌'}`);
process.exit(fail ? 1 : 0);
