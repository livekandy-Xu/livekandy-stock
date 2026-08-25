// =====================================================================
// holders.js — 股东结构卡（技术面）：股东户数 / 股价 / 机构持仓比例 / 北向
// ---------------------------------------------------------------------
// 数据优先级：实时 akshare（HOLDERS_LIVE，由 fetchHoldersLive 异步回填）
//             > 离线演示（HOLDERS_DATA，holders_data.js，标注「演示」）。
// 渲染由面板的 holderStructBox 容器触发；本文件在加载时挂全局函数。
// 颜色语义：价格涨=红(--up) 跌=绿(--down)；户数/机构比例用中性强调色。
// =====================================================================

var HOLDERS_LIVE = {};   // symbol -> 实时真实数据（覆盖演示）

// 符号归一化：real_data.js 的 symbol 带市场后缀（002594.SZ / 09988.HK），
// 而 HOLDERS_DATA / akshare 用裸代码（002594 / 09988）。统一去后缀再查表。
function hsNormSym(sym) {
  if (!sym) return sym;
  return String(sym).replace(/\.(SZ|SH|BJ|HK)$/i, '').toUpperCase();
}

function hsFmtInt(v) {
  if (v == null) return '—';
  if (Math.abs(v) >= 10000) return (v / 10000).toFixed(2) + '万户';
  return Math.round(v).toLocaleString('zh-CN') + '户';
}
function hsFmtPct(v) { return v == null ? '—' : v.toFixed(1) + '%'; }
function hsFmtPrice(v) { return v == null ? '—' : '¥' + v.toFixed(2); }
function hsFmtShares(v) {  // 北向持股数：自适应 股/万股/亿股
  if (v == null) return '—';
  var a = Math.abs(v);
  if (a >= 1e8) return (v / 1e8).toFixed(2) + ' 亿股';
  if (a >= 1e4) return (v / 1e4).toFixed(2) + ' 万股';
  return Math.round(v) + ' 股';
}

// 由股东户数披露日历日推导「年-季」键（如 2025-06-30 → 2025Q2），
// 用于股价季线桶对齐与 x 轴标签统一（避免日历日与季标签混排）。
function hsYQ(dStr) {
  var s = String(dStr || '');
  // 兼容两种口径：日历日 'YYYY-MM-DD'（真实/实时源）与简写季键 'YYYYQn'（演示 demo 数据）
  var m = /^(\d{4})-(\d{2})/.exec(s);
  if (m) {
    var yr = +m[1], mo = +m[2];
    if (yr >= 1990 && mo >= 1 && mo <= 12) return yr + 'Q' + (Math.floor((mo - 1) / 3) + 1);
    return null;
  }
  var q = /^(\d{4})Q([1-4])$/.exec(s);
  if (q) return q[1] + 'Q' + q[2];
  return null;
}
function hsFmtQLabel(dStr) {
  var yq = hsYQ(dStr);
  return yq ? yq : String(dStr || '');
}

// 股东结构 / 机构持仓 / 股价 —— 组合图（双 Y 轴）
// 左 Y 轴：股东户数（户，转换为万）；右 Y 轴：股价（元）；
// 机构持仓比例 (%) 在图内逐点标注（不占 Y 轴，避免和股价/户数三轴拥挤）。
// 三系列 5 年 20 季度同步展示，避免原 3 栏独立小图需逐张对照。
function hsComboChart(opts) {
  var holders = opts.holders || [];   // [{date,count,qoq}]
  var inst = opts.inst || [];         // [{date,ratio}]
  var prices = opts.prices || [];     // [{date,price}]（季度均价，来自 price_history 聚合）
  var W = 800, H = 240;
  var padL = 50, padR = 58, padT = 14, padB = 26;
  var n = Math.max(holders.length, inst.length, prices.length);
  if (!n) return '<div class="placeholder-empty sm">无时序数据</div>';

  // X 坐标：等距分布 20 季度
  function X(i) { return padL + (n === 1 ? (W - padL - padR) / 2 : (W - padL - padR) * i / (n - 1)); }
  var iw = W - padL - padR, ih = H - padT - padB;

  // —— 左 Y 轴：股东户数 → 万户 —— //
  var hCounts = holders.map(function (x) { return x.count; }).filter(function (v) { return v != null; });
  var hMin = hCounts.length ? Math.min.apply(null, hCounts) : 0;
  var hMax = hCounts.length ? Math.max.apply(null, hCounts) : 1;
  // 户数轴向下取整到整数万/5 万
  var hSpan = hMax - hMin;
  var hStep = Math.max(1, Math.ceil(hSpan / 4 / 10000) * 10000);
  var hNiceMin = Math.max(0, Math.floor(hMin / hStep) * hStep);
  var hNiceMax = Math.ceil(hMax / hStep) * hStep;
  if (hNiceMax === hNiceMin) hNiceMax = hNiceMin + hStep;
  function Yh(v) { return padT + ih * (1 - (v - hNiceMin) / (hNiceMax - hNiceMin)); }

  // —— 右 Y 轴：股价 —— //
  var pVals = prices.map(function (x) { return x.price; }).filter(function (v) { return v != null; });
  var pMin = pVals.length ? Math.min.apply(null, pVals) : 0;
  var pMax = pVals.length ? Math.max.apply(null, pVals) : 1;
  var pSpan = pMax - pMin;
  var pStep = Math.max(0.5, Math.ceil(pSpan / 4 * 10) / 10);
  var pNiceMin = Math.max(0, Math.floor(pMin / pStep) * pStep);
  var pNiceMax = Math.ceil(pMax / pStep) * pStep;
  if (pNiceMax === pNiceMin) pNiceMax = pNiceMin + pStep;
  function Yp(v) { return padT + ih * (1 - (v - pNiceMin) / (pNiceMax - pNiceMin)); }

  // 起始价、末价判定涨跌
  var firstP = pVals.length ? pVals[0] : null;
  var lastP = pVals.length ? pVals[pVals.length - 1] : null;
  var priceUp = (firstP != null && lastP != null) ? (lastP >= firstP) : true;
  var priceColor = priceUp ? 'var(--up)' : 'var(--down)';

  // —— X 轴标签：每 4 季度（每年 Q1）+ 首末；统一用「年-季」标签避免日历日与季标签混排 —— //
  var xLabels = [];
  for (var i = 0; i < n; i++) {
    if (i === 0 || i === n - 1 || (i % 4 === 0)) {
      var dl = (holders[i] || inst[i] || prices[i] || {}).date || '';
      xLabels.push({ i: i, lbl: (typeof hsFmtQLabel === 'function') ? hsFmtQLabel(dl) : dl });
    }
  }

  var f = '<svg class="hs-chart hs-combo" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid meet" width="100%" height="' + H + '">';
  // 基线网格
  [0, 0.5, 1].forEach(function (t) {
    var gy = padT + ih * t;
    f += '<line x1="' + padL + '" y1="' + gy.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + gy.toFixed(1) + '" class="hs-grid"/>';
  });
  // 左 Y 轴（户数 万）
  [0, 0.5, 1].forEach(function (t) {
    var v = hNiceMin + (hNiceMax - hNiceMin) * (1 - t);
    var yy = padT + ih * t;
    f += '<text x="' + (padL - 6) + '" y="' + (yy + 3).toFixed(1) + '" class="hs-yl" text-anchor="end">' + (v / 10000).toFixed(v >= 100000 ? 0 : 1) + '万</text>';
  });
  // 右 Y 轴（股价 元）
  [0, 0.5, 1].forEach(function (t) {
    var v = pNiceMin + (pNiceMax - pNiceMin) * (1 - t);
    var yy = padT + ih * t;
    f += '<text x="' + (W - padR + 6) + '" y="' + (yy + 3).toFixed(1) + '" class="hs-yl" text-anchor="start">¥' + v.toFixed(2) + '</text>';
  });

  // —— ① 股东户数柱 —— //
  var bw = Math.max(4, iw / n * 0.55);
  holders.forEach(function (x, i) {
    if (x.count == null) return;
    var cx = X(i), by = Yh(x.count), bh = padT + ih - by;
    var tip = '股东户数 ' + x.date + '：' + hsFmtInt(x.count) + (x.qoq != null ? '（环比 ' + (x.qoq > 0 ? '+' : '') + x.qoq.toFixed(1) + '%）' : '');
    f += '<rect x="' + (cx - bw / 2).toFixed(1) + '" y="' + by.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + bh.toFixed(1) + '" fill="#3b82f6" opacity="0.72" data-tip="' + (typeof tipAttr === 'function' ? tipAttr(tip) : tip) + '"/>';
  });

  // —— ② 机构持仓比例（紫线 + 圆点）—— //
  if (inst.length >= 2) {
    var iPts = inst.map(function (x, i) { return { x: X(i), y: padT + ih * (1 - (x.ratio - 18) / (94 - 18)), r: x.ratio }; })
      .filter(function (p) { return p.y >= padT - 4 && p.y <= padT + ih + 4; });
    if (iPts.length >= 2) {
      var poly = iPts.map(function (p) { return p.x.toFixed(1) + ',' + p.y.toFixed(1); }).join(' ');
      f += '<polyline points="' + poly + '" fill="none" stroke="#8b5cf6" stroke-width="1.6" stroke-dasharray="4 3" opacity="0.85"/>';
    }
    iPts.forEach(function (p) {
      var tip = '机构持仓 ' + (inst[iPts.indexOf(p)] || {}).date + '：' + p.r.toFixed(1) + '%';
      f += '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="2.6" fill="#8b5cf6" data-tip="' + (typeof tipAttr === 'function' ? tipAttr(tip) : tip) + '"/>';
    });
  }

  // —— ③ 股价折线 + 圆点（右 Y 轴）—— //
  if (prices.length >= 2) {
    var pPts = prices.map(function (x, i) { return x.price != null ? { x: X(i), y: Yp(x.price), raw: x } : null; }).filter(Boolean);
    if (pPts.length >= 2) {
      var polyP = pPts.map(function (p) { return p.x.toFixed(1) + ',' + p.y.toFixed(1); }).join(' ');
      f += '<polyline points="' + polyP + '" fill="none" stroke="' + priceColor + '" stroke-width="2" stroke-linejoin="round"/>';
    }
    pPts.forEach(function (p) {
      var tip = '股价 ' + p.raw.date + '：¥' + p.raw.price.toFixed(2) + '（季均价）';
      f += '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="2.6" fill="' + priceColor + '" data-tip="' + (typeof tipAttr === 'function' ? tipAttr(tip) : tip) + '"/>';
    });
  }

  // —— X 轴标签 —— //
  xLabels.forEach(function (l) {
    f += '<text x="' + X(l.i).toFixed(1) + '" y="' + (H - 8) + '" class="hs-xl" text-anchor="middle">' + l.lbl + '</text>';
  });

  // 图例（机构持仓仅在有真实数据时展示，避免「无数据却显示图例」的误导）
  var legendInst = (inst.length >= 2)
    ? '<line x1="118" y1="3" x2="138" y2="3" stroke="#8b5cf6" stroke-width="1.6" stroke-dasharray="4 3"/>' +
      '<circle cx="128" cy="3" r="2.2" fill="#8b5cf6"/>' +
      '<text x="142" y="6" class="hs-legend">机构持仓(%)</text>'
    : '';
  f += '<g transform="translate(' + padL + ',4)">' +
    '<rect x="0" y="0" width="10" height="6" fill="#3b82f6" opacity="0.72"/>' +
    '<text x="14" y="6" class="hs-legend">股东户数(左轴·万)</text>' +
    legendInst +
    '<line x1="232" y1="3" x2="252" y2="3" stroke="' + priceColor + '" stroke-width="2"/>' +
    '<circle cx="242" cy="3" r="2.2" fill="' + priceColor + '"/>' +
    '<text x="256" y="6" class="hs-legend">股价(右轴·元)</text>' +
    '</g>';

  f += '</svg>';
  return f;
}

function renderHolderStructCard(s) {
  var sym = s.symbol;
  var nsym = hsNormSym(sym);
  var live = HOLDERS_LIVE[nsym];
  var demo = (typeof HOLDERS_DATA !== 'undefined') ? HOLDERS_DATA[nsym] : null;
  if (!live && !demo) {
    return '<div class="note">该个股暂无股东结构数据（演示数据未覆盖，且未接入实时源）。</div>';
  }
  // A 股 / 港股分流：live.market 优先（来自后端），否则按 symbol 末缀判定
  var isHK = (live && live.market === 'hk') || (typeof isHKStock === 'function' && isHKStock(s));
  var holders = (live && live.holders && live.holders.length) ? live.holders
    : (demo ? demo.holders : []);
  var inst = (live && live.instRatio && live.instRatio.length) ? live.instRatio
    : (demo ? demo.instRatio : []);
  var nb = (live && live.northbound) ? live.northbound : (demo ? demo.northbound : null);
  // 北向(陆股通)持仓：优先实时/演示；缺失时回退到 fetch_westock.py 生成的
  // NORTHBOUND_DATA（腾讯自选股 WeStock，最新披露期 ~2026-06-30，远新于旧 akshare 卡 2024 的数据）。
  if ((!nb || nb.pct == null) && typeof NORTHBOUND_DATA !== 'undefined') {
    var _ns = NORTHBOUND_DATA[sym] || NORTHBOUND_DATA[nsym];
    if (_ns && _ns.pct != null) nb = _ns;
  }
  var isReal = !!(live && live.real);
  var srcText = isReal ? ('真实数据来源：' + (live.source || 'akshare')) : (demo ? demo.source : '');
  // 标题与口径文案：北向（陆股通） vs 港股通（南向）
  var nbTitle = isHK ? '港股通（南向）持仓' : '北向（陆股通）持仓';
  var nbPctLbl = isHK ? '占港股流通股' : '占 A 股流通股';
  var nbEmptyText = isHK ? '该个股非港股通标的 / 港股通数据待接入' : '该个股非沪深港通标的 / 北向数据待接入';
  var nbInText = isHK ? '港股通南向' : '北向';

  // 股价：从 price_history 聚到季度均价，按「年-季」键与 holders 披露日对齐。
  // 关键修复：holders[i].date 是日历披露日（如 2025-06-30），必须先推导成季键
  //（2025Q2）才能命中 price_history 的季线桶；旧代码直接用日历日去匹配季键 → 永远 null。
  var prices = holders.map(function (h) { return { date: h.date, qk: hsYQ(h.date), price: null }; });
  var ph = s.price_history;
  if (ph && ph.closes && ph.dates && ph.closes.length) {
    var bucket = {};  // '2021Q1' -> { sum, n }
    for (var pi = 0; pi < ph.dates.length && pi < ph.closes.length; pi++) {
      var dStr = String(ph.dates[pi]);
      var ym = dStr.slice(0, 7);                          // '2021-03'
      var yr = parseInt(ym.slice(0, 4), 10);
      var mo = parseInt(ym.slice(5, 7), 10);
      if (isNaN(yr) || isNaN(mo)) continue;
      var qn = Math.floor((mo - 1) / 3) + 1;
      var key = yr + 'Q' + qn;
      if (!bucket[key]) bucket[key] = { sum: 0, n: 0 };
      bucket[key].sum += ph.closes[pi];
      bucket[key].n += 1;
    }
    prices = prices.map(function (p) {
      var b = p.qk ? bucket[p.qk] : null;
      return b && b.n ? { date: p.date, qk: p.qk, price: b.sum / b.n } : p;
    });
  }

  var lastH = holders.length ? holders[holders.length - 1] : null;
  var lastI = inst.length ? inst[inst.length - 1] : null;
  var lastP = prices.length ? prices[prices.length - 1] : null;
  var firstP = prices.length ? prices.find(function (p) { return p.price != null; }) : null;
  var priceUp = (firstP && lastP) ? (lastP.price >= firstP.price) : true;

  var combo = hsComboChart({
    holders: holders, inst: inst, prices: prices
  });

  // 北向 stale 判定：免费源个股陆股通持股自 2024 年起停更，asof 远早于当前日期时显式标注口径
  var nbStale = false;
  if (nb && nb.asof) {
    var _m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(nb.asof));
    if (_m) {
      var _ad = new Date(+_m[1], +_m[2] - 1, +_m[3]);
      var _now = new Date();
      if ((_now - _ad) / 86400000 > 365) nbStale = true;
    }
  }

  var nbHtml = nb
    ? '<div class="hs-nb">' +
      '<div class="hs-nb-h">' + nbTitle + (nb.asof ? ' · ' + nb.asof : '') + '</div>' +
      (nbStale
        ? '<div class="hs-nb-stale">数据源最新仅至 ' + nb.asof + '：陆股通个股持股披露自 2024 年规则调整，免费接口停更，非实时数据</div>'
        : '') +
      '<div class="hs-nb-row"><span>持股数</span><b>' + (nb.shares != null ? hsFmtShares(nb.shares) : '—') + '</b></div>' +
      '<div class="hs-nb-row"><span>' + nbPctLbl + '</span><b>' + (nb.pct != null ? nb.pct.toFixed(1) + '%' : '—') + '</b></div>' +
      '</div>'
    : '<div class="hs-nb hs-nb-empty">' + nbEmptyText + '</div>';

  return '<div class="hs-combo-wrap">' +
    '<div class="hs-combo-h">股东结构 / 机构持仓 / 股价（近 ' + Math.max(1, Math.round(holders.length / 4)) + ' 年 · 共 ' + holders.length + ' 期）</div>' + combo +
    '<div class="hs-stat-row">' +
      '<div class="hs-stat">最新股东户数 <b>' + (lastH ? hsFmtInt(lastH.count) : '—') + '</b>' +
      (lastH && lastH.qoq != null ? ' <span class="hs-qoq ' + (lastH.qoq <= 0 ? 'up' : 'down') + '">' + (lastH.qoq <= 0 ? '▼' : '▲') + ' ' + Math.abs(lastH.qoq).toFixed(1) + '%环比</span>' : '') +
      '</div>' +
      '<div class="hs-stat">机构持仓 <b>' + (lastI ? hsFmtPct(lastI.ratio) : '—') + '</b></div>' +
      '<div class="hs-stat">最新季均价 <b class="' + (priceUp ? 'up' : 'down') + '">' + (lastP && lastP.price != null ? hsFmtPrice(lastP.price) : '—') + '</b>' +
      (firstP && lastP && lastP.price != null && firstP.price != null ? '（5年' + (priceUp ? '涨' : '跌') + ' ' + (((lastP.price - firstP.price) / firstP.price) * 100).toFixed(1) + '%）' : '') +
      '</div>' +
    '</div>' +
    '</div>' + nbHtml +
    '<div class="note">' + srcText + '。' +
    (isHK
      ? '港股「股东户数」交易所不规则披露（暂未接入，演示态为空）；「港股通南向」为内地资金经港股通持有该港股的股数与占港股流通股比例（接入 akshare stock_hsgt_individual_em）。'
      : '股东户数来自交易所定期报告披露（真实接入经 akshare）；' + nbInText + '持股来源：' + (nb && nb.source ? nb.source : '真实 akshare 数据') + '（披露期见上方标注）；机构持仓比例为示意/待接入；股价为本股近 5 年季均价（取自 price_history）。') +
    '数据均' +
    (isReal ? '以真实来源为准。' : '标注「演示」且<b>非真实披露</b>，仅供原型离线展示。') + '</div>';
}

// 异步回填实时真实数据；成功则回调（由面板触发重渲染 holderStructBox）。
function fetchHoldersLive(symbol, market, cb) {
  try {
    var qs = 'symbol=' + encodeURIComponent(symbol) + '&market=' + encodeURIComponent(market || '');
    var xhr = new XMLHttpRequest();
    xhr.open('GET', '/api/fetch_holders?' + qs, true);
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      if (xhr.status !== 200) { if (cb) cb(null); return; }
      try {
        var d = JSON.parse(xhr.responseText);
        if (d && d.ok && d.real && d.holders) {
          HOLDERS_LIVE[hsNormSym(symbol)] = {
            real: true, source: d.source, asof: d.asof,
            market: d.market || market || 'a',     // 后端标注 a / hk，影响标题（北向/港股通）
            holders: d.holders, instRatio: d.instRatio || null, northbound: d.northbound || null
          };
          if (cb) cb(HOLDERS_LIVE[hsNormSym(symbol)]);
        } else { if (cb) cb(null); }
      } catch (e) { if (cb) cb(null); }
    };
    xhr.send();
  } catch (e) { if (cb) cb(null); }
}
