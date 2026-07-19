// ============= 买卖测算 · SOTP 情景估值 =============
// 基于分部估值（SOTP）：用户按 半年/1年/2年/3年/5年 为各业务板块填写预估价值（亿元），
// 系统汇总得到各情景的 SOTP 总估值、SOTP 每股价值，并与当前价对比，辅助买卖决策。
// 加法原则：仅新增文件，不改动既有 SOTP 快照逻辑（js/sotp.js）。

const BS_HORIZONS = [
  { key: '0.5', label: '半年' },
  { key: '1',   label: '1年' },
  { key: '2',   label: '2年' },
  { key: '3',   label: '3年' },
  { key: '5',   label: '5年' },
];

let bsCurrentSymbol = null;

function bsStorageKey(symbol) { return 'stockinsight_buysell_' + symbol; }

// 无分部数据时返回空数组；有 BUSINESS_SEGMENTS 时按最新年报真实分部数据填基准：
// 收入(亿)=income/1e8、利润率%=profit_margin×100、板块PE 默认 15（盈利为正时），
// 基准估值=收入×利润率%×板块PE，作为 5 个情景时间列的默认预估价值（可编辑、可覆盖）。
function bsSegVal(rev, marginPct, pe) {
  return (parseFloat(rev) || 0) * ((parseFloat(marginPct) || 0) / 100) * (parseFloat(pe) || 0);
}

function bsDefaultSegments(symbol) {
  const out = [];
  if (typeof BUSINESS_SEGMENTS !== 'undefined' && BUSINESS_SEGMENTS[symbol]) {
    const segs = BUSINESS_SEGMENTS[symbol].by_product || [];
    segs.forEach(function (seg) {
      const revenue = +(seg.income / 1e8).toFixed(2);
      const marginPct = +((seg.profit_margin || 0) * 100).toFixed(2);
      const pe = seg.profit > 0 ? 15 : 0;
      const base = +bsSegVal(revenue, marginPct, pe).toFixed(2);
      const values = {}, auto = {};
      BS_HORIZONS.forEach(function (h) { values[h.key] = base; auto[h.key] = true; });
      out.push({ name: seg.name, revenue: revenue, marginPct: marginPct, pe: pe, values: values, auto: auto, is_auto: true });
    });
  }
  return out;
}

function bsLoadModel(symbol) {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(bsStorageKey(symbol)) || 'null'); } catch (e) { saved = null; }
  if (saved && saved.segments && saved.segments.length) {
    // 兼容旧格式（仅 values，无 revenue/marginPct/pe/auto）：补齐字段，旧时间列视为手动覆盖
    saved.segments.forEach(function (seg) {
      if (seg.revenue === undefined) {
        seg.revenue = 0; seg.marginPct = 0; seg.pe = 0;
        seg.auto = {};
        BS_HORIZONS.forEach(function (h) { seg.auto[h.key] = false; });
      } else if (!seg.auto) {
        seg.auto = {};
        BS_HORIZONS.forEach(function (h) { seg.auto[h.key] = true; });
      }
    });
    return saved;
  }
  return { segments: bsDefaultSegments(symbol), updatedAt: null };
}

function bsSaveModel(symbol, model) {
  try {
    model.updatedAt = Date.now();
    localStorage.setItem(bsStorageKey(symbol), JSON.stringify(model));
  } catch (e) { /* 存储不可用时静默跳过 */ }
}

// 纯函数：根据各板块预估价值(亿) 汇总各情景的 SOTP 总估值与每股价值
function bsCalc(model, sharesYi, currentPrice) {
  const totals = {};
  BS_HORIZONS.forEach(function (h) { totals[h.key] = 0; });
  (model.segments || []).forEach(function (seg) {
    BS_HORIZONS.forEach(function (h) {
      const v = parseFloat(seg.values[h.key]);
      if (!isNaN(v) && v > 0) totals[h.key] += v;
    });
  });
  const result = {};
  BS_HORIZONS.forEach(function (h) {
    const total = totals[h.key];
    const perShare = sharesYi > 0 ? total / sharesYi : 0;
    const devPct = (currentPrice > 0 && perShare > 0) ? (perShare - currentPrice) / currentPrice * 100 : 0;
    const verdict = (currentPrice > 0 && perShare > 0)
      ? getIVJudge(devPct)
      : { text: '—', cls: 'judge-invalid' };
    result[h.key] = { total: total, perShare: perShare, devPct: devPct, verdict: verdict };
  });
  return result;
}

// ---- 纯渲染函数（便于测试，不依赖 DOM） ----
function bsSegmentsTableHTML(symbol, model) {
  if (!model.segments.length) {
    return '<div class="note">该股票暂无业务分部数据，请在下方手动添加板块，并填写各情景预估价值（亿元）。</div>';
  }
  const head = '<th>业务板块</th>' +
    '<th class="num">收入(亿)</th>' +
    '<th class="num">利润率%</th>' +
    '<th class="num">板块PE</th>' +
    '<th class="num">基准估值(亿)</th>' +
    BS_HORIZONS.map(function (h) { return '<th class="num">' + h.label + '</th>'; }).join('') +
    '<th></th>';
  const body = model.segments.map(function (seg, idx) {
    const base = +bsSegVal(seg.revenue, seg.marginPct, seg.pe).toFixed(2);
    const driverCells = [
      ['revenue', seg.revenue],
      ['marginPct', seg.marginPct],
      ['pe', seg.pe]
    ].map(function (f) {
      return '<td class="num"><input type="number" class="bs-in bs-drv" min="0" step="0.01" value="' +
        (f[1] != null ? f[1] : '') + '" data-seg="' + idx + '" data-field="' + f[0] + '" oninput="bsDriverInput(this)"></td>';
    }).join('');
    const inputs = BS_HORIZONS.map(function (h) {
      const v = seg.values[h.key];
      return '<td class="num"><input type="number" class="bs-in" min="0" step="0.01" value="' +
        (v != null ? v : '') + '" data-seg="' + idx + '" data-h="' + h.key + '" oninput="bsInput(this)"></td>';
    }).join('');
    const del = seg.is_auto ? '' :
      '<td><button class="btn-del-seg" onclick="bsDeleteSegment(\'' + symbol + '\',\'' + idx + '\')" title="删除">x</button></td>';
    const tag = seg.is_auto ? '' : ' <span style="font-size:10px;color:#4e9af1">[手动]</span>';
    return '<tr><td>' + seg.name + tag + '</td>' + driverCells +
      '<td class="num" data-basecell="' + idx + '">' + (base > 0 ? base.toFixed(2) : '0.00') + '亿</td>' +
      inputs + del + '</tr>';
  }).join('');
  return '<div class="sotp-table-scroll"><table class="sotp-table"><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table></div>';
}

function bsSummaryHTML(s, calc) {
  const rows = BS_HORIZONS.map(function (h) {
    const r = calc[h.key];
    const devCls = r.devPct > 0 ? 'up' : r.devPct < 0 ? 'down' : 'flat';
    const devSign = r.devPct >= 0 ? '+' : '';
    return '<tr>' +
      '<td style="font-weight:600">' + h.label + '</td>' +
      '<td class="num">' + r.total.toFixed(2) + '亿</td>' +
      '<td class="num">' + (r.perShare > 0 ? s.currency + r.perShare.toFixed(2) : '—') + '</td>' +
      '<td class="num ' + devCls + '">' + (r.perShare > 0 ? devSign + r.devPct.toFixed(2) + '%' : '—') + '</td>' +
      '<td><span class="iv-verdict ' + r.verdict.cls + '">' + r.verdict.text + '</span></td>' +
    '</tr>';
  }).join('');
  return '<div class="section-title">SOTP 情景测算结果</div>' +
    '<table class="sotp-table"><thead><tr>' +
      '<th>情景</th><th class="num">SOTP总估值</th><th class="num">SOTP每股价值</th><th class="num">偏离现价</th><th>判断</th>' +
    '</tr></thead><tbody>' + rows + '</tbody></table>' +
    '<div class="sotp-summary">' +
      '<div class="sotp-summary-row"><span class="label">总股本</span><span class="val">' + (s.total_shares_yi > 0 ? s.total_shares_yi.toFixed(2) + '亿股' : '—') + '</span></div>' +
      '<div class="sotp-summary-row"><span class="label">当前价格</span><span class="val">' + s.currency + (s.current_price || 0).toFixed(2) + '</span></div>' +
    '</div>';
}

function bsBarsHTML(s, calc) {
  const cur = s.current_price || 0;
  const buy = s.buy_price || 0;
  const sell = s.sell_price || 0;
  let scaleMax = cur;
  BS_HORIZONS.forEach(function (h) {
    if (calc[h.key].perShare > scaleMax) scaleMax = calc[h.key].perShare;
  });
  if (sell > scaleMax) scaleMax = sell;
  if (scaleMax <= 0) scaleMax = 1;
  const rows = BS_HORIZONS.map(function (h) {
    const r = calc[h.key];
    const w = scaleMax > 0 ? Math.max(0, Math.min(100, r.perShare / scaleMax * 100)) : 0;
    const cls = r.devPct > 0 ? 'up' : r.devPct < 0 ? 'down' : 'flat';
    const valTxt = r.perShare > 0
      ? (s.currency + r.perShare.toFixed(2) + ' (' + (r.devPct >= 0 ? '+' : '') + r.devPct.toFixed(1) + '%)')
      : '—';
    return '<div class="bs-bar-row">' +
      '<div class="bs-bar-head"><span class="bs-bar-label">' + h.label + '</span>' +
        '<span class="bs-bar-val ' + cls + '">' + valTxt + '</span></div>' +
      '<div class="bs-bar-track">' +
        '<div class="bs-bar-fill ' + cls + '" style="width:' + w.toFixed(1) + '%"></div>' +
      '</div></div>';
  }).join('');
  const curPos = scaleMax > 0 ? Math.min(100, cur / scaleMax * 100) : 0;
  const legend = '当前价 ' + s.currency + cur.toFixed(2) +
    (buy > 0 ? ' · 买入参考 ' + s.currency + buy.toFixed(2) : '') +
    (sell > 0 ? ' · 卖出参考 ' + s.currency + sell.toFixed(2) : '');
  return '<div class="section-title">情景对比（SOTP每股价值 vs 当前价）</div>' +
    '<div class="bs-compare-legend">' + legend + '</div>' +
    '<div class="bs-bars">' +
      '<div class="bs-price-mark" style="left:' + curPos.toFixed(1) + '%"><span>现价</span></div>' +
      rows +
    '</div>' +
    '<div class="note">柱长 = 该情景 SOTP每股价值，虚线 = 当前价。柱高于虚线 = 低估（潜在上行空间），低于 = 高估。' +
      '可在上方按半年/1年/2年/3年/5年填写各板块预估价值，结果实时更新。正向偏离(红)=低估，负向(绿)=高估。</div>';
}

// ---- 片段：在个股详情「买卖测算」Tab 或独立页内渲染两大 SOTP 板块 ----
function bsRenderFragment(s) {
  bsCurrentSymbol = s.symbol;
  const model = bsLoadModel(s.symbol);
  const calc = bsCalc(model, s.total_shares_yi, s.current_price);
  return (
    '<div class="sotp-block">' +
      '<div class="section-title">未来部分估值（SOTP）测算</div>' +
      '<div class="sotp-sub">情景版：按 半年 / 1年 / 2年 / 3年 / 5年 为各业务板块填写预估价值（亿元），汇总得到 SOTP 总估值与每股价值。默认按最新年报分部数据填基准估值（收入×利润率%×板块PE，板块PE默认15），可手调收入/利润率/板块PE，未被手动改的时间列自动跟随基准刷新。</div>' +
      '<div id="bsTableWrap">' + bsSegmentsTableHTML(s.symbol, model) + '</div>' +
      '<div style="margin-top:14px;padding:12px 16px;background:#f8f9fa;border-radius:8px">' +
        '<div style="font-size:13px;font-weight:600;margin-bottom:8px">+ 手动添加业务板块</div>' +
        '<div style="display:flex;gap:8px;align-items:flex-end">' +
          '<div style="flex:1;min-width:160px"><label style="font-size:11px;color:#888">板块名称</label>' +
            '<input id="bsAddName" placeholder="如：云计算" style="width:100%;padding:6px 8px;border:1px solid #ddd;border-radius:4px;font-size:13px"></div>' +
          '<div><button class="refresh-btn" style="margin:0;padding:6px 14px;font-size:12px;background:#27ae60" ' +
            'onclick="bsAddSegment(\'' + s.symbol + '\')">添加</button></div>' +
        '</div>' +
      '</div>' +
      '<div id="bsSummary">' + bsSummaryHTML(s, calc) + '</div>' +
      '<div id="bsBars">' + bsBarsHTML(s, calc) + '</div>' +
      // 原「未来分部估值（SOTP）」独立块已并入本块：保留测算结果 + 收入占比，删除冗余的重复编辑区
      '<div id="fsSummary">' + fsSummaryHTML(s, fsCalc(fsLoadModel(s.symbol).segments, s.total_shares_yi, s.current_price)) + '</div>' +
      '<div id="fsPieWrap">' + fsPieHTML(fsLoadModel(s.symbol).segments) + '</div>' +
    '</div>'
  );
}

// 独立页（保留，供 QA / 需要时调用）；主入口已并入个股详情「买卖测算」Tab。
function showBuySellCalc(symbol) {
  const hasStocks = (typeof allStocks !== 'undefined') && allStocks && allStocks.length;
  bsCurrentSymbol = symbol || (hasStocks ? allStocks[0].symbol : null);
  const el = document.getElementById('mainContent');
  if (!el || !bsCurrentSymbol) return;
  const s = allStocks.find(function (x) { return x.symbol === bsCurrentSymbol; });
  if (!s) return;
  const opts = allStocks.map(function (x) {
    return '<option value="' + x.symbol + '"' + (x.symbol === bsCurrentSymbol ? ' selected' : '') + '>' +
      x.name + ' (' + x.symbol + ')</option>';
  }).join('');
  el.innerHTML =
    '<button class="back-btn" onclick="homeView=\'list\';renderStockList();">← 返回列表</button>' +
    '<div class="section-title">买卖测算</div>' +
    '<div class="bs-toolbar">' +
      '<label style="font-size:13px;color:#666">选择个股：</label>' +
      '<select class="bs-sel" onchange="showBuySellCalc(this.value)">' + opts + '</select>' +
    '</div>' +
    bsRenderFragment(s);
}

// ============= 未来分部估值（SOTP） =============
// 与「分部估值（SOTP）」类似，但 收入(亿)/收入占比/利润率/板块PE 均可手动调整，默认=当前值。
// 板块估值 = 收入(亿) × 利润率% × 板块PE；SOTP 总估值 = Σ 板块估值；再 ÷ 总股本得每股价值。
// 加法原则：独立命名空间存储，与快照 SOTP（js/sotp.js）及情景 SOTP 互不干扰。

function fsStorageKey(symbol) { return 'stockinsight_futuresotp_' + symbol; }

function fsDefaultSegments(symbol) {
  const out = [];
  if (typeof BUSINESS_SEGMENTS !== 'undefined' && BUSINESS_SEGMENTS[symbol]) {
    const segs = BUSINESS_SEGMENTS[symbol].by_product || [];
    segs.forEach(function (seg) {
      const revenue = +(seg.income / 1e8).toFixed(2);
      const ratioPct = +((seg.ratio || 0) * 100).toFixed(2);
      const marginPct = +((seg.profit_margin || 0) * 100).toFixed(2);
      const defPE = seg.profit > 0 ? 15 : 0;
      out.push({ name: seg.name, revenue: revenue, ratioPct: ratioPct, marginPct: marginPct, pe: defPE, is_auto: true });
    });
  }
  return out;
}

function fsLoadModel(symbol) {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(fsStorageKey(symbol)) || 'null'); } catch (e) { saved = null; }
  if (saved && saved.segments && saved.segments.length) return saved;
  return { segments: fsDefaultSegments(symbol), updatedAt: null };
}

function fsSaveModel(symbol, model) {
  try { model.updatedAt = Date.now(); localStorage.setItem(fsStorageKey(symbol), JSON.stringify(model)); } catch (e) {}
}

// 纯函数：根据各板块 收入/占比/利润率/PE 计算 板块估值 与 SOTP 总/每股
function fsCalc(segments, sharesYi, currentPrice) {
  let total = 0;
  const rows = (segments || []).map(function (seg) {
    const rev = +(parseFloat(seg.revenue) || 0);
    const margin = +(parseFloat(seg.marginPct) || 0) / 100;
    const pe = +(parseFloat(seg.pe) || 0);
    const profit = rev * margin;   // 亿
    const val = profit * pe;       // 亿
    if (val > 0) total += val;
    return { name: seg.name, revenue: rev, margin: margin, pe: pe, profit: profit, value: val };
  });
  const perShare = sharesYi > 0 ? total / sharesYi : 0;
  const devPct = (currentPrice > 0 && perShare > 0) ? (perShare - currentPrice) / currentPrice * 100 : 0;
  const verdict = (currentPrice > 0 && perShare > 0) ? getIVJudge(devPct) : { text: '—', cls: 'judge-invalid' };
  return { rows: rows, total: total, perShare: perShare, devPct: devPct, verdict: verdict };
}

function fsSegValue(seg) {
  return (parseFloat(seg.revenue) || 0) * ((parseFloat(seg.marginPct) || 0) / 100) * (parseFloat(seg.pe) || 0);
}

function fsSegmentsTableHTML(symbol, model) {
  if (!model.segments.length) {
    return '<div class="note">该股票暂无业务分部数据，请在下方手动添加板块。</div>';
  }
  const head = '<th>业务板块</th>' +
    '<th class="num">收入(亿)</th>' +
    '<th class="num">收入占比%</th>' +
    '<th class="num">利润率%</th>' +
    '<th class="num">板块PE</th>' +
    '<th class="num">板块估值(亿)</th>' +
    '<th></th>';
  const body = model.segments.map(function (seg, idx) {
    const val = fsSegValue(seg);
    const cells = [
      ['revenue', seg.revenue],
      ['ratioPct', seg.ratioPct],
      ['marginPct', seg.marginPct],
      ['pe', seg.pe]
    ].map(function (f) {
      return '<td class="num"><input type="number" class="fs-in" min="0" step="0.01" value="' +
        (f[1] != null ? f[1] : '') + '" data-seg="' + idx + '" data-field="' + f[0] + '" oninput="fsInput(this)"></td>';
    }).join('');
    const del = seg.is_auto ? '' :
      '<td><button class="btn-del-seg" onclick="fsDeleteSegment(\'' + symbol + '\',\'' + idx + '\')" title="删除">x</button></td>';
    const tag = seg.is_auto ? '' : ' <span style="font-size:10px;color:#4e9af1">[手动]</span>';
    return '<tr><td>' + seg.name + tag + '</td>' + cells +
      '<td class="num" data-valcell="' + idx + '">' + (val > 0 ? val.toFixed(2) : '0.00') + '亿</td>' + del + '</tr>';
  }).join('');
  return '<table class="sotp-table"><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table>';
}

function fsSummaryHTML(s, calc) {
  const devCls = calc.devPct > 0 ? 'up' : calc.devPct < 0 ? 'down' : 'flat';
  const devSign = calc.devPct >= 0 ? '+' : '';
  return '<div class="section-title">未来分部估值（SOTP）测算结果</div>' +
    '<table class="sotp-table"><thead><tr>' +
      '<th>SOTP总估值</th><th class="num">SOTP每股价值</th><th class="num">偏离现价</th><th>判断</th>' +
    '</tr></thead><tbody><tr>' +
      '<td>' + calc.total.toFixed(2) + '亿</td>' +
      '<td class="num">' + (calc.perShare > 0 ? s.currency + calc.perShare.toFixed(2) : '—') + '</td>' +
      '<td class="num ' + devCls + '">' + (calc.perShare > 0 ? devSign + calc.devPct.toFixed(2) + '%' : '—') + '</td>' +
      '<td><span class="iv-verdict ' + calc.verdict.cls + '">' + calc.verdict.text + '</span></td>' +
    '</tr></tbody></table>' +
    '<div class="sotp-summary">' +
      '<div class="sotp-summary-row"><span class="label">总股本</span><span class="val">' + (s.total_shares_yi > 0 ? s.total_shares_yi.toFixed(2) + '亿股' : '—') + '</span></div>' +
      '<div class="sotp-summary-row"><span class="label">当前价格</span><span class="val">' + s.currency + (s.current_price || 0).toFixed(2) + '</span></div>' +
    '</div>';
}

function fsPieHTML(segments) {
  const segs = (segments || []).filter(function (seg) { return (parseFloat(seg.revenue) || 0) > 0; });
  if (!segs.length) return '';
  const total = segs.reduce(function (a, x) { return a + (parseFloat(x.revenue) || 0); }, 0);
  const rows = segs.map(function (seg) {
    const rev = parseFloat(seg.revenue) || 0;
    const pct = total > 0 ? rev / total * 100 : 0;
    return '<div class="bs-bar-row"><div class="bs-bar-head"><span class="bs-bar-label">' + seg.name + '</span>' +
      '<span class="bs-bar-val flat">' + pct.toFixed(1) + '%</span></div>' +
      '<div class="bs-bar-track"><div class="bs-bar-fill flat" style="width:' + Math.min(100, pct).toFixed(1) + '%"></div></div></div>';
  }).join('');
  return '<div class="section-title">收入占比（按你填写的未来收入）</div><div class="bs-bars">' + rows + '</div>';
}

function fsRenderSection(symbol) {
  const s = (typeof allStocks !== 'undefined') ? allStocks.find(function (x) { return x.symbol === symbol; }) : null;
  const model = fsLoadModel(symbol);
  const calc = fsCalc(model.segments, s ? s.total_shares_yi : 0, s ? s.current_price : 0);
  return '<div class="fs-section">' +
    '<div class="section-title">未来分部估值（SOTP）</div>' +
    '<div class="note">与「分部估值（SOTP）」类似，但 收入(亿) / 收入占比 / 利润率 / 板块PE 均可手动调整，默认=当前值。板块估值 = 收入 × 利润率 × 板块PE。</div>' +
    '<div id="fsTableWrap">' + fsSegmentsTableHTML(symbol, model) + '</div>' +
    '<div style="margin-top:14px;padding:12px 16px;background:#f8f9fa;border-radius:8px">' +
      '<div style="font-size:13px;font-weight:600;margin-bottom:8px">+ 手动添加业务板块</div>' +
      '<div style="display:flex;gap:8px;align-items:flex-end">' +
        '<div style="flex:1;min-width:160px"><label style="font-size:11px;color:#888">板块名称</label>' +
          '<input id="fsAddName" placeholder="如：云计算" style="width:100%;padding:6px 8px;border:1px solid #ddd;border-radius:4px;font-size:13px"></div>' +
        '<div><button class="refresh-btn" style="margin:0;padding:6px 14px;font-size:12px;background:#27ae60" onclick="fsAddSegment(\'' + symbol + '\')">添加</button></div>' +
      '</div>' +
    '</div>' +
    '<div id="fsSummary">' + fsSummaryHTML(s, calc) + '</div>' +
    '<div id="fsPieWrap">' + fsPieHTML(model.segments) + '</div>' +
    '</div>';
}

// ---- 交互 ----
function fsInput(input) {
  const symbol = bsCurrentSymbol;
  const segIdx = +input.dataset.seg;
  const field = input.dataset.field;
  const model = fsLoadModel(symbol);
  const v = parseFloat(input.value);
  if (model.segments[segIdx]) {
    model.segments[segIdx][field] = isNaN(v) ? 0 : v;
    fsSaveModel(symbol, model);
  }
  fsRecompute();
}

function fsRecompute() {
  const symbol = bsCurrentSymbol;
  const s = (typeof allStocks !== 'undefined') ? allStocks.find(function (x) { return x.symbol === symbol; }) : null;
  const model = fsLoadModel(symbol);
  const calc = fsCalc(model.segments, s ? s.total_shares_yi : 0, s ? s.current_price : 0);
  const sumEl = document.getElementById('fsSummary');
  const tableEl = document.getElementById('fsTableWrap');
  const pieEl = document.getElementById('fsPieWrap');
  if (sumEl) sumEl.innerHTML = fsSummaryHTML(s, calc);
  if (tableEl) {
    model.segments.forEach(function (seg, idx) {
      const cell = tableEl.querySelector ? tableEl.querySelector('[data-valcell="' + idx + '"]') : null;
      if (cell) cell.textContent = (fsSegValue(seg) > 0 ? fsSegValue(seg).toFixed(2) : '0.00') + '亿';
    });
  }
  if (pieEl) pieEl.innerHTML = fsPieHTML(model.segments);
}

function fsAddSegment(symbol) {
  const nameEl = document.getElementById('fsAddName');
  const name = nameEl ? nameEl.value.trim() : '';
  if (!name) { if (typeof alert === 'function') alert('请输入板块名称'); return; }
  const model = fsLoadModel(symbol);
  model.segments.push({ name: name, revenue: 0, ratioPct: 0, marginPct: 0, pe: 0, is_auto: false });
  fsSaveModel(symbol, model);
  showBuySellCalc(symbol);
}

function fsDeleteSegment(symbol, idx) {
  const model = fsLoadModel(symbol);
  model.segments.splice(+idx, 1);
  fsSaveModel(symbol, model);
  showBuySellCalc(symbol);
}

function bsInput(input) {
  const symbol = bsCurrentSymbol;
  const segIdx = +input.dataset.seg;
  const hkey = input.dataset.h;
  const model = bsLoadModel(symbol);
  const v = parseFloat(input.value);
  if (model.segments[segIdx]) {
    model.segments[segIdx].values[hkey] = isNaN(v) ? 0 : v;
    model.segments[segIdx].auto[hkey] = false; // 手动覆盖，不再跟随基准
    bsSaveModel(symbol, model);
  }
  bsRecompute();
}

// 改驱动（收入/利润率/板块PE）：刷新基准估值，并同步更新未被手动覆盖的时间列
function bsDriverInput(input) {
  const symbol = bsCurrentSymbol;
  const segIdx = +input.dataset.seg;
  const field = input.dataset.field;
  const model = bsLoadModel(symbol);
  const seg = model.segments[segIdx];
  if (!seg) return;
  const v = parseFloat(input.value);
  seg[field] = isNaN(v) ? 0 : v;
  const newBase = +bsSegVal(seg.revenue, seg.marginPct, seg.pe).toFixed(2);
  BS_HORIZONS.forEach(function (h) {
    if (seg.auto[h.key]) seg.values[h.key] = newBase; // 仅更新未手动改的时间列
  });
  bsSaveModel(symbol, model);
  bsRecompute();
}

function bsRecompute() {
  const symbol = bsCurrentSymbol;
  const s = (typeof allStocks !== 'undefined') ? allStocks.find(function (x) { return x.symbol === symbol; }) : null;
  const model = bsLoadModel(symbol);
  const calc = bsCalc(model, s ? s.total_shares_yi : 0, s ? s.current_price : 0);
  const sumEl = document.getElementById('bsSummary');
  const barsEl = document.getElementById('bsBars');
  const tableEl = document.getElementById('bsTableWrap');
  if (sumEl) sumEl.innerHTML = bsSummaryHTML(s, calc);
  if (barsEl) barsEl.innerHTML = bsBarsHTML(s, calc);
  if (tableEl && tableEl.querySelector) {
    model.segments.forEach(function (seg, idx) {
      const base = +bsSegVal(seg.revenue, seg.marginPct, seg.pe).toFixed(2);
      const baseCell = tableEl.querySelector('[data-basecell="' + idx + '"]');
      if (baseCell) baseCell.textContent = (base > 0 ? base.toFixed(2) : '0.00') + '亿';
      BS_HORIZONS.forEach(function (h) {
        if (seg.auto[h.key]) {
          const inp = tableEl.querySelector('input[data-seg="' + idx + '"][data-h="' + h.key + '"]');
          if (inp && document.activeElement !== inp) inp.value = seg.values[h.key];
        }
      });
    });
  }
}

function bsAddSegment(symbol) {
  const nameEl = document.getElementById('bsAddName');
  const name = nameEl ? nameEl.value.trim() : '';
  if (!name) { if (typeof alert === 'function') alert('请输入板块名称'); return; }
  const model = bsLoadModel(symbol);
  const values = {}, auto = {};
  BS_HORIZONS.forEach(function (h) { values[h.key] = 0; auto[h.key] = true; });
  model.segments.push({ name: name, revenue: 0, marginPct: 0, pe: 0, values: values, auto: auto, is_auto: false });
  bsSaveModel(symbol, model);
  showBuySellCalc(symbol);
}

function bsDeleteSegment(symbol, idx) {
  const model = bsLoadModel(symbol);
  model.segments.splice(+idx, 1);
  bsSaveModel(symbol, model);
  showBuySellCalc(symbol);
}
