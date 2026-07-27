// 生成技术面图②③ 的独立预览 HTML（用真实生产函数渲染），便于直观检查优化效果。
const fs = require('fs');
const vm = require('vm');

function matchClose(src, openIdx) {
  let depth = 0, i = openIdx, q = null;
  while (i < src.length) {
    const c = src[i];
    if (q) { if (c === '\\') { i += 2; continue; } if (c === q) q = null; i++; continue; }
    if (c === '"' || c === "'") { q = c; i++; continue; }
    if (c === '`') { q = c; i++; continue; }
    if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) return i; }
    i++;
  }
  throw new Error('unmatched brace near ' + openIdx);
}
function extractChartFns(panelSrc) {
  const start = panelSrc.indexOf('function tpfFmtNum(v)');
  const fn3 = panelSrc.indexOf('function renderTechPriceIndustryChart(s)');
  const braceClose = matchClose(panelSrc, panelSrc.indexOf('{', fn3));
  return panelSrc.slice(start, braceClose + 1);
}

const ctx = {};
ctx.window = ctx; ctx.global = ctx; ctx.globalThis = ctx; ctx.console = console;
ctx.localStorage = { _m: {}, getItem(k) { return (k in this._m) ? this._m[k] : null; }, setItem(k, v) { this._m[k] = v; } };
ctx.escapeHTML = function (s) { return String(s == null ? '' : s); };
ctx.document = { getElementById() { return null; } };
vm.createContext(ctx);

vm.runInContext(fs.readFileSync('real_data.js', 'utf8') + '\n;globalThis.__D=REAL_STOCK_DATA;', ctx);
vm.runInContext(fs.readFileSync('macro_growth_data.js', 'utf8'), ctx);
vm.runInContext(fs.readFileSync('industry_data.js', 'utf8'), ctx);
vm.runInContext(fs.readFileSync('js/macro_growth.js', 'utf8'), ctx);
vm.runInContext(extractChartFns(fs.readFileSync('js/panels.js','utf8') + fs.readFileSync('js/panels_tech.js','utf8') + fs.readFileSync('js/panels_fund.js','utf8') + fs.readFileSync('js/panels_sent.js','utf8')), ctx);

const STOCKS = ctx.__D;
const byd = STOCKS.find(s => s.symbol === '002594.SZ');
const fz = STOCKS.find(s => s.symbol === '002027.SZ');

const CSS = `
:root{ --up:#C0392B; --down:#1E8E5A; --gold:#C8961E; --accent:#2f7ed8; --muted:#7a7a7a; --faint:#a9a9a9; --bg:#fbfbf9; --border:#e6e2d8; --border-strong:#cfc9bb; --card:#fff; --ink:#222; --ink-soft:#444; --mono:'SFMono-Regular',Consolas,monospace; --gold-soft:#f7efd9 }
*{box-sizing:border-box} body{margin:0;background:#f3f1ea;font-family:system-ui,'PingFang SC','Microsoft YaHei',sans-serif;color:var(--ink);padding:18px}
h1{font-size:18px;margin:0 0 4px} .sub{color:var(--muted);font-size:13px;margin-bottom:18px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:18px}
@media(max-width:900px){.grid{grid-template-columns:1fr}}
.panel-card{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:14px 16px;box-shadow:0 1px 3px rgba(0,0,0,.04)}
.panel-card-title{font-size:15px;font-weight:700;margin-bottom:8px;display:flex;align-items:center;gap:8px}
.src-tag{font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;background:var(--gold-soft);color:var(--gold)}
.note{font-size:12px;color:var(--muted);line-height:1.6;margin-top:8px;background:var(--bg);border-radius:6px;padding:7px 9px}
.cap-sub-label{font-size:12px;color:var(--muted);margin:8px 0 4px}
.placeholder-empty{font-size:13px;color:var(--faint);padding:18px;text-align:center;background:var(--bg);border-radius:8px}
.placeholder-empty.sm{font-size:12px;padding:10px}
.tpf-svg{width:100%;height:auto;display:block;background:var(--bg);border-radius:6px}
.tpf-axis{stroke:var(--border-strong);stroke-width:1}
.tpf-bar{fill:#C9D6EA}
.tpf-line{fill:none;stroke-width:1.8}
.tpf-line-prof{stroke:var(--up)}
.tpf-line-price{stroke:var(--gold);stroke-dasharray:4 2}
.tpf-line-grow{stroke:var(--accent);stroke-dasharray:2 2}
.tpf-line-cpi{stroke:var(--muted);stroke-width:1.6;stroke-dasharray:5 3}
.tpf-grid{stroke:var(--border);stroke-width:1;stroke-dasharray:3 3;opacity:.7}
.tpf-yl{font-size:9px;fill:var(--faint)}
.tpf-xl{font-size:9px;fill:var(--faint);text-anchor:middle}
.tpf-yr{font-size:9px;fill:var(--faint);text-anchor:start}
.tpf-vl{font-size:8.5px;fill:var(--muted);font-family:var(--mono)}
.tpf-vl-price{fill:var(--gold);font-weight:700}
.tpf-vl-grow{fill:var(--accent);font-weight:700}
.tpf-legend{display:flex;gap:14px;margin:8px 0;font-size:11px;color:var(--muted);flex-wrap:wrap}
.tpf-lg{display:inline-flex;align-items:center;gap:4px}
.tpf-lg::before{content:'';width:12px;height:3px;border-radius:2px;display:inline-block}
.tpf-lg-rev::before{background:#C9D6EA} .tpf-lg-prof::before{background:var(--up)}
.tpf-lg-price::before{background:var(--gold)} .tpf-lg-grow::before{background:var(--accent)}
.tpf-lg-cpi::before{background:var(--muted)}
.tpf-phase{margin:6px 0 2px} .ind-phase{font-size:12px;padding:3px 10px;border-radius:999px;font-weight:600}
.ind-phase-neutral{background:#eee;color:#666} .ind-phase-up{background:#fdecea;color:var(--up)}
.ind-phase-down{background:#eaf2ea;color:var(--down)}
`;
const html =
`<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>技术面图②③ 优化预览</title><style>${CSS}</style></head>
<body><h1>技术面图②③ 优化预览（≥5 年真实数据）</h1>
<div class="sub">图② 价格 vs 营收/净利润（真实年报，2019–2025，7 年）｜ 图③ 价格 vs 行业增长/通胀（真实 CPI 全样本 + 真实行业增速 2020–2024）</div>
<div class="grid">
<div>${ctx.renderTechPriceFundChart(byd)}</div>
<div>${ctx.renderTechPriceIndustryChart(byd)}</div>
<div>${ctx.renderTechPriceFundChart(fz)}</div>
<div>${ctx.renderTechPriceIndustryChart(fz)}</div>
</div></body></html>`;
fs.writeFileSync('tech_charts_preview.html', html, 'utf8');
console.log('written tech_charts_preview.html');
