// ============= 买卖测算 · SOTP 情景估值 =============
// 基于分部估值（SOTP）：用户按 半年/1年/2年/3年/5年 为各业务板块填写预估**营收**（亿元），
// 系统按当前利润率%×板块PE 自动算出各情景的 SOTP 总估值、SOTP 每股价值，并与当前价对比。
// 加法原则：仅新增文件，不改动既有 SOTP 快照逻辑（js/sotp.js）。

const BS_HORIZONS = [
  { key: '0.5', label: '半年', hint: '半年后该板块预估营收' },
  { key: '1',   label: '1年',  hint: '1年后该板块预估营收' },
  { key: '2',   label: '2年',  hint: '2年后该板块预估营收' },
  { key: '3',   label: '3年',  hint: '3年后该板块预估营收' },
  { key: '5',   label: '5年',  hint: '5年后该板块预估营收' },
];

// 存储 schema 版本。v2 = 时间列填「营收」（v1 填「价值」，已升级清空）
const BS_SCHEMA_VERSION = 2;

let bsCurrentSymbol = null;

function bsStorageKey(symbol) { return 'stockinsight_buysell_' + symbol; }

// 公式：估值(亿) = 营收(亿) × 利润率% × 板块PE
// 用于"当前基准估值"列（当前收入×当前利润率%×当前PE）以及 bsCalc 时间列的实时换算。
function bsSegVal(rev, marginPct, pe) {
  return (parseFloat(rev) || 0) * ((parseFloat(marginPct) || 0) / 100) * (parseFloat(pe) || 0);
}

// 无分部数据时返回空数组；有 BUSINESS_SEGMENTS 时按最新年报真实分部数据填基准：
// 收入(亿)=income/1e8、利润率%=profit_margin×100、板块PE 默认 15（盈利为正时），
// 5 个情景时间列的 default = 当前收入（"营收不变"假设），可编辑、可覆盖。
// 一旦用户手动改了某时间列营收（auto=false），改"当前收入"时该列不再跟随。
function bsDefaultSegments(symbol) {
  const out = [];
  if (typeof BUSINESS_SEGMENTS !== 'undefined' && BUSINESS_SEGMENTS[symbol]) {
    const segs = BUSINESS_SEGMENTS[symbol].by_product || [];
    segs.forEach(function (seg) {
      const revenue = +(seg.income / 1e8).toFixed(2);
      const marginPct = +((seg.profit_margin || 0) * 100).toFixed(2);
      const pe = seg.profit > 0 ? 15 : 0;
      const values = {}, auto = {};
      BS_HORIZONS.forEach(function (h) { values[h.key] = revenue; auto[h.key] = true; });
      out.push({ name: seg.name, revenue: revenue, marginPct: marginPct, pe: pe, values: values, auto: auto, notes: {}, is_auto: true });
    });
  }
  return out;
}

function bsLoadModel(symbol) {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(bsStorageKey(symbol)) || 'null'); } catch (e) { saved = null; }
  if (saved && saved.segments && saved.segments.length) {
    // v1 → v2 schema 升级：v1 的时间列填的是"价值"，v2 改为"营收"，必须清空让用户重填
    if (saved.schemaVersion !== BS_SCHEMA_VERSION) {
      saved.segments.forEach(function (seg) {
        if (seg.revenue === undefined) seg.revenue = 0;
        if (seg.marginPct === undefined) seg.marginPct = 0;
        if (seg.pe === undefined) seg.pe = 0;
        // 重置时间列：5 列都回到"当前收入"，全部 auto 跟随
        const values = {}, auto = {};
        BS_HORIZONS.forEach(function (h) { values[h.key] = seg.revenue || 0; auto[h.key] = true; });
        seg.values = values;
        seg.auto = auto;
        if (!seg.notes) seg.notes = {};
      });
      saved.schemaVersion = BS_SCHEMA_VERSION;
      try { localStorage.setItem(bsStorageKey(symbol), JSON.stringify(saved)); } catch (e) {}
    } else {
      // v2 → 兼容补字段（老 v2 数据可能缺 notes 等）
      saved.segments.forEach(function (seg) {
        if (seg.revenue === undefined) { seg.revenue = 0; seg.marginPct = 0; seg.pe = 0; }
        if (!seg.auto) { seg.auto = {}; BS_HORIZONS.forEach(function (h) { seg.auto[h.key] = true; }); }
        if (!seg.notes) seg.notes = {};
      });
    }
    return saved;
  }
  return { segments: bsDefaultSegments(symbol), updatedAt: null, schemaVersion: BS_SCHEMA_VERSION };
}

function bsSaveModel(symbol, model) {
  try {
    model.updatedAt = Date.now();
    model.schemaVersion = BS_SCHEMA_VERSION;
    localStorage.setItem(bsStorageKey(symbol), JSON.stringify(model));
  } catch (e) { /* 存储不可用时静默跳过 */ }
}

// 纯函数：根据各板块「营收」+ 当前利润率% + 板块PE 实时算出各情景的 SOTP 总估值与每股价值
// 公式：每板块估值 = 营收(亿) × 利润率/100 × 板块PE；总估值 = sum(各板块估值)
// 利润率=0 或 PE=0（亏损板块）→ 该板块估值为 0
function bsCalc(model, sharesYi, currentPrice) {
  const totals = {};
  BS_HORIZONS.forEach(function (h) { totals[h.key] = 0; });
  (model.segments || []).forEach(function (seg) {
    const margin = (parseFloat(seg.marginPct) || 0) / 100;
    const pe = parseFloat(seg.pe) || 0;
    if (margin === 0 || pe === 0) return;
    BS_HORIZONS.forEach(function (h) {
      const rev = parseFloat(seg.values[h.key]);
      if (!isNaN(rev) && rev > 0) totals[h.key] += rev * margin * pe;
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
    return '<div class="note">该股票暂无业务分部数据，请在下方手动添加板块，并填写各情景预估营收（亿元）。</div>';
  }
  const head = '<th>业务板块</th>' +
    '<th class="num">收入(亿)</th>' +
    '<th class="num">利润率%</th>' +
    '<th class="num">板块PE</th>' +
    '<th class="num">基准估值(亿)</th>' +
    BS_HORIZONS.map(function (h) {
      return '<th class="num bs-hor-head">' +
        '<div class="bs-hor-label">' + h.label + '</div>' +
        '<div class="bs-hor-hint">' + escapeHTML(h.hint) + '</div>' +
      '</th>';
    }).join('') +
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
      return '<td class="num bs-hor-cell">' +
        '<input type="number" class="bs-in" min="0" step="0.01" value="' +
          (v != null ? v : '') + '" data-seg="' + idx + '" data-h="' + h.key + '" oninput="bsInput(this)">' +
      '</td>';
    }).join('');
    // 改名：板块名改为可编辑 input；删除：所有板块（含年报 auto 板块）均可删
    const nameCell = '<td class="bs-name-cell">' +
      '<input type="text" class="bs-name" value="' + escapeHTML(seg.name) + '" data-seg="' + idx + '" oninput="bsRenameSegment(this)">' +
      (seg.is_auto ? '' : '<div class="bs-seg-tag">[手动]</div>') +
      '</td>';
    const del = '<td><button class="btn-del-seg" onclick="bsDeleteSegment(\'' + symbol + '\',\'' + idx + '\')" title="删除板块">x</button></td>';
    return '<tr>' + nameCell + driverCells +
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
    '</tr></thead><tbody>' + rows + '</tbody></table>';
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
      '可在上方按半年/1年/2年/3年/5年填写各板块预估营收（系统按当前利润率%×板块PE自动算估值），结果实时更新。正向偏离(红)=低估，负向(绿)=高估。</div>';
}

// ---- 片段：在个股详情「买卖测算」Tab 内渲染 SOTP 测算块 ----
function bsRenderFragment(s) {
  bsCurrentSymbol = s.symbol;
  const model = bsLoadModel(s.symbol);
  const calc = bsCalc(model, s.total_shares_yi, s.current_price);
  return (
    '<div class="sotp-block" id="bsBlock">' +
      '<div class="section-title">未来部分估值（SOTP）测算</div>' +
      '<div class="sotp-sub">情景版：按 <b>半年 / 1年 / 2年 / 3年 / 5年</b> 为各业务板块填写预估<b>营收</b>（亿元），系统按当前利润率%×板块PE自动算各情景估值（估值 = 营收 × 利润率% × 板块PE）。默认按最新年报分部数据填基准（5 个时间列默认 = 当前收入，隐含「营收不变」假设），可手调收入/利润率/板块PE，未被手动改的时间列自动跟随收入刷新。<b>板块名称可直接点改</b>，每行末尾 <span style="color:#e74c3c">x</span> 可删除该板块（含年报默认板块）。</div>' +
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
    '</div>'
  );
}

// ============= 关键参数（总股本/当前价格） =============
// 2026-07-29 移除「当前基准 SOTP」单行表 + 「收入占比」柱图（与上方情景测算重复）：
//   - SOTP总值/每股价值/偏离现价/判断 列等价于情景表默认「半年」列（同营收×利润率%×PE）
//   - 收入占比数据直接来自情景表「当前收入」列，只是换可视形式
// 仅保留这两个汇总参数在底部展示，便于核对情景估值时的股本与现价基准。
// bsBaselineCalc 保留作为 QA 工具函数（验证 4 股分部利润补全后基准估值 > 0）。
function bsBaselineCalc(model) {
  let total = 0;
  (model.segments || []).forEach(function (seg) {
    const base = bsSegVal(seg.revenue, seg.marginPct, seg.pe);
    if (base > 0) total += base;
  });
  return total;
}

// 增删板块后，仅重渲染买卖测算 Tab 内的 SOTP 块（保留原始买卖测算输入区，不跳转独立页）。
function bsRerender() {
  const block = document.getElementById('bsBlock');
  if (!block) return;
  const s = (typeof allStocks !== 'undefined') ? allStocks.find(function (x) { return x.symbol === bsCurrentSymbol; }) : null;
  if (!s) return;
  block.outerHTML = bsRenderFragment(s);
}

// ---- 交互 ----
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

// 改驱动（收入/利润率/板块PE）：刷基准估值列；改"当前收入"时同步未被手动覆盖的时间列（auto=true）= 新收入
// 改利润率/PE 不影响时间列里的"营收"，只让 bsCalc 用新因子重算估值
function bsDriverInput(input) {
  const symbol = bsCurrentSymbol;
  const segIdx = +input.dataset.seg;
  const field = input.dataset.field;
  const model = bsLoadModel(symbol);
  const seg = model.segments[segIdx];
  if (!seg) return;
  const v = parseFloat(input.value);
  seg[field] = isNaN(v) ? 0 : v;
  if (field === 'revenue') {
    BS_HORIZONS.forEach(function (h) {
      if (seg.auto[h.key]) seg.values[h.key] = seg.revenue;
    });
  }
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
      // auto 时间列（用户未手动改）→ 保持 = 当前收入（"营收不变"假设）
      BS_HORIZONS.forEach(function (h) {
        if (seg.auto[h.key]) {
          const inp = tableEl.querySelector('input.bs-in[data-seg="' + idx + '"][data-h="' + h.key + '"]');
          if (inp && document.activeElement !== inp) inp.value = seg.values[h.key];
        }
      });
    });
  }
}

// 改名：直接编辑板块名，更新 model 并保存；调 bsRecompute 让基准 SOTP 饼图等引用处同步新名称，
// 但不重渲染表格（保留输入框焦点）。
function bsRenameSegment(input) {
  const symbol = bsCurrentSymbol;
  const segIdx = +input.dataset.seg;
  const model = bsLoadModel(symbol);
  if (model.segments[segIdx]) {
    model.segments[segIdx].name = input.value;
    bsSaveModel(symbol, model);
  }
  bsRecompute();
}

// 说明：记录每个情景（半年/1年/2年/3年/5年）的测算依据，存于 seg.notes[h.key]。
// 说明不参与计算，仅持久化，无需重算。
function bsNoteInput(input) {
  const symbol = bsCurrentSymbol;
  const segIdx = +input.dataset.seg;
  const hkey = input.dataset.h;
  const model = bsLoadModel(symbol);
  if (model.segments[segIdx]) {
    if (!model.segments[segIdx].notes) model.segments[segIdx].notes = {};
    model.segments[segIdx].notes[hkey] = input.value;
    bsSaveModel(symbol, model);
  }
  // 说明不影响计算，无需 bsRecompute
}

function bsAddSegment(symbol) {
  const nameEl = document.getElementById('bsAddName');
  const name = nameEl ? nameEl.value.trim() : '';
  if (!name) { if (typeof alert === 'function') alert('请输入板块名称'); return; }
  const model = bsLoadModel(symbol);
  const values = {}, auto = {};
  BS_HORIZONS.forEach(function (h) { values[h.key] = 0; auto[h.key] = true; });
  model.segments.push({ name: name, revenue: 0, marginPct: 0, pe: 0, values: values, auto: auto, notes: {}, is_auto: false });
  bsSaveModel(symbol, model);
  bsRerender();
}

function bsDeleteSegment(symbol, idx) {
  const model = bsLoadModel(symbol);
  model.segments.splice(+idx, 1);
  bsSaveModel(symbol, model);
  bsRerender();
}
