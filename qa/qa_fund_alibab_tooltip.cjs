// 验证两个修复：
// 1. 财务趋势图（分众传媒/BYD 等同）鼠标 hover 应同时显示营收+净利（组合 tooltip）。
// 2. 阿里巴巴 09988.HK 因财年非自然年被单季数据源跳过，回退年报口径时标题/说明诚实标注原因。
// 做法：eval 真实 panels_fund.js，注入必要全局桩，构造 BYD / 阿里股票对象，调用真实渲染函数。
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

const fundSrc = fs.readFileSync(path.join(ROOT, 'js', 'panels_fund.js'), 'utf8');
const qfSrc = fs.readFileSync(path.join(ROOT, 'js', 'quarterly_financials.js'), 'utf8');

// 提取 QUARTERLY_FINANCIALS 对象（eval 整个文件）
const qfEval = `
  ${qfSrc}
  if (typeof QUARTERLY_FINANCIALS === 'undefined') {
    throw new Error('quarterly_financials.js did not define QUARTERLY_FINANCIALS');
  }
`;

// 注入全局桩
const stubs = `
  globalThis.tipAttr = function(s){ return String(s).replace(/"/g, '&quot;'); };
  globalThis.fmtNum = function(v){ if (v == null || v === '' || isNaN(v)) return '—'; var n=Number(v); return Number.isInteger(n)?String(n):n.toFixed(2); };
  globalThis.isHKStock = function(s){ return (s && String(s.symbol).indexOf('.HK')) >= 0; };
  globalThis.registerDetailTab = function(){};
  globalThis.__out = {};
`;

const evalBody = `
  ${stubs}
  ${qfEval}
  ${fundSrc}
`;
eval(evalBody);

// ---- 比亚迪：验证组合 tooltip ----
const bydS = { symbol: '002594.SZ', market: 'sz', name: '比亚迪', currency: '¥' };
const bydTrend = renderFinancialTrendCard(bydS, '¥', false);
// 组合 tooltip 由 renderFinancialTrendCard 在每个季度区域添加的透明 rect 生成，格式："label\n单季营收 X 亿\n单季净利 Y 亿"
const comboTips = (bydTrend.match(/data-tip="([^"]+单季营收[^"]+单季净利[^"]+)"/g) || []);
const comboOk = comboTips.length >= 4; // 至少有4个季度同时含营收+净利
console.log('[BYD trend] combo tooltip count:', comboTips.length, '| pass:', comboOk);
if (comboTips.length) {
  const sample = comboTips[0].replace(/data-tip="/, '').replace(/"$/, '');
  console.log('[BYD trend] sample combo tip:', sample.replace(/&quot;/g, '"').replace(/\\n/g, ' | '));
}

// ---- 阿里巴巴：验证年报回退口径诚实标注 ----
const aliS = {
  symbol: '09988.HK',
  market: 'hk',
  name: '阿里巴巴',
  currency: 'HKD',
  annual_financials: {
    '2022': { revenue: 8530.62, profit: 622.49, eps: 2.87 },
    '2023': { revenue: 8686.87, profit: 727.83, eps: 3.46 },
    '2024': { revenue: 9411.68, profit: 800.09, eps: 3.95 },
    '2025': { revenue: 9963.47, profit: 1301.09, eps: 6.89 },
    '2026': { revenue: 10236.7, profit: 1035.92, eps: 5.7 }
  }
};
const aliTrend = renderFinancialTrendCard(aliS, 'HKD', true);
const aliTitleHasAnnual = aliTrend.indexOf('年报口径') >= 0;
const aliNoteHasReason = /财年非自然年|与自然年累计口径不兼容/.test(aliTrend);
console.log('[ALI trend] title has 年报口径:', aliTitleHasAnnual, '| note has reason:', aliNoteHasReason);

const aliQuarterly = renderQuarterlyCard(aliS);
const aliQHasReason = /财年非自然年|累计起算 0401|被单季数据源明确跳过/.test(aliQuarterly);
console.log('[ALI quarterly] has skip reason:', aliQHasReason);

const aliFcf = renderFreeCashFlowCard(aliS);
const aliFcfHasReason = /财年非自然年|累计起算 0401|被单季现金流量数据源明确跳过/.test(aliFcf);
console.log('[ALI FCF] has skip reason:', aliFcfHasReason);

const ok = comboOk && aliTitleHasAnnual && aliNoteHasReason && aliQHasReason && aliFcfHasReason;
console.log(ok ? 'ALIBABA_TOOLTIP_ASSERT PASS' : 'ALIBABA_TOOLTIP_ASSERT FAIL');

// 写出一个小预览 HTML，方便人工查看
const CSS = `
:root{ --bg:#fff; --ink:#1f2329; --muted:#6a6358; --faint:#9a9384; --border:#e3e6ea; --up:#C0392B; --down:#1E8E5A; }
body{background:#f5f6f8;color:var(--ink);font-family:-apple-system,'Segoe UI',Roboto,'Microsoft YaHei',sans-serif;margin:0;padding:20px}
.wrap{max-width:900px;margin:0 auto}
h1{font-size:17px;margin:0 0 4px}
.sub{font-size:12px;color:var(--muted);margin-bottom:16px;line-height:1.6}
.badge{display:inline-block;font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;margin-left:6px}
.ok{background:#e6f6ec;color:#1E8E5A;border:1px solid #b6e2c4}
.fail{background:#fee2e2;color:#991b1b;border:1px solid #fecaca}
.panel-card{background:#fff;border:1px solid var(--border);border-radius:12px;padding:14px 16px;margin:14px 0;box-shadow:0 1px 3px rgba(0,0,0,.04)}
.panel-card-title{font-size:15px;font-weight:700;margin-bottom:10px;color:var(--ink)}
.note{font-size:11px;color:var(--muted);margin-top:10px;line-height:1.6}
.placeholder-empty{color:var(--muted);padding:20px;text-align:center;background:#f9f9fb;border-radius:8px}
.ft-sbar{fill:#C9D6EA}
.ft-sline{fill:none;stroke-width:2}
.ft-sprof{stroke:var(--up)}
.ft-sgrid{stroke:var(--border);stroke-width:1}
.ft-sxl{font-size:9px;fill:var(--faint);text-anchor:middle}
.ft-syl{font-size:9px;fill:var(--faint)}
.ft-syr{font-size:9px;fill:var(--faint)}
.ft-svl{font-size:8.5px;fill:var(--muted)}
.ft-legend{display:flex;gap:14px;margin:8px 0;font-size:11px;color:var(--muted)}
.ft-lg{display:inline-flex;align-items:center;gap:4px}
.ft-lg::before{content:'';width:12px;height:8px;display:inline-block;margin-right:2px}
.ft-lg-rev::before{background:#C9D6EA}
.ft-lg-prof::before{background:var(--up)}
.ft-table{display:table;width:100%;margin-top:10px;font-size:12px}
.ft-th,.ft-tr{display:table-row}
.ft-th span,.ft-tr span{display:table-cell;padding:6px 4px;border-bottom:1px solid var(--border)}
.ft-th span{font-weight:700;color:var(--muted)}
.ft-td-yr{font-weight:700}
.up{color:var(--up)} .down{color:var(--down)}
`;

const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>财务趋势 tooltip + 阿里回退标注 验证</title><style>${CSS}</style></head>
<body><div class="wrap">
<h1>财务趋势多指标 tooltip + 阿里巴巴回退标注验证 <span class="badge ${ok ? 'ok' : 'fail'}">${ok ? 'PASS' : 'FAIL'}</span></h1>
<div class="sub">① 财务趋势图：鼠标移入任意季度区域，tooltip 应同时显示「单季营收 + 单季净利」。② 阿里巴巴 09988.HK：因财年非自然年（4 月起算）被单季数据源跳过，卡片标题与说明需诚实标注「年报口径」及原因。</div>
<div class="panel-card"><div class="panel-card-title">比亚迪 002594.SZ · 财务趋势（组合 tooltip 验证）</div>${bydTrend}</div>
<div class="panel-card"><div class="panel-card-title">阿里巴巴 09988.HK · 财务趋势回退</div>${aliTrend}</div>
<div class="panel-card"><div class="panel-card-title">阿里巴巴 09988.HK · 近四季单季卡</div>${aliQuarterly}</div>
<div class="panel-card"><div class="panel-card-title">阿里巴巴 09988.HK · 自由现金流 FCF</div>${aliFcf}</div>
<div class="note">断言结果：BYD 组合 tooltip=${comboOk}；阿里趋势标题=${aliTitleHasAnnual}；阿里趋势原因=${aliNoteHasReason}；阿里季度卡原因=${aliQHasReason}；阿里 FCF 原因=${aliFcfHasReason}。</div>
</div></body></html>`;

const outPath = path.join(ROOT, 'preview_fund_tooltip_ali.html');
fs.writeFileSync(outPath, html, 'utf8');
console.log('written:', outPath);
