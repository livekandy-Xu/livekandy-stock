// QA：技术面图③ 数据层（macro_growth_data.js + js/macro_growth.js）
// 验证：CPI 真实序列 + 兜底；制造业/金融业真实行业增速映射；服务业→手动填写；手动 get/set；渲染卡。
// 运行：node qa_macro_growth.cjs
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const ROOT = __dirname;
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0; const fails = [];
function ok(cond, msg) { if (cond) pass++; else { fail++; fails.push(msg); } }

// 假 localStorage
function makeLS() { const m = {}; return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: (k) => { delete m[k]; } }; }
const ls = makeLS();

const ctx = {
  console,
  localStorage: ls,
  escapeHTML: (s) => String(s == null ? '' : s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])),
  document: { getElementById: () => null },
  JSON, Math, Date, parseFloat, isNaN, Object, Array
};
ctx.window = ctx;
ctx.globalThis = ctx;
vm.createContext(ctx);

vm.runInContext(read('macro_growth_data.js'), ctx, { filename: 'macro_growth_data.js' });
vm.runInContext(read('js/macro_growth.js'), ctx, { filename: 'js/macro_growth.js' });

// 1) 加载 + 暴露
ok(ctx.MACRO_GROWTH && ctx.MACRO_GROWTH.cpiAnnual, 'MACRO_GROWTH 已加载');
ok(ctx.MacroGrowth && typeof ctx.MacroGrowth.getCPI === 'function', 'MacroGrowth.getCPI 已暴露');
ok(typeof ctx.renderIndustryGrowthCard === 'function', 'renderIndustryGrowthCard 全局已暴露');

// 2) CPI
ok(ctx.MacroGrowth.getCPI(2024) === 0.2, 'CPI 2024 = 0.2');
ok(ctx.MacroGrowth.getCPI(2019) === 2.9, 'CPI 2019 = 2.9');
ok(ctx.MacroGrowth.getCPI(2099) === 3.5, 'CPI 缺失年份兜底 3.5');

// 3) 制造业映射（比亚迪 C38）
const s1 = ctx.MacroGrowth.getIndustryGrowthSeries('002594.SZ');
ok(s1 && s1.length === 2, '002594 行业增速序列 2 点');
ok(s1[0].year === 2023 && s1[0].value === 11.1, '002594 2023 = 11.1 (1-9月代理)');
ok(s1[1].year === 2024 && s1[1].value === -0.2, '002594 2024 = -0.2');

// 4) 金融业（保险）
const s2 = ctx.MacroGrowth.getIndustryGrowthSeries('601318.SH');
ok(s2 && s2.length === 1 && s2[0].value === 5.7, '601318 保险 2024 = 5.7');

// 5) 服务业 → 手动（null）
const s3 = ctx.MacroGrowth.getIndustryGrowthSeries('002027.SZ');
ok(s3 === null, '002027(服务业) 返回 null → 手动填写');

// 6) 渲染卡（真实）
const htmlReal = ctx.renderIndustryGrowthCard({ symbol: '002594.SZ' });
ok(typeof htmlReal === 'string' && htmlReal.indexOf('真实·国家统计局') >= 0, '真实卡含「真实·国家统计局」标签');
ok(htmlReal.indexOf('+11.1%') >= 0, '真实卡显示 +11.1%');

// 7) 渲染卡（手动）
const htmlManual = ctx.renderIndustryGrowthCard({ symbol: '002027.SZ' });
ok(typeof htmlManual === 'string' && htmlManual.indexOf('手动填写') >= 0, '手动卡含「手动填写」标签');
ok(htmlManual.indexOf('mig_002027.SZ_2024') >= 0, '手动卡含年份输入框');

// 8) 手动 get/set 往返
ctx.MacroGrowth.setManualIndustryGrowth('002027.SZ', [{ year: 2023, value: 5 }, { year: 2024, value: 6 }]);
const m = ctx.MacroGrowth.getManualIndustryGrowth('002027.SZ');
ok(m && m.length === 2 && m[1].value === 6, '手动 get/set 往返成功');

// 9) saveManualIndustryGrowth 不抛（元素为空）
let threw = false;
try { ctx.MacroGrowth.saveManualIndustryGrowth('002027.SZ'); } catch (e) { threw = true; }
ok(!threw, 'saveManualIndustryGrowth 元素为空时不抛错');

console.log('PASS=' + pass + ' FAIL=' + fail);
if (fail) { console.log('FAILURES:\n' + fails.map((f) => ' - ' + f).join('\n')); process.exit(1); }
else console.log('ALL GREEN ✅');
