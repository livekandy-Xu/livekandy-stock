// ============= 技术面图③ 数据层逻辑：CPI + 行业增速（独立于首页宏观模块） =============
// 纯加法扩展：在 js/macro.js 之后加载。仅新增全局函数，不改动任何现有逻辑。
// 依赖：window.MACRO_GROWTH（macro_growth_data.js）；复用 escapeHTML()（policy.js 全局）。
// 暴露：
//   window.renderIndustryGrowthCard(s)         —— 追加到技术面 techTail（图③ 之后）
//   window.MacroGrowth.{getCPI,getIndustryGrowthSeries,...}
//   window.MacroGrowth.saveManualIndustryGrowth(sym)  —— 手动卡"保存"按钮调用
(function () {
  'use strict';

  var G = (typeof MACRO_GROWTH !== 'undefined') ? MACRO_GROWTH : (window.MACRO_GROWTH || {});
  var MG_MANUAL_KEY = 'macro_growth_manual';
  var MG_CPI_MANUAL_KEY = 'macro_cpi_manual';

  // —— CPI 手动覆盖存储（全局，不区分股票）——
  function getManualCPI() {
    try {
      var v = JSON.parse(stateGet(MG_CPI_MANUAL_KEY) || 'null');
      return Array.isArray(v) ? v : null;
    } catch (e) { return null; }
  }
  function setManualCPI(arr) {
    try { stateSet(MG_CPI_MANUAL_KEY, JSON.stringify(arr)); return true; }
    catch (e) { return false; }
  }
  function getManualCPIYear(year) {
    var arr = getManualCPI();
    if (!arr) return null;
    for (var i = 0; i < arr.length; i++) if (+arr[i].year === +year) return arr[i].value;
    return null;
  }
  function setManualCPIYear(year, value) {
    var arr = getManualCPI() || [];
    var found = false;
    for (var i = 0; i < arr.length; i++) {
      if (+arr[i].year === +year) { arr[i].value = value; found = true; break; }
    }
    if (!found) arr.push({ year: +year, value: value });
    return setManualCPI(arr);
  }
  function getManualCPIYears() {
    var arr = getManualCPI() || [];
    return arr.map(function (d) { return d.year; }).sort(function (a, b) { return a - b; });
  }

  function getCPIRaw(year) {
    // 手动 > 真实（国家统计局）
    var m = getManualCPIYear(year);
    if (m != null) return m;
    if (G.cpiAnnual && G.cpiAnnual[year] != null) return G.cpiAnnual[year];
    return null;
  }

  // —— CPI（缺失年份兜底 3.5%，保留向后兼容）——
  function getCPI(year, fallback) {
    if (fallback == null) fallback = (G.cpiFallback != null ? G.cpiFallback : 3.5);
    var v = getCPIRaw(year);
    if (v != null) return v;
    return fallback;
  }

  // —— CPI（越界年份不编造：返回表中最新值而非 3.5% 兜底）——
  // 用于图③长期投影：2026 及以后尚无官方年度 CPI，回落到最新已知值（2025=0.0）而非编造 3.5%。
  function getCPIClamped(year) {
    var v = getCPIRaw(year);
    if (v != null) return v;
    var keys = G.cpiAnnual ? Object.keys(G.cpiAnnual).map(Number) : [];
    if (keys.length) {
      var maxY = keys.reduce(function (a, b) { return b > a ? b : a; });
      return G.cpiAnnual[maxY];
    }
    return (G.cpiGrowthDefault != null ? G.cpiGrowthDefault : 2.0);
  }

  // —— 单年行业增速（手动 > 真实 NBS > 默认 10%/年）——
  function getIndustryGrowthYear(symbol, year) {
    var def = (G.industryGrowthDefault != null) ? G.industryGrowthDefault : 10; // 用户指定默认 10%
    var manual = getManualIndustryGrowth(symbol);
    if (manual && manual.length) {
      for (var i = 0; i < manual.length; i++) {
        if (+manual[i].year === +year) return manual[i].value;
      }
    }
    var ser = getIndustryGrowthSeries(symbol);
    if (ser && ser.length) {
      for (var j = 0; j < ser.length; j++) {
        if (+ser[j].year === +year) return ser[j].value;
      }
    }
    return def;
  }

  // —— 写入单年手动行业增速（覆盖或追加）——
  function setManualIndustryGrowthYear(symbol, year, value) {
    var arr = getManualIndustryGrowth(symbol) || [];
    var found = false;
    for (var i = 0; i < arr.length; i++) {
      if (+arr[i].year === +year) { arr[i].value = value; found = true; break; }
    }
    if (!found) arr.push({ year: +year, value: value });
    return setManualIndustryGrowth(symbol, arr);
  }

  // —— 给定年份列表，返回 {year: 有效增速(%)}（缺省按默认）——
  function getAllIndustryGrowthYears(symbol, years) {
    var out = {};
    (years || []).forEach(function (y) { out[y] = getIndustryGrowthYear(symbol, y); });
    return out;
  }

  // —— 股票 → NBS 行业大类 / '保险' / null ——
  function nbsCodeFor(symbol) {
    if (G.stockIndustryMap && G.stockIndustryMap[symbol] != null) return G.stockIndustryMap[symbol];
    return null;
  }

  function seriesFromObj(seriesObj, src, name) {
    if (!seriesObj) return [];
    return Object.keys(seriesObj).map(function (y) {
      return {
        year: +y,
        value: seriesObj[y],
        source: src,
        name: name,
        cadence: (y === '2023' ? '1-9月累计' : '全年')
      };
    }).sort(function (a, b) { return a.year - b.year; });
  }

  // 返回真实行业增速序列 [{year,value,source,name,cadence}] 或 null（需手动填写）
  function getIndustryGrowthSeries(symbol) {
    var code = nbsCodeFor(symbol);
    if (!code) return null;
    if (code === '保险') {
      var fg = G.financeGrowth && G.financeGrowth['保险'];
      if (!fg) return null;
      return seriesFromObj(fg.series, fg.src, fg.name);
    }
    var cat = G.industryRevGrowth && G.industryRevGrowth[code];
    if (!cat) return null;
    return seriesFromObj(cat.series, cat.src, cat.name);
  }

  // —— 手动填写（stateStore 内存态）——
  function getManualIndustryGrowth(symbol) {
    try {
      var all = JSON.parse(stateGet(MG_MANUAL_KEY) || '{}');
      return all[symbol] || null;
    } catch (e) { return null; }
  }
  function setManualIndustryGrowth(symbol, arr) {
    try {
      var all = JSON.parse(stateGet(MG_MANUAL_KEY) || '{}');
      all[symbol] = arr;
      stateSet(MG_MANUAL_KEY, JSON.stringify(all));
      return true;
    } catch (e) { return false; }
  }

  // —— 渲染「行业增速数据源」卡（技术面图③ 待用）——
  function renderIndustryGrowthCard(s) {
    if (!s) return '';
    var sym = s.symbol;
    var series = getIndustryGrowthSeries(sym);
    var title = '行业增速数据源（技术面图③ 待用）';

    if (series && series.length) {
      // 真实序列 → 只读柱状
      var bars = series.map(function (d) {
        var h = Math.max(6, Math.min(110, Math.abs(d.value) * 4 + 8));
        var color = d.value >= 0 ? 'var(--up,#C0392B)' : 'var(--down,#1E8E5A)';
        return '<div class="mig-bar" title="' + d.year + '：' + (d.value > 0 ? '+' : '') + d.value + '% (' + d.cadence + ')">' +
          '<div class="mig-bar-val">' + (d.value > 0 ? '+' : '') + d.value + '%</div>' +
          '<div class="mig-bar-col" style="height:' + h + 'px;background:' + color + '"></div>' +
          '<div class="mig-bar-yr">' + d.year + '</div>' +
          '<div class="mig-bar-cad">' + d.cadence + '</div></div>';
      }).join('');
      return '<div class="panel-card" id="indGrowthCard_' + sym + '">' +
        '<div class="panel-card-title">' + escapeHTML(title) + ' <span class="src-tag">真实·国家统计局</span></div>' +
        '<div class="cap-sub-label">行业营业收入同比增速（供图③右轴）</div>' +
        '<div class="mig-bars">' + bars + '</div>' +
        '<div class="cap-sub-label">来源：' + escapeHTML(series[0].source || '') +
        ' · 2023 为 1—9 月累计同比（全年分行业营收未取齐，作趋势代理）</div>' +
        '<div class="mod-refresh-row" style="margin-top:8px">' +
          '<button class="mod-refresh-btn" onclick="refreshStaticModule(\'growth\', this)">🔄 刷新数据源（落库）</button>' +
          '<span class="mod-refresh-hint">静态整理快照（macro_growth_data.js）· 点此重整理并落库</span>' +
        '</div>' +
        '</div>';
    }

    // 无 NBS 工业对应序列 → 行业增速改由图③底部逐年度输入框调整（默认 10%），此处仅作说明
    var manual = getManualIndustryGrowth(sym) || [];
    var manualYears = manual.map(function (d) { return d.year; }).sort(function (a, b) { return a - b; });
    var savedNote = manualYears.length
      ? '（已存本地手动值：' + manualYears.join('、') + ' 年，已在图③投影线生效）'
      : '（尚无手动值，图③按默认 10%/年计算并展示）';
    return '<div class="panel-card" id="indGrowthCard_' + sym + '">' +
      '<div class="panel-card-title">' + escapeHTML(title) + ' <span class="src-tag">手动</span></div>' +
      '<div class="cap-sub-label">该股票属服务业 / 零售 / 平台 / 保险等，无 NBS 工业企业对应序列。' +
      '行业增速请在<b>上方图③「价格 vs 行业增长 / 通胀」</b>底部的逐年度输入框调整（缺省 10%/年），改动即重绘投影线。' + savedNote + '</div>' +
      '<div class="mod-refresh-row" style="margin-top:8px">' +
        '<button class="mod-refresh-btn" onclick="refreshStaticModule(\'growth\', this)">🔄 刷新数据源（落库）</button>' +
        '<span class="mod-refresh-hint">静态整理快照（macro_growth_data.js）· 点此重整理并落库</span>' +
      '</div>' +
      '</div>';
  }

  // —— 渲染「CPI 数据源」卡（技术面图③ 待用 / 展现真实来源 + 手动覆盖）——
  function renderCPICard(s) {
    if (!s) return '';
    var title = 'CPI 通胀数据源（技术面图③ 投影用）';
    var annual = G.cpiAnnual || {};
    var years = Object.keys(annual).map(Number).sort(function (a, b) { return a - b; });
    var manualYears = getManualCPIYears();
    var maxAbs = 1;
    years.forEach(function (y) { maxAbs = Math.max(maxAbs, Math.abs(annual[y])); });
    var bars = years.map(function (y) {
      var v = annual[y];
      var isManual = manualYears.indexOf(y) >= 0;
      var h = Math.max(4, Math.min(96, Math.abs(v) / maxAbs * 90 + 4));
      var color = v >= 0 ? '#E08A2B' : 'var(--down,#1E8E5A)';
      var tag = isManual ? ' <span class="src-tag-warn" style="margin-left:4px">手动</span>' : '';
      return '<div class="mig-bar" title="' + y + '：' + (v > 0 ? '+' : '') + v + '%（' + (isManual ? '手动覆盖' : '国家统计局') + '）">' +
        '<div class="mig-bar-val">' + (v > 0 ? '+' : '') + v + '%' + tag + '</div>' +
        '<div class="mig-bar-col" style="height:' + h + 'px;background:' + color + '"></div>' +
        '<div class="mig-bar-yr">' + y + '</div></div>';
    }).join('');
    var srcNote = (G.cpiSrc || '国家统计局 居民消费价格指数(上年=100)');
    var manualNote = manualYears.length
      ? '（已存本地手动覆盖：' + manualYears.join('、') + ' 年，已在图③ CPI 投影线生效；可在图③底部逐年度输入调整）'
      : '（可在图③「价格 vs 行业增长 / 通胀」底部逐年度输入覆盖，改动即重绘 CPI 投影线）';
    return '<div class="panel-card" id="techCpi">' +
      '<div class="panel-card-title">' + escapeHTML(title) + ' <span class="src-tag">真实·国家统计局</span></div>' +
      '<div class="cap-sub-label">全国居民消费价格指数同比增速（上年=100）</div>' +
      '<div class="mig-bars">' + bars + '</div>' +
      '<div class="cap-sub-label">来源：' + escapeHTML(srcNote) + '。越界年（2026+）回落最新真实值，不编造。' + manualNote + '</div>' +
      '<div class="mod-refresh-row" style="margin-top:8px">' +
        '<button class="mod-refresh-btn" onclick="refreshStaticModule(\'growth\', this)">🔄 刷新数据源（落库）</button>' +
        '<span class="mod-refresh-hint">静态整理快照（macro_growth_data.js）· 点此重整理并落库</span>' +
      '</div>' +
      '</div>';
  }

  // 手动卡"保存"：收集输入 → 存 localStorage → 就地重渲染为只读摘要
  function saveManualIndustryGrowth(sym) {
    var years = (G.manualYears || [2020, 2021, 2022, 2023, 2024]);
    var arr = [];
    years.forEach(function (y) {
      var el = document.getElementById('mig_' + sym + '_' + y);
      if (el && el.value !== '') {
        var num = parseFloat(el.value);
        if (!isNaN(num)) arr.push({ year: y, value: num });
      }
    });
    setManualIndustryGrowth(sym, arr);
    var card = document.getElementById('indGrowthCard_' + sym);
    if (card) card.outerHTML = renderIndustryGrowthCard({ symbol: sym });
  }

  // —— 解析当前股票对象（供重渲染）——
  function resolveStock(symbol) {
    var stock = null;
    if (symbol && typeof allStocks !== 'undefined' && allStocks && allStocks.length) {
      stock = allStocks.filter(function (x) { return x.symbol === symbol; })[0] || null;
    }
    if (!stock && symbol && typeof currentStockId !== 'undefined' && currentStockId && typeof allStocks !== 'undefined') {
      stock = allStocks.filter(function (x) { return x.id === currentStockId; })[0] || null;
    }
    if (!stock && symbol && typeof getStockById === 'function') stock = getStockById(symbol) || null;
    return stock;
  }

  // —— 重渲染图③（行业增速 / CPI 手动编辑后调用）——
  function refreshTechPriceInd(symbol) {
    try {
      var stock = resolveStock(symbol);
      if (!stock) return;
      var box = (typeof document !== 'undefined') && document.getElementById('techPriceInd');
      if (box && typeof renderTechPriceIndustryChart === 'function') {
        box.innerHTML = renderTechPriceIndustryChart(stock);
      }
    } catch (e) { /* 重渲染失败静默 */ }
  }
  // 重渲染 CPI 卡（手动覆盖后，展示手动标识）
  function refreshCPICard(symbol) {
    try {
      var stock = resolveStock(symbol);
      if (!stock) return;
      var card = (typeof document !== 'undefined') && document.getElementById('techCpi');
      if (card && typeof renderCPICard === 'function') {
        card.outerHTML = renderCPICard(stock);
      }
    } catch (e) { /* 重渲染失败静默 */ }
  }

  // —— 图③ 底部控件：应用 / 重置 行业增速（手动覆盖真实，存 localStorage）——
  function tpiApplyGrowth(symbol) {
    if (typeof document === 'undefined') return;
    var prefix = 'tpi_g_' + symbol + '_';
    var inputs = [];
    try { inputs = Array.prototype.slice.call(document.querySelectorAll('input[id^="' + prefix + '"]')); } catch (e) { inputs = []; }
    for (var k = 0; k < inputs.length; k++) {
      var el = inputs[k];
      var yr = el.id.slice(prefix.length);
      var num = parseFloat(el.value);
      if (isNaN(num)) num = (G.industryGrowthDefault != null ? G.industryGrowthDefault : 10);
      setManualIndustryGrowthYear(symbol, yr, num);
    }
    refreshTechPriceInd(symbol);
  }
  function tpiResetGrowth(symbol) {
    setManualIndustryGrowth(symbol, []); // 清空手动 → 回落真实/默认 10%
    refreshTechPriceInd(symbol);
  }

  // —— 图③ 底部控件：应用 / 重置 CPI（手动覆盖真实，存 localStorage）——
  function tpiApplyCPI(symbol) {
    if (typeof document === 'undefined') return;
    var prefix = 'tpi_c_' + symbol + '_';
    var inputs = [];
    try { inputs = Array.prototype.slice.call(document.querySelectorAll('input[id^="' + prefix + '"]')); } catch (e) { inputs = []; }
    for (var k = 0; k < inputs.length; k++) {
      var el = inputs[k];
      var yr = el.id.slice(prefix.length);
      var num = parseFloat(el.value);
      if (isNaN(num)) num = (typeof MacroGrowth !== 'undefined') ? MacroGrowth.getCPIClamped(+yr) : 2.0;
      setManualCPIYear(yr, num);
    }
    refreshTechPriceInd(symbol);
    refreshCPICard(symbol);
  }
  function tpiResetCPI(symbol) {
    setManualCPI([]); // 清空手动 → 回落真实/最新值
    refreshTechPriceInd(symbol);
    refreshCPICard(symbol);
  }

  // 暴露全局（panels.js 直接调用 renderIndustryGrowthCard / renderCPICard；onclick 调用 MacroGrowth.*）
  window.renderIndustryGrowthCard = renderIndustryGrowthCard;
  window.renderCPICard = renderCPICard;
  window.MacroGrowth = {
    getCPI: getCPI,
    getCPIClamped: getCPIClamped,
    nbsCodeFor: nbsCodeFor,
    getIndustryGrowthSeries: getIndustryGrowthSeries,
    getIndustryGrowthYear: getIndustryGrowthYear,
    setManualIndustryGrowthYear: setManualIndustryGrowthYear,
    getAllIndustryGrowthYears: getAllIndustryGrowthYears,
    getManualIndustryGrowth: getManualIndustryGrowth,
    setManualIndustryGrowth: setManualIndustryGrowth,
    renderIndustryGrowthCard: renderIndustryGrowthCard,
    renderCPICard: renderCPICard,
    saveManualIndustryGrowth: saveManualIndustryGrowth,
    refreshTechPriceInd: refreshTechPriceInd,
    refreshCPICard: refreshCPICard,
    tpiApplyGrowth: tpiApplyGrowth,
    tpiResetGrowth: tpiResetGrowth,
    getManualCPIYear: getManualCPIYear,
    setManualCPIYear: setManualCPIYear,
    getManualCPIYears: getManualCPIYears,
    tpiApplyCPI: tpiApplyCPI,
    tpiResetCPI: tpiResetCPI
  };

  // 供图③ 季度投影调用：单季度复利因子（年化率 → 季度）
  window.tpiQuarterFactor = function tpiQuarterFactor(annualPct) {
    var r = (annualPct == null ? 0 : annualPct) / 100;
    return Math.pow(1 + r, 0.25) - 1;
  };
  if (typeof globalThis !== 'undefined') globalThis.tpiQuarterFactor = window.tpiQuarterFactor;
})();
