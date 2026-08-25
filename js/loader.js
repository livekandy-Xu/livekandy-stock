// ============= FR4 懒加载器（原生 JS，无依赖，无打包器） =============
// 职责：把首屏之外约 70 个脚本改为「后台按需/顺序加载」，使首屏壳体积从 ~9MB 降到 < 500KB。
//  - SI.MANIFEST：后台加载清单（src 顺序严格对齐原 prototype.html）。
//  - SI.loadScriptOnce(src, cb)：幂等加载单个脚本，onload 后执行该 src 的注册钩子。
//  - SI.onDataLoaded(src, fn)：注册「某脚本加载完成后」的合并钩子（如全量数据并入内存个股）。
//  - SI.preloadCore(cb)：非阻塞、顺序预加载整个 MANIFEST（首屏不等待渲染）。
//  - SI.ensure(srcs, cb)：确保一组脚本已加载后再执行 cb（幂等、并行安全）。
window.SI = window.SI || {};

// 顺序严格等于原 prototype.html 中「除首屏壳+索引外」的全部 <script src> 顺序。
// 其中 js/margin_data.js 与 js/region_split_real.js 为 Phase B 他人未提交文件，
// 仍保留后台加载条目（本地开发不缺脚本），但本次提交不包含它们。
SI.MANIFEST = [
  'real_data.js',
  'extra_stocks.js',
  'data_cache.js',
  'business_segments.js',
  'policy_data.js',
  'plan_data.js',
  'us_policy_data.js',
  'opinion_data.js',
  'heat_data.js',
  'js/guba_sentiment.js',
  'macro_data.js',
  'buffett_data.js',
  'buffett_us_data.js',
  'csi_dividend_data.js',
  'observe_data.js',
  'macro_growth_data.js',
  'stock_listing.js',
  'js/region_split_demo.js',
  'js/region_split_real.js',
  'celebrity_data.js',
  'management_speech_data.js',
  'js/key_persons.js',
  'industry_data.js',
  'js/fundamental_live.js',
  'js/live_financials.js',
  'js/analyst_forecast.js',
  'js/report_narrative.js',
  'holders_data.js',
  'js/detail.js',
  'js/panels.js',
  'js/panels_tech.js',
  'js/holders.js',
  'js/quarterly_financials.js',
  'js/northbound_data.js',
  'js/panels_fund.js',
  'js/report_notes.js',
  'js/news_count.js',
  'js/margin_data.js',
  'js/market_margin_data.js',
  'js/turnover_5y.js',
  'js/panels_sent.js',
  'js/external_view.js',
  'js/policy.js',
  'js/us_policy.js',
  'js/macro.js',
  'js/buffett.js',
  'js/observe.js',
  'js/plan_diff.js',
  'js/macro_growth.js',
  'js/celebrity.js',
  'js/intrinsic.js',
  'js/data_holistic.js',
  'js/analysis.js',
  'js/provenance_ui.js',
  'js/business_structure.js',
  'js/roe_history.js',
  'js/pe_history.js',
  'js/sixgate.js',
  'js/sotp.js',
  'js/buysell.js',
  'js/notes.js',
  'js/events_data.js',
  'js/panels_event.js',
  'js/section_explain.js',
  'js/ask_card.js',
  'js/research.js',
  'js/research2.js',
  'js/report_analysis.js',
  'js/research_reports.js',
  'js/research_track.js',
  'js/keyboard.js',
  'js/data_meta.js',
  'js/merge_cache.js'
];

// 已加载注册表：src -> true
SI.loaded = SI.loaded || {};
// 钩子注册表：src -> [fn]
SI.hooks = SI.hooks || {};
// 在途标记：src -> true（防止 ensure 与 preloadCore 并发时重复注入同一 <script>）
SI._loading = SI._loading || {};
// 在途等待队列：src -> [cb]
SI._pending = SI._pending || {};

// 幂等加载单个脚本。loaded 已 true 则直接回 cb；在途则把 cb 挂到 pending；
// 否则注入 <script>，onload 时标记 loaded + 执行钩子 + 触发 pending + 回 cb。
// onerror 也标记 loaded 并回 cb（不阻塞后续逻辑）。
SI.loadScriptOnce = function (src, cb) {
  if (!src) { if (cb) cb(); return; }
  if (SI.loaded[src]) { if (cb) cb(); return; }
  if (SI._loading[src]) {
    (SI._pending[src] = SI._pending[src] || []).push(cb);
    return;
  }
  SI._loading[src] = true;
  var s = document.createElement('script');
  s.src = src + (src.indexOf('?') >= 0 ? '&' : '?') + '_v=' + (SI.CACHE_BUSTER || Date.now());
  s.onload = function () {
    SI.loaded[src] = true;
    SI._loading[src] = false;
    var hs = SI.hooks[src] || [];
    for (var i = 0; i < hs.length; i++) {
      try { hs[i](); } catch (e) { if (typeof console !== 'undefined' && console.error) console.error('[SI] hook error for ' + src, e); }
    }
    var ps = SI._pending[src] || [];
    delete SI._pending[src];
    for (var j = 0; j < ps.length; j++) { if (ps[j]) ps[j](); }
    if (cb) cb();
  };
  s.onerror = function () {
    // 加载失败也放行，避免单文件缺失卡死整条链路
    SI.loaded[src] = true;
    SI._loading[src] = false;
    var ps2 = SI._pending[src] || [];
    delete SI._pending[src];
    for (var k = 0; k < ps2.length; k++) { if (ps2[k]) ps2[k](); }
    if (cb) cb();
  };
  document.body.appendChild(s);
};

// 注册「某脚本加载完成后」的钩子；若该 src 已 loaded 则立即执行。
SI.onDataLoaded = function (src, fn) {
  if (!src || typeof fn !== 'function') return;
  if (SI.loaded[src]) { fn(); return; }
  (SI.hooks[src] = SI.hooks[src] || []).push(fn);
};

// 非阻塞、顺序预加载整个 MANIFEST。用递归 onload 链保证顺序，
// 全部完成后回调 cb（不 await 首屏渲染）。
SI.preloadCore = function (cb) {
  var list = SI.MANIFEST || [];
  var i = 0;
  function next() {
    if (i >= list.length) { if (cb) cb(); return; }
    var src = list[i++];
    SI.loadScriptOnce(src, next);
  }
  next();
};

// 确保一组脚本全部 loaded 后再执行 cb（幂等安全；已 loaded 立即回，未 loaded 并发加载）。
SI.ensure = function (srcs, cb) {
  if (!srcs || !srcs.length) { if (cb) cb(); return; }
  var remaining = srcs.length;
  var done = false;
  function dec() {
    remaining--;
    if (remaining <= 0 && !done) { done = true; if (cb) cb(); }
  }
  for (var n = 0; n < srcs.length; n++) {
    SI.loadScriptOnce(srcs[n], dec);
  }
};
