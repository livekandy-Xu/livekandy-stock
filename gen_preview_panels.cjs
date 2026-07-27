// 生成预览：演示 (1) 买卖测算内在价值表新增「市销率PSR」行；(2) 基本面深入商业分析叙事卡；(3) 技术面/基本面/情绪面顶部页卡快捷跳转导航。
const fs = require('fs');
const vm = require('vm');

function makeEl() {
  return {
    _html: '', set innerHTML(v) { this._html = v; }, get innerHTML() { return this._html; },
    querySelector: () => null, querySelectorAll: () => [],
    classList: { add() {}, remove() {}, toggle() {} },
    insertAdjacentHTML() {}, scrollIntoView() {}, getAttribute: () => null, setAttribute() {},
    dataset: {}, style: {}, appendChild() {}, addEventListener() {},
  };
}
const els = {};
const documentStub = {
  getElementById: (id) => { if (!els[id]) els[id] = makeEl(); return els[id]; },
  querySelector: () => null, querySelectorAll: () => [], createElement: () => makeEl(),
};
const ctx = {
  console, document: documentStub, window: {},
  getComputedStyle: () => ({ overflowY: 'auto' }),
  IntersectionObserver: function () { this.observe = () => {}; this.disconnect = () => {}; },
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  alert: () => {}, confirm: () => true,
  getIVJudge: (d) => ({ text: d > 0 ? '低估' : (d < 0 ? '高估' : '合理'), cls: '' }),
  getBuyJudge: () => ({ text: '', cls: '' }), getSellJudge: () => ({ text: '', cls: '' }),
  getArbSpacePct: () => null, getSuggestedBuy: () => ({ basis: 'fallback', price: 0 }),
  getSuggestedSell: () => ({ basis: 'fallback', price: 0 }), saveSettings: () => {},
  Math, JSON, Date, Object, Array, String, Number, RegExp, isNaN, parseInt, parseFloat,
};
ctx.window = ctx; ctx.globalThis = ctx;
vm.createContext(ctx);

const dataFiles = ['real_data.js','extra_stocks.js','data_cache.js','business_segments.js','policy_data.js','us_policy_data.js','opinion_data.js','heat_data.js','social_data.js','macro_data.js','macro_growth_data.js','celebrity_data.js','management_speech_data.js','industry_data.js','js/fundamental_live.js'];
const jsFiles = ['js/state.js','js/detail.js','js/panels.js', 'js/panels_tech.js', 'js/panels_fund.js', 'js/panels_sent.js','js/intrinsic.js','js/sixgate.js','js/sotp.js','js/buysell.js','js/notes.js','js/research.js','js/research2.js','js/macro_growth.js','js/policy.js','js/us_policy.js','js/macro.js','js/celebrity.js'];
dataFiles.concat(jsFiles).forEach((f) => { try { vm.runInContext(fs.readFileSync(f, 'utf8') + '\n', ctx); } catch (e) { console.log('LOAD FAIL', f, e.message); } });
vm.runInContext('globalThis.__D = (typeof REAL_STOCK_DATA !== "undefined") ? REAL_STOCK_DATA : null;', ctx);
ctx.allStocks = ctx.__D;

function inlineSubs(html, subs) {
  subs.forEach((id) => {
    const content = els[id] ? els[id]._html : '';
    html = html.replace(new RegExp('<div id="' + id + '"[^>]*>\\s*</div>', 'g'), '<div id="' + id + '">' + content + '</div>');
  });
  return html;
}

function renderStock(s) {
  ctx.currentStockId = s.id; ctx.__S = s;
  // 内在价值表（含 PSR）
  vm.runInContext('updateIntrinsicValue(globalThis.__S);', ctx);
  const intrinsic = els['intrinsicValueBox'] ? els['intrinsicValueBox']._html : '';
  // 三 Tab
  vm.runInContext('renderTechPanel(globalThis.__S);', ctx);
  vm.runInContext('renderFundamentalPanel(globalThis.__S);', ctx);
  vm.runInContext('renderSentimentPanel(globalThis.__S);', ctx);
  let tech = els['tab-tech']._html;
  let fund = els['tab-fund']._html;
  let sent = els['tab-sent']._html;
  tech = inlineSubs(tech, ['kpiStripBox','monthlyMiniBox','industryTrendBox','fundFlowBox']);
  fund = inlineSubs(fund, ['bizModelBox','earningsCheckBox','peerCompareBox','consensusBox','sellsideBox']);
  return { intrinsic, tech, fund, sent };
}

function block(s) {
  const r = renderStock(s);
  return '<section class="pv-block">' +
    '<h2 class="pv-h">' + s.name + ' (' + s.symbol + ')</h2>' +
    '<div class="pv-section"><div class="pv-tag">买卖测算 · 内在价值（含市销率PSR）</div>' + r.intrinsic + '</div>' +
    '<div class="pv-section"><div class="pv-tag">技术面 · 顶部页卡快捷跳转</div>' + r.tech + '</div>' +
    '<div class="pv-section"><div class="pv-tag">基本面 · 顶部页卡快捷跳转 + 深入商业分析</div>' + r.fund + '</div>' +
    '<div class="pv-section"><div class="pv-tag">情绪面 · 顶部页卡快捷跳转</div>' + r.sent + '</div>' +
    '</section>';
}

const byd = ctx.allStocks.find(x => x.symbol === '002594.SZ');
const fz = ctx.allStocks.find(x => x.symbol === '002027.SZ');

const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
  '<title>StockInsight 预览 · PSR + 深入商业分析 + 页卡导航</title>' +
  '<link rel="stylesheet" href="styles.css"><link rel="stylesheet" href="app-theme.css">' +
  '<style>body{margin:0;background:#f4f1ea;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}' +
  '.pv-block{border-bottom:3px solid #ddd;padding:8px 14px 40px}' +
  '.pv-h{position:sticky;top:0;background:#2f7ed8;color:#fff;margin:0;padding:10px 14px;z-index:40}' +
  '.pv-tag{display:inline-block;background:#e8f0fb;color:#2f6fed;border:1px solid #bcd4f0;border-radius:6px;padding:3px 10px;margin:14px 0 6px;font-size:12px;font-weight:600}' +
  '.pv-section{padding-bottom:18px}' +
  '/* 让预览里的页卡导航 sticky 生效 */' +
  '.detail-nav--pane{position:sticky;top:42px}' +
  '</style></head><body>' +
  '<script>function scrollToSection(id){var el=document.getElementById(id);if(el)el.scrollIntoView({behavior:"smooth",block:"start"});}<\/script>' +
  block(byd) + block(fz) +
  '</body></html>';

fs.writeFileSync('preview_panels.html', html);
console.log('written preview_panels.html (' + html.length + ' bytes)');
