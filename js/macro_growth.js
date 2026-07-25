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

  // —— CPI（缺失年份兜底 3.5%）——
  function getCPI(year, fallback) {
    if (fallback == null) fallback = (G.cpiFallback != null ? G.cpiFallback : 3.5);
    if (G.cpiAnnual && G.cpiAnnual[year] != null) return G.cpiAnnual[year];
    return fallback;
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

  // —— 手动填写（localStorage）——
  function getManualIndustryGrowth(symbol) {
    try {
      var all = JSON.parse(localStorage.getItem(MG_MANUAL_KEY) || '{}');
      return all[symbol] || null;
    } catch (e) { return null; }
  }
  function setManualIndustryGrowth(symbol, arr) {
    try {
      var all = JSON.parse(localStorage.getItem(MG_MANUAL_KEY) || '{}');
      all[symbol] = arr;
      localStorage.setItem(MG_MANUAL_KEY, JSON.stringify(all));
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
        '</div>';
    }

    // 手动填写
    var manual = getManualIndustryGrowth(sym) || [];
    var mmap = {};
    manual.forEach(function (d) { mmap[d.year] = d.value; });
    var years = G.manualYears || [2020, 2021, 2022, 2023, 2024];
    var rows = years.map(function (y) {
      var v = (mmap[y] != null) ? mmap[y] : '';
      return '<div class="mig-edit-row"><span class="mig-edit-yr">' + y + '</span>' +
        '<input class="macro-input mig-input" id="mig_' + sym + '_' + y + '" value="' + v + '" placeholder="%" /></div>';
    }).join('');
    return '<div class="panel-card" id="indGrowthCard_' + sym + '">' +
      '<div class="panel-card-title">' + escapeHTML(title) + ' <span class="src-tag">手动填写</span></div>' +
      '<div class="cap-sub-label">该股票属服务业 / 零售 / 园区等，无 NBS 工业企业对应序列。请填入行业增速（%），' +
      '存本地后供图③右轴使用。</div>' +
      '<div class="mig-edit">' + rows + '</div>' +
      '<button class="refresh-btn" style="background:#2f7ed8" onclick="MacroGrowth.saveManualIndustryGrowth(\'' + sym + '\')">保存行业增速</button>' +
      '<span class="macro-form-hint">数据存于本地(localStorage)，刷新后保留；正式上线需对接真实数据源。</span>' +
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

  // 暴露全局（panels.js 直接调用 renderIndustryGrowthCard；onclick 调用 MacroGrowth.save...）
  window.renderIndustryGrowthCard = renderIndustryGrowthCard;
  window.MacroGrowth = {
    getCPI: getCPI,
    nbsCodeFor: nbsCodeFor,
    getIndustryGrowthSeries: getIndustryGrowthSeries,
    getManualIndustryGrowth: getManualIndustryGrowth,
    setManualIndustryGrowth: setManualIndustryGrowth,
    renderIndustryGrowthCard: renderIndustryGrowthCard,
    saveManualIndustryGrowth: saveManualIndustryGrowth
  };
})();
