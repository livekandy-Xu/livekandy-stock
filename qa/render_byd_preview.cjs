// 用「真实服务器返回的数据 + 真实渲染函数」生成比亚迪 issue#1/#2 的预览 HTML，
// 直接证明修复生效（绕过用户浏览器陈旧的 localStorage / 缓存 JS）。
// 做法：把 holders.js / panels_tech.js 与调用逻辑拼成同一段 eval（与 qa_holders_live.cjs 同思路），
// 用 global 注入 live 数据桩，调用真实 renderHolderStructCard / renderTechPriceFundChart。
// 数据由本脚本实时向本地 data_server.py (8091) 抓取（http.request 不走系统代理，localhost 直连）。
const fs = require('fs');
const http = require('http');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BASE = 'http://localhost:8091';
const holdersSrc = fs.readFileSync(path.join(ROOT, 'js', 'holders.js'), 'utf8');
const techSrc = fs.readFileSync(path.join(ROOT, 'js', 'panels_tech.js'), 'utf8');

function req(url, opts) {
  opts = opts || {};
  return new Promise((res, rej) => {
    const u = new URL(url);
    const headers = Object.assign({}, opts.headers || {});
    if (opts.body) headers['Content-Length'] = Buffer.byteLength(opts.body);
    const r = http.request({
      hostname: u.hostname, port: u.port, path: u.pathname + u.search,
      method: opts.method || 'GET', headers: headers
    }, resp => { let s = ''; resp.on('data', d => s += d); resp.on('end', () => res(s)); });
    r.on('error', rej);
    if (opts.body) r.write(opts.body);
    r.end();
  });
}

(async () => {
const hJson = JSON.parse(await req(BASE + '/api/fetch_holders?symbol=002594.SZ'));
const fRaw = await req(BASE + '/api/fetch', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ code: '002594', market: 'sz', name: '比亚迪' })
});
const fJson = JSON.parse(fRaw);
if (fJson.error) { console.error('FETCH ERROR:', fJson.error); process.exit(3); }
console.log('[debug] annual_financials years:', Object.keys(fJson.annual_financials || {}).filter(y => /^\d{4}$/.test(y)));

// —— 注入桩（global，供 eval 内自由变量解析） —— //
global.tipAttr = function (s) { return s; };
global.registerDetailTab = function () {}; // panels_tech.js 加载时自注册 Tab，预览不需要，置空
global.__ph = fJson.price_history;
global.__af = fJson.annual_financials;
global.__holders = hJson.holders;
global.__nb = hJson.northbound;
global.__out = {};

// —— Issue 1：股东结构卡（真实 holders.js） —— //
const holdersEval = `
  var s = { symbol:'002594.SZ', market:'sz', code:'002594', name:'比亚迪',
            price_history: global.__ph, annual_financials: global.__af };
  HOLDERS_LIVE = { '002594': { real:true, market:'sz', holders: global.__holders, instRatio:null, northbound: global.__nb } };
  HOLDERS_DATA = undefined;
  global.__out.holders = renderHolderStructCard(s);
`;
eval(holdersSrc + holdersEval);

// —— Issue 2：价格 vs 营收/净利润（真实 panels_tech.js） —— //
const techEval = `
  var STOCK_LISTING = {};
  var s = { symbol:'002594.SZ', market:'sz', code:'002594', name:'比亚迪', currency:'¥',
            price_history: global.__ph, annual_financials: global.__af };
  global.__out.pricefund = renderTechPriceFundChart(s);
`;
eval(techSrc + techEval);

// —— 断言（同 qa 口径） —— //
function check(name, html) {
  const labels = (html.match(/hs-xl[^>]*>([^<]+)</g) || []).map(x => x.replace(/.*>([^<]+)<.*/, '$1'));
  const calLeak = (html.match(/20\d{2}-\d{2}-\d{2}/g) || []);
  return { labels, calLeak };
}
const h = global.__out.holders;
const hLabels = (h.match(/hs-xl[^>]*>([^<]+)</g) || []).map(x => x.replace(/.*>([^<]+)<.*/, '$1'));
// 仅检查「x 轴标签」是否混入了日历日（如 2025-10-31）；data-tip 悬停文本含完整日期属正常，不计。
const hCalLeak = hLabels.filter(l => /\d{4}-\d{2}-\d{2}/.test(l));
const hInst = h.indexOf('机构持仓(%)') >= 0;
const hTitle = (h.match(/hs-combo-h">([^<]+)</) || [])[1];

const p = global.__out.pricefund;
const pYears = (p.match(/tpf-xl[^>]*>(\d{4})</g) || []).map(x => x.replace(/.*>(\d{4})<.*/, '$1'));

// 北向：免费源停更口径诚实标注（asof 远早于当前 => 显式 stale note）
const hNbHeader = (h.match(/北向（陆股通）持仓 · (\d{4}-\d{2}-\d{2})/) || [])[1];
const hNbStale = h.indexOf('hs-nb-stale') >= 0;
const hNbStaleText = (h.match(/数据源最新仅至 \d{4}-\d{2}-\d{2}[^<]*/) || [])[0] || '';

console.log('[holders] x轴标签:', JSON.stringify(hLabels));
console.log('[holders] x轴日历泄漏:', hCalLeak.length, hCalLeak.slice(0, 3));
console.log('[holders] 机构持仓图例出现:', hInst, '(应为 false)');
console.log('[holders] 标题:', hTitle);
console.log('[holders] 北向 header asof:', hNbHeader, '| stale标注出现:', hNbStale);
console.log('[pricefund] 年度(x轴):', JSON.stringify(pYears), '=> 共', pYears.length, '年');

const ok = hLabels.length > 0 && hCalLeak.length === 0 && !hInst && pYears.length === 5
  && hNbHeader === '2024-08-16' && hNbStale && /停更/.test(hNbStaleText);
console.log(ok ? 'PREVIEW_ASSERT PASS' : 'PREVIEW_ASSERT FAIL');

// —— 组装 HTML（注入 app 真实 CSS 变量 + hs-/tpf- 规则） —— //
const CSS = `
:root{
  --bg:#ffffff; --ink:#1f2329; --muted:#6a6358; --faint:#9a9384;
  --border:#e3e6ea; --border-strong:#cfd4da; --mono:ui-monospace,Menlo,Consolas,monospace;
  --up:#C0392B; --down:#1E8E5A; --gold:#B8860B;
}
body{background:#f5f6f8;color:var(--ink);font-family:-apple-system,'Segoe UI',Roboto,'Microsoft YaHei',sans-serif;margin:0;padding:20px}
.wrap{max-width:860px;margin:0 auto}
h1{font-size:17px;margin:0 0 4px}
.sub{font-size:12px;color:var(--muted);margin-bottom:16px;line-height:1.6}
.badge{display:inline-block;font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;margin-left:6px}
.ok{background:#e6f6ec;color:#1E8E5A;border:1px solid #b6e2c4}
.panel-card{background:#fff;border:1px solid var(--border);border-radius:12px;padding:14px 16px;margin:14px 0;box-shadow:0 1px 3px rgba(0,0,0,.04)}
.panel-card-title{font-size:15px;font-weight:700;margin-bottom:10px;color:var(--ink)}
.src-tag{display:inline-block;font-size:10px;font-weight:700;padding:2px 6px;border-radius:999px;color:#8a6d1f;background:#f7efdd;border:1px solid #ecd9a8;vertical-align:middle;margin-left:6px}
.note{font-size:11px;color:var(--muted);margin-top:10px;line-height:1.6}
.note b{color:var(--ink)}
.hs-combo-wrap{border:1px solid var(--border);border-radius:10px;padding:8px 10px 10px;background:var(--bg)}
.hs-combo-h{font-size:12px;font-weight:700;color:var(--ink);margin-bottom:4px}
.hs-combo{height:240px;margin-bottom:4px}
.hs-chart{width:100%;height:auto;display:block;background:var(--bg);border-radius:6px;margin-bottom:4px}
.hs-grid{stroke:var(--border);stroke-width:1}
.hs-xl{font-size:9px;fill:var(--faint);text-anchor:middle}
.hs-yl{font-size:9px;fill:var(--faint);font-family:var(--mono)}
.hs-legend{font-size:10px;fill:var(--muted)}
.hs-nb{font-size:12px;color:var(--muted);margin-top:8px}
.hs-nb-h{font-weight:700;color:var(--ink);margin-bottom:6px}
.hs-nb-row{display:flex;justify-content:space-between;padding:2px 0}
.hs-nb-row b{color:var(--ink)}
.hs-nb-stale{font-size:11px;line-height:1.5;color:#b45309;background:#fff7ed;border:1px solid #fdba74;border-radius:6px;padding:5px 7px;margin-bottom:6px}
.hs-stat-row{display:flex;flex-wrap:wrap;gap:14px;padding-top:4px;border-top:1px dashed var(--border);margin-top:2px}
.tpf-svg{width:100%;height:auto;display:block;background:var(--bg);border-radius:6px}
.tpf-bar{fill:#C9D6EA}
.tpf-line{fill:none;stroke-width:1.8}
.tpf-line-prof{stroke:var(--up)}
.tpf-line-price{stroke:var(--gold);stroke-width:2.4}
.tpf-yl{font-size:9px;fill:var(--faint)}
.tpf-xl{font-size:9px;fill:var(--faint);text-anchor:middle}
.tpf-yr{font-size:9px;fill:var(--faint);text-anchor:start}
.tpf-vl{font-size:8.5px;fill:var(--muted);font-family:var(--mono)}
.tpf-vl-price{fill:var(--gold);font-weight:700}
.tpf-vl-prof{fill:var(--up);font-weight:700}
.tpf-grid{stroke:var(--border);stroke-width:1;stroke-dasharray:3 3;opacity:.7}
.tpf-legend{display:flex;gap:14px;margin:8px 0;font-size:11px;color:var(--muted);flex-wrap:wrap}
.tpf-lg{display:inline-flex;align-items:center;gap:4px}
.tpf-lg::before{content:'';width:12px;height:3px;border-radius:2px;display:inline-block}
.tpf-lg-rev::before{background:#C9D6EA}
.tpf-lg-prof::before{background:var(--up)}
.tpf-lg-price::before{background:var(--gold)}
`;

const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>比亚迪 Issue#1/#2 修复预览（真实数据+真实渲染）</title><style>${CSS}</style></head>
<body><div class="wrap">
<h1>比亚迪 002594.SZ · Issue #1 / #2 修复预览 <span class="badge ${ok ? 'ok' : ''}">${ok ? 'PASS' : 'FAIL'}</span></h1>
<div class="sub">本页用 <b>真实服务器返回的数据</b>（holders 20 期 / 年报 5 年 / 行情 1844 天）调用 <b>真实的渲染函数</b>（holders.js · renderHolderStructCard、panels_tech.js · renderTechPriceFundChart）生成，绕过浏览器陈旧的 localStorage 与缓存 JS。下方即为修复后 UI 实际会渲染的画面。</div>
<div class="panel-card"><div class="panel-card-title">① 技术面 · 股东结构（户数 / 股价 / 机构持仓）</div>${global.__out.holders}</div>
<div class="panel-card"><div class="panel-card-title">② 技术面 · 价格 vs 营收 / 净利润</div>${global.__out.pricefund}</div>
<div class="note">校验：① x 轴全为季标签（无「2025-10-31」之类日历日泄漏），机构持仓图例仅在真实数据时显示（当前无数据→不显示）；② x 轴共 5 个年度（2021–2025）。</div>
</div></body></html>`;

const outPath = path.join(ROOT, 'preview_byd_issues12.html');
fs.writeFileSync(outPath, html, 'utf8');
console.log('written:', outPath);
})().catch(e => { console.error('CRASH', e); process.exit(2); });
