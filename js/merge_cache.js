// ============= MERGE CACHE · 数据层合并（纯加法，零改动 detail/app/state） =============
// 职责：将预拉取的 window.STOCK_DATA_CACHE 深合并进全局 allStocks（仅填数据，不重渲染）。
//
// 加载时序（见 data_layer_design.md §3.3）：
//   prototype.html 中 data_cache.js 在 head 的 real_data.js 之后挂载 window.STOCK_DATA_CACHE；
//   app.js 末尾同步调用 init() 填充 allStocks；本文件在 app.js 之后同步执行 → allStocks 已就绪 → 立即合并。
//   兜底：若 init() 尚未就绪，挂 DOMContentLoaded 在 init 之后合并。
//
// 合并仅按 s.symbol 查表，把 financials/news/industry/capital_flow/volumes 整体覆盖写入 s。
// real_data.js 的股票对象不含这些字段（经 grep 确认 0 命中），整体替换安全无副作用。

(function mergeStockDataCache() {
  'use strict';

  if (typeof STOCK_DATA_CACHE === 'undefined' || !STOCK_DATA_CACHE) return;

  // 时序兜底：allStocks 未就绪则延迟到 DOMContentLoaded（init 之后）合并
  if (typeof allStocks === 'undefined' || !Array.isArray(allStocks) || allStocks.length === 0) {
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('DOMContentLoaded', mergeStockDataCache);
    }
    return;
  }

  // 仅合并这 5 个数据维度（truth fields），其余字段不动
  var DIMS = ['financials', 'news', 'industry', 'capital_flow', 'volumes'];
  var merged = 0;

  allStocks.forEach(function (s) {
    if (!s || !s.symbol) return;
    var c = STOCK_DATA_CACHE[s.symbol];
    if (!c) return;
    DIMS.forEach(function (dim) {
      // 仅当缓存含该键时整体覆盖写入（缓存无该键则不动 s，保留原值）
      if (dim in c) s[dim] = c[dim];
    });
    merged++;
  });

  if (typeof window !== 'undefined' && window.console) {
    window.console.log('[merge_cache] merged data for ' + merged + '/' + allStocks.length + ' stocks');
  }
})();
