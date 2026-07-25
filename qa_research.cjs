// ============================================================
// qa_research.cjs — Phase 1 研判融合模块回归测试
// 验证：真实数据驱动 / 无伪造数字 / 缺失数据安全降级 / 渲染不抛错
// 运行：node qa_research.cjs
// ============================================================
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = __dirname;
const load = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

// ---- 最小 DOM / 环境桩 ----
const fakeEls = {};
const sandbox = {
  console,
  document: {
    getElementById(id) {
      if (!fakeEls[id]) fakeEls[id] = { innerHTML: '', _id: id };
      return fakeEls[id];
    }
  },
  // provenance 用到 refreshAgeText，stub 之（不加载整个 sidebar.js）
  refreshAgeText() { return { text: '刚刚', cls: 'fresh' }; }
};
vm.createContext(sandbox);

// ---- 在统一上下文中加载依赖 + 被测模块 ----
// 注意：intrinsic.js 内部调用 getIVJudge（定义在 sidebar.js），故需一并加载以复现真实运行时全局环境。
['js/sidebar.js', 'js/intrinsic.js', 'js/sixgate.js', 'js/research.js'].forEach((f) => {
  vm.runInContext(load(f), sandbox, { filename: f });
});

// ---- 测试样本 ----
// A) 真实字段样本（比亚迪式）：六关/财报/价格历史齐备
const byd = {
  id: '002594', code: '002594', name: '比亚迪', symbol: '002594.SZ', currency: '¥', market: 'SZ',
  current_price: 264.0, prev_close: 258.0, pe_ttm: 22.0, eps_ttm: 12.0, pb: 4.4,
  dps_ttm: 3.17, dividend_yield: 1.2, total_shares_yi: 29.1, total_market_cap_yi: 7682.4,
  lastRefreshed: '2026-07-19',
  sixgate: { roe: 20, gross_margin: 20, net_margin: 5, ocf_to_profit: 1.2, capex_to_revenue: 12, debt_ratio: 60, profit_growth: 30, fetched_period: '2025' },
  annual_financials: { 2023: { profit: 300, revenue: 6000 }, 2024: { profit: 400, revenue: 7700 }, 2025: { profit: 500, revenue: 9000 } },
  annual_dividends: { 2022: 1.0, 2023: 1.1, 2024: 1.2, 2025: 1.3 },
  price_history: { closes: (() => { const a = []; let p = 180; for (let i = 0; i < 300; i++) { p += (Math.sin(i / 12) * 6 + 0.4); a.push(Math.max(120, p)); } a[a.length - 1] = 264; return a; })() }
};

// B) 缺失数据样本：无六关 / 无财报 / 无价格历史（港股未拉取典型）
const hk = {
  id: '09988', code: '09988', name: '阿里巴巴', symbol: '09988.HK', currency: 'HK$', market: 'HK',
  current_price: 80.0, prev_close: 82.0, pe_ttm: 15.0, eps_ttm: 0, pb: 2.0,
  dividend_yield: 1.0, total_shares_yi: 19.0, total_market_cap_yi: 1520.0
};

// ---- 断言工具 ----
let pass = 0, fail = 0, bugs = [];
function ok(cond, msg) { if (cond) { pass++; } else { fail++; bugs.push(msg); console.log('  ✗ ' + msg); } }
function hasNoLeak(html) { return html.indexOf('NaN') < 0 && html.indexOf('undefined') < 0; }

// =================== A) 真实数据路径 ===================
console.log('\n[真实数据路径] 比亚迪式样本');
const o = sandbox.rsCalcOverall(byd);
ok(o.score >= 0 && o.score <= 10, '综合研判评分在 0-10 区间: ' + o.score);
ok(Math.abs((o.parts.fundamentals + o.parts.valuation + o.parts.trend) - o.score) < 0.05, '评分 = 三维之和 (fundamentals+valuation+trend)');
ok(['rs-band-good', 'rs-band-ok', 'rs-band-bad'].indexOf(o.band.cls) >= 0, 'band.cls 合法: ' + o.band.cls);
ok(o.sixPass === 'sg-pass' || o.sixPass === 'sg-warn' || o.sixPass === 'sg-fail' || o.sixPass === null, 'sixPass 取值合法');
ok(o.compDev != null && isFinite(o.compDev), 'compDev 为有限数: ' + o.compDev);
console.log('    → 评分 ' + o.score + ' / 10，band=' + o.band.text + '，parts=' + JSON.stringify(o.parts));

const v = sandbox.rsCalcValuation(byd);
ok(v.hasData === true, '估值区间 hasData=true');
ok(v.scenario && v.scenario.priceP < v.scenario.priceB && v.scenario.priceB < v.scenario.priceO, '三情景价 悲观<中性<乐观');
ok(v.pts.some(p => p.k === '当前') && v.pts.some(p => p.k === '综合估值'), '含 当前价 与 综合估值 锚点');
ok(v.pts.every(p => p.pos >= 0 && p.pos <= 100), '所有标记位置在 [0,100]%');
ok(typeof v.verdict === 'string' && v.verdict.length > 0, '估值结论非空: ' + v.verdict);
// 不伪造：三情景价必须是 0.7/1.0/1.3 × PE × EPS 的真实推导
const expP = +(byd.eps_ttm * (byd.pe_ttm * 0.7)).toFixed(2);
ok(Math.abs(v.scenario.priceP - expP) < 0.5, '悲观价=0.7×PE×EPS (真实): ' + v.scenario.priceP + '≈' + expP);

const sm = sandbox.rsCalcSentiment(byd);
ok(sm.hasData === true, '情绪 hasData=true');
ok(sm.temp >= 0 && sm.temp <= 100, '情绪温度 0-100: ' + sm.temp);
ok(['恐慌', '谨慎', '中性', '活跃', '狂热'].indexOf(sm.label) >= 0, '情绪标签合法: ' + sm.label);
ok(sm.pos52 != null && sm.pos52 >= 0 && sm.pos52 <= 100, '52周位置合法: ' + sm.pos52 + '%');

// 渲染产物不泄漏 NaN/undefined
const hG = sandbox.rsGaugeHTML(byd), hV = sandbox.rsValuationHTML(byd), hS = sandbox.rsSentimentHTML(byd), hP = sandbox.rsProvenanceHTML(byd);
ok(hG.indexOf('综合研判评分') >= 0 && hG.indexOf('<svg') >= 0, '评分环 HTML 含标题与 SVG');
ok(hasNoLeak(hG) && hasNoLeak(hV) && hasNoLeak(hS) && hasNoLeak(hP), '四模块渲染产物无 NaN/undefined 泄漏');
ok(hP.indexOf('数据可信度') >= 0 && hP.indexOf('财务年报') >= 0, '数据可信度面板含维度行');

// 渲染入口不抛错（假 DOM）
let renderErr = null;
try { sandbox.rsRenderModules(byd); } catch (e) { renderErr = e; }
ok(renderErr === null, 'rsRenderModules 真实样本不抛错' + (renderErr ? ': ' + renderErr.message : ''));

// =================== B) 缺失数据降级 ===================
console.log('\n[缺失数据降级] 港股未拉取样本');
const o2 = sandbox.rsCalcOverall(hk);
ok(o2.score >= 0 && o2.score <= 10 && isFinite(o2.score), '缺失数据下评分仍为有限数: ' + o2.score);
ok(o2.sixPass === null, '无六关 → sixPass=null（不伪造通过）');
const v2 = sandbox.rsCalcValuation(hk);
ok(v2.hasData === false, '无六关且无综合估值 → hasData=false（不编造情景价）');
const sm2 = sandbox.rsCalcSentiment(hk);
ok(sm2.hasData === false, '无 K 线 → 情绪 hasData=false（不编造舆情）');
// 降级渲染必须给出明确“不可用”说明，且不抛错
const hV2 = sandbox.rsValuationHTML(hk), hS2 = sandbox.rsSentimentHTML(hk);
ok(hV2.indexOf('不可用') >= 0 || hV2.indexOf('缺失') >= 0, '估值降级 HTML 明确标注不可用');
ok(hS2.indexOf('无法计算') >= 0 || hS2.indexOf('无') >= 0, '情绪降级 HTML 明确标注无法计算');
ok(hasNoLeak(hV2) && hasNoLeak(hS2) && hasNoLeak(sandbox.rsProvenanceHTML(hk)), '降级渲染无 NaN/undefined 泄漏');
let renderErr2 = null;
try { sandbox.rsRenderModules(hk); } catch (e) { renderErr2 = e; }
ok(renderErr2 === null, 'rsRenderModules 缺失样本不抛错' + (renderErr2 ? ': ' + renderErr2.message : ''));

// =================== 结果 ===================
console.log('\n========================================');
console.log('  QA 结果: PASS=' + pass + '  FAIL=' + fail);
if (fail > 0) {
  console.log('  失败项:');
  bugs.forEach(b => console.log('   - ' + b));
  console.log('========================================\n');
  process.exit(1);
} else {
  console.log('  全部通过 ✅');
  console.log('========================================\n');
  process.exit(0);
}
