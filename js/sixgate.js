// ============= SIX-GATE CHECKLIST (AI伯克希尔 巴菲特六关) =============
function stars(n) { n = Math.max(1, Math.min(5, Math.round(n))); return '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n); }
function sgOverall(pass, fail) {
  if (fail >= 2) return { text: '未通过', cls: 'sg-fail' };
  if (pass >= 3) return { text: '通过', cls: 'sg-pass' };
  return { text: '灰色地带', cls: 'sg-warn' };
}

// ★ ROE 单一口径收口（T04 · 方案 3.4 / 痛点 A）
// 六关此前直接读 s.sixgate.roe（六关财务快照口径，如 BYD 13.7%），与 research2 / intrinsic
// 已收口的 hxDerive('roe')（ROE_HISTORY 东财年报口径，如 BYD 13.24%）并存，导致同一页面
// 出现两个 ROE 值。现统一走 L2 的 hxDerive(hxFacts(symbol),'roe')。
// ⚠️ 惰性取数：仅在 calcSixGate / buildNarrContext / buildRuleBasedNarratives 等渲染期函数
//    内部调用，绝不在脚本加载时执行。
// ⚠️ 优雅降级：hxFacts / hxDerive 缺席、抛错或该股无 ROE 历史时，回退 sg.roe（改造前的值），
//    保证不报错、不空白。
// 返回 number|null（保留 2 位小数，与 hxDerive 代理口径的取整方式一致）
function sgRoe(s) {
  const sg = (s && s.sixgate) ? s.sixgate : null;
  const fallback = (sg && sg.roe != null) ? sg.roe : null;
  const sym = (s && s.symbol) ? String(s.symbol) : '';
  if (sym && typeof hxFacts === 'function' && typeof hxDerive === 'function') {
    try {
      const facts = hxFacts(sym);
      if (facts) {
        const d = hxDerive(facts, 'roe');
        if (d && d.value != null && isFinite(d.value)) return Math.round(d.value * 100) / 100;
      }
    } catch (e) { /* L0/L2 异常 → 落回退链 */ }
  }
  return fallback;
}

function calcSixGate(s) {
  const sg = s.sixgate || null, cur = s.currency || '¥', price = s.current_price || 0;
  const pe = s.pe_ttm || 0, pb = s.pb || 0, dy = s.dividend_yield || 0, eps = s.eps_ttm || 0;
  const shares = s.total_shares_yi || 0, mcap = s.total_market_cap_yi || 0;
  const profit_yi = eps * shares, financial = !!(s.is_financial || (sg && sg.gross_margin == null));
  // roe 走统一口径 sgRoe（hxDerive 优先 → sg.roe 回退）；同时驱动第2关/第3关展示值、
  // roeSt 阈值判定与护城河 moat/mStars 判定。
  const roe = sgRoe(s), gm = sg ? sg.gross_margin : null, nm = sg ? sg.net_margin : null;
  const ocfp = sg ? sg.ocf_to_profit : null, capex = sg ? sg.capex_to_revenue : null, dr = sg ? sg.debt_ratio : null;
  const profG = sg ? sg.profit_growth : null;
  const ocf = (ocfp != null && profit_yi) ? ocfp * profit_yi : null;
  const fcfY = (ocf && mcap) ? ocf / mcap * 100 : null;
  const noData = !sg;
  const M = (l, v, st, stt) => ({ label: l, value: v == null ? '—' : v, std: st, status: stt || 'na' });
  const roeSt = roe == null ? 'na' : roe >= 15 ? 'pass' : roe >= 10 ? 'warn' : 'fail';
  const gmSt = financial || gm == null ? 'na' : gm >= 40 ? 'pass' : gm >= 30 ? 'warn' : 'fail';
  const nmSt = financial || nm == null ? 'na' : nm >= 5 ? 'pass' : nm >= 0 ? 'warn' : 'fail';
  const ocfSt = ocfp == null ? 'na' : ocfp >= 1 ? 'pass' : ocfp >= 0 ? 'warn' : 'fail';
  const capSt = financial || capex == null ? 'na' : capex <= 10 ? 'pass' : capex <= 20 ? 'warn' : 'fail';
  const drSt = financial || dr == null ? 'na' : dr <= 50 ? 'pass' : dr <= 65 ? 'warn' : 'fail';

  // 第一关 能力圈
  const cStars = (gm != null) ? (gm >= 40 && capex != null && capex <= 15 ? 4 : gm >= 30 ? 3 : 2) : 3;
  const g1 = { no: 1, name: '我能理解这门生意吗？（能力圈）', icon: '🧭', masterTag: '段永平', masterIcon: '🎯',
    metrics: [], stars: cStars, verdict: { text: '定性', cls: 'sg-na' },
    narrative: { status: 'pending', text: '待 LLM 生成（生意本质一句话）' },
    note: noData ? '暂无六关财务数据' : '数据代理：高毛利+低资本开支≈生意简单可理解；完整判断需定性研究。' };

  // 第二关 好生意
  const g2m = [
    M('ROE', roe != null ? roe + '%' : '—', '>15% 优秀', roeSt),
    M('毛利率', gm != null ? gm + '%' : '—', '>40% 暗示定价权', gmSt),
    M('净利率', nm != null ? nm + '%' : '—', '>5%', nmSt),
    M('经营现金流/净利润', ocfp != null ? ocfp + 'x' : '—', '>1 真金白银', ocfSt),
    M('资本开支/营收', capex != null ? capex + '%' : '—', '<10% 轻资产', capSt),
    M('资产负债率', dr != null ? dr + '%' : '—', '<50%', drSt),
  ];
  const g2pass = g2m.filter(x => x.status === 'pass').length, g2fail = g2m.filter(x => x.status === 'fail').length;
  const g2stars = g2pass >= 5 ? 5 : g2pass >= 4 ? 4 : g2pass >= 2 ? 3 : g2pass >= 1 ? 2 : 1;
  const g2 = { no: 2, name: '这是一门好生意吗？', icon: '💎', masterTag: '芒格 / 巴菲特', masterIcon: '🔭',
    metrics: g2m, stars: g2stars, verdict: { text: g2fail ? '有短板' : '好生意', cls: g2fail ? 'sg-warn' : 'sg-pass' },
    narrative: { status: 'pending', text: '待 LLM 生成（好生意定性）' }, note: '' };

  // 第三关 护城河
  let moat = '窄', mStars = 1, mCls = 'sg-fail';
  if (roe != null && gm != null) {
    if (roe >= 15 && gm >= 40) { moat = '宽'; mStars = 5; mCls = 'sg-pass'; }
    else if (roe >= 10 && gm >= 30) { moat = '中'; mStars = 3; mCls = 'sg-warn'; }
  } else if (financial && roe != null) {
    if (roe >= 12) { moat = '宽'; mStars = 5; mCls = 'sg-pass'; }
    else if (roe >= 9) { moat = '中'; mStars = 3; mCls = 'sg-warn'; }
    else { moat = '窄'; mStars = 2; mCls = 'sg-fail'; }
  } else if (noData) { moat = '—'; mStars = 3; mCls = 'sg-na'; }
  const g3 = { no: 3, name: '护城河够不够深？', icon: '🏰', masterTag: '巴菲特', masterIcon: '🛡️',
    metrics: [
      M('ROE（护城河代理）', roe != null ? roe + '%' : '—', '越高越宽', roeSt),
      M('毛利率（定价权代理）', gm != null ? gm + '%' : '—', '越高越宽', gmSt),
      M('经营现金流/净利润', ocfp != null ? ocfp + 'x' : '—', '持续为正更稳', ocfSt),
    ],
    stars: mStars, verdict: { text: '护城河' + moat, cls: mCls },
    narrative: { status: 'pending', text: '待 LLM 生成（护城河类型与趋势）' }, note: '' };

  // 第四关 管理层
  const g4stars = dy >= 3 ? 4 : dy >= 1 ? 3 : 2;
  const g4 = { no: 4, name: '管理层是否值得信任？', icon: '🤝', masterTag: '段永平 / 巴菲特', masterIcon: '🎯',
    metrics: [
      M('股息率', dy != null ? dy + '%' : '—', '>3% 股东友好', dy >= 3 ? 'pass' : dy >= 1 ? 'warn' : 'na'),
      M('分红/回购', '—', '需定性', 'na'),
    ],
    stars: g4stars, verdict: { text: dy >= 3 ? '股东友好' : dy >= 1 ? '一般' : '待查', cls: dy >= 3 ? 'sg-pass' : dy >= 1 ? 'sg-warn' : 'sg-na' },
    narrative: { status: 'pending', text: '待 LLM 生成（管理层评价）' }, note: '' };

  // 第五关 安全边际 + 三情景
  const showScenario = !noData && pe > 0 && eps > 0;
  let peP = null, peB = null, peO = null, priceP = null, priceB = null, priceO = null;
  const pc = p => (p && price > 0) ? +((price - p) / price * 100).toFixed(1) : null;
  if (showScenario) {
    peB = pe;
    peP = +(pe * 0.7).toFixed(1);
    peO = Math.min(+(pe * 1.3).toFixed(1), 40);
    // Fix buy/sell inversion WITHOUT collapsing the spread: the optimistic PE
    // (peO) is hard-capped at 40 while the pessimistic PE (peP = 0.7·PE) is not,
    // so for very high-PE stocks (pe > ~57.14) peP can exceed the capped peO and
    // yield priceP > priceO (i.e. suggested BUY price higher than SELL price).
    // We do NOT clamp peP down to peO — that made 乐观价 === 悲观价 in the
    // scenario table (visually wrong: optimistic should be >= pessimistic).
    // Instead, when the cap triggers we LIFT peO above peP by 20% so the
    // buy<sell ordering holds AND the pessimistic/optimistic spread is preserved.
    // Low-PE stocks keep the original peO = min(1.3·PE, 40) and are unaffected.
    if (peO <= peP) peO = +(peP * 1.2).toFixed(1);
    priceP = +(eps * peP).toFixed(2); priceB = +(eps * peB).toFixed(2); priceO = +(eps * peO).toFixed(2);
  }
  const peSt = pe == 0 ? 'na' : pe <= 12 ? 'pass' : pe <= 20 ? 'warn' : 'fail';
  const pbSt = pb == 0 ? 'na' : pb <= 1.5 ? 'pass' : pb <= 3 ? 'warn' : 'fail';
  const dySt = dy == 0 ? 'na' : dy >= 3 ? 'pass' : dy >= 1 ? 'warn' : 'fail';
  const fcfSt = fcfY == null ? 'na' : fcfY >= 5 ? 'pass' : fcfY >= 2 ? 'warn' : 'fail';
  const g5m = [
    M('PE (TTM)', pe != null ? pe + 'x' : '—', '<15 便宜', peSt),
    M('PB', pb != null ? pb + 'x' : '—', '<1.5 便宜', pbSt),
    M('股息率', dy != null ? dy + '%' : '—', '>3%', dySt),
    M('FCF收益率', fcfY != null ? fcfY.toFixed(1) + '%' : '—', '>5%', fcfSt),
  ];
  const g5pass = g5m.filter(x => x.status === 'pass').length;
  const cheap = (pe > 0 && pe <= 12) || (pb > 0 && pb <= 1.5) || (dy >= 3);
  const g5 = { no: 5, name: '价格是否足够便宜？（安全边际）', icon: '🛡️', masterTag: '巴菲特 / 段永平', masterIcon: '🛡️',
    metrics: g5m, stars: g5pass >= 3 ? 5 : g5pass >= 2 ? 4 : g5pass >= 1 ? 3 : 2,
    verdict: { text: cheap ? '便宜' : '偏贵', cls: cheap ? 'sg-pass' : 'sg-warn' },
    scenario: showScenario ? { peP, priceP, peB, priceB, peO, priceO, pP: pc(priceP), pB: pc(priceB), pO: pc(priceO) } : null,
    narrative: { status: 'pending', text: '待 LLM 生成（三情景文字）' }, note: '' };

  // 第六关 纪律（快速否决清单）
  const veto = [
    { l: '连续FCF为负', st: ocfp == null ? 'na' : ocfp < 0 ? 'fail' : 'pass', n: ocfp != null ? (ocfp < 0 ? '经营现金流为负' : '经营现金流为正') : '—' },
    { l: '竞争力不可逆侵蚀', st: profG == null ? 'na' : profG < -15 ? 'fail' : profG < 0 ? 'warn' : 'pass', n: profG != null ? ('净利增速 ' + profG + '%') : '—' },
    { l: '负债率过高(归零风险)', st: financial ? 'na' : dr == null ? 'na' : dr > 70 ? 'fail' : dr > 60 ? 'warn' : 'pass', n: dr != null ? (financial ? '金融业常态' : dr + '%') : '—' },
    { l: '高估值博傻', st: pe == 0 ? 'na' : pe > 40 ? 'fail' : pe > 30 ? 'warn' : 'pass', n: pe != null ? ('PE ' + pe + 'x') : '—' },
  ];
  const g6pass = veto.filter(x => x.status === 'pass').length, g6fail = veto.filter(x => x.status === 'fail').length;
  const g6 = { no: 6, name: '仓位与决策纪律', icon: '⚖️', masterTag: '芒格 / 巴菲特', masterIcon: '🔭',
    metrics: veto.map(x => M(x.l, x.n, x.status === 'fail' ? '触发否决' : x.status === 'warn' ? '需警惕' : '通过', x.st)),
    stars: g6pass >= 4 ? 5 : g6pass >= 3 ? 4 : g6pass >= 2 ? 3 : 2,
    verdict: { text: g6fail ? '有否决项' : '纪律过关', cls: g6fail ? 'sg-fail' : 'sg-pass' },
    narrative: { status: 'pending', text: '待 LLM 生成（镜子测试）' }, note: '' };

  const dg = [g2, g3, g5, g6];
  const pass = dg.filter(g => g.verdict.cls === 'sg-pass').length;
  const fail = dg.filter(g => g.verdict.cls === 'sg-fail').length;
  return { sg, financial, noData, cur, price, pe, pb, dy, mcap, gates: [g1, g2, g3, g4, g5, g6], overall: sgOverall(pass, fail), g2fail, g6fail };
}

// ============= SUGGESTED PRICE HELPERS (套利空间恒用乐观价) =============
function getGates(s) {
  if (s._gates) return s._gates;
  const d = calcSixGate(s);
  s._gates = d;
  return d;
}
function getSuggestedBuy(s) {
  const d = getGates(s);
  const sc = d.gates[4].scenario;
  const curr = s.current_price || 0;
  if (sc && sc.priceP != null) return { price: sc.priceP, basis: 'analysis' };
  if (curr > 0) return { price: +(curr * 0.85).toFixed(2), basis: 'fallback' };
  return { price: 0, basis: 'fallback' };
}
function getSuggestedSell(s) {
  const d = getGates(s);
  const sc = d.gates[4].scenario;
  const curr = s.current_price || 0;
  if (sc && sc.priceO != null) return { price: sc.priceO, basis: 'analysis' };
  if (curr > 0) return { price: +(curr * 1.3).toFixed(2), basis: 'fallback' };
  return { price: 0, basis: 'fallback' };
}
function getEffBuy(s) { return s.buy_source === 'manual' ? s.buy_price : getSuggestedBuy(s).price; }
function getEffSell(s) { return s.sell_source === 'manual' ? s.sell_price : getSuggestedSell(s).price; }

function recomputeAutoPrices() {
  if (!allStocks || !allStocks.length) return;
  allStocks.forEach(s => {
    s._gates = null;
    // 手动设定的买卖价永远保留，绝不在自动重算时被覆盖
    if (s.buy_source === 'manual') { /* keep manual buy_price */ }
    else if (s.buy_source === 'auto') { const r = getSuggestedBuy(s); if (r.price > 0) s.buy_price = r.price; }
    if (s.sell_source === 'manual') { /* keep manual sell_price */ }
    else if (s.sell_source === 'auto') { const r = getSuggestedSell(s); if (r.price > 0) s.sell_price = r.price; }
  });
}
function resetToAuto(id, side) {
  const s = allStocks.find(x => x.id === id);
  if (!s) return;
  if (side === 'buy') s.buy_source = 'auto'; else s.sell_source = 'auto';
  s._gates = null;
  recomputeAutoPrices();
  saveSettings();
  renderDetail();
}

function getArbSpacePct(s) {
  try {
    const curr = s.current_price || 0;
    if (curr <= 0) return null;
    if (s.sell_source !== 'manual') {
      const sug = getSuggestedSell(s);
      if (sug.basis === 'fallback') return null; // 无六关分析(含首次加载 source=undefined) → 显 "—"
    }
    const sell = getEffSell(s);
    if (sell <= 0) return null;
    return (sell - curr) / curr * 100;
  } catch (e) { return null; }
}

// ============= SIX-GATE VIEW MODE TOGGLE =============
function setSgView(mode) {
  sgViewMode = mode;
  const t = document.getElementById('sgToggle');
  if (t) t.querySelectorAll('.sg-toggle-btn').forEach(b => b.classList.toggle('active', b.textContent.includes(mode === 'single' ? '个股' : '总览')));
  const s = allStocks.find(x => x.id === currentStockId);
  if (s) updateSixGateView(s);
}

function renderSixGateOverview(targetId) {
  const el = document.getElementById(targetId || 'masterValueBox');
  if (!el) return;

  // 渲染单关单元格：彩色圆点 + 星标；无数据行显灰色「—」
  const gateCell = (d, gate) => {
    if (d.noData) return `<td title="数据缺失"><span class="sg-dot sg-na"></span>—</td>`;
    const cls = gate.verdict.cls;
    const dot = `<span class="sg-dot ${cls}"></span>`;
    return `<td title="${gate.verdict.text}">${dot}${stars(gate.stars)}</td>`;
  };

  const rows = allStocks.map(s => {
    const d = calcSixGate(s);
    const g = d.gates; // 顺序固定: [0]能力圈 [1]好生意 [2]护城河 [3]管理层 [4]安全边际 [5]纪律
    let overallIcon, overallText;
    if (d.noData) {
      overallIcon = '⚪';
      overallText = '数据缺失';
    } else {
      overallIcon = d.overall.cls === 'sg-pass' ? '🟢' : d.overall.cls === 'sg-warn' ? '🟡' : '🔴';
      overallText = d.overall.text;
    }
    return `<tr>
      <td class="name"><a href="javascript:void(0)" onclick="showDetail('${s.id}')">${s.name}</a></td>
      ${gateCell(d, g[0])}
      ${gateCell(d, g[1])}
      ${gateCell(d, g[2])}
      ${gateCell(d, g[3])}
      ${gateCell(d, g[4])}
      ${gateCell(d, g[5])}
      <td>${overallIcon} ${overallText}</td>
    </tr>`;
  }).join('');

  // 汇总统计（仅统计有六关数据的标的）
  let g = 0, y = 0, r = 0, w = 0;
  allStocks.forEach(s => {
    const d = calcSixGate(s);
    if (d.noData) { w++; return; }
    if (d.overall.cls === 'sg-pass') g++;
    else if (d.overall.cls === 'sg-warn') y++;
    else r++;
  });
  const total = allStocks.length;
  const summary = `共 ${total} 家：🟢${g} 🟡${y} 🔴${r} ⚪${w}；等权重视角下优先关注 🟢 标的，灰色地带需进一步定性研究`;

  el.innerHTML = `
    <div class="section-title">巴菲特六关 · 跨公司总览（🟢通过 / 🟡灰色地带 / 🔴未通过）</div>
    <div class="sg-ov-wrap">
      <table class="sg-ov-table">
        <thead><tr>
          <th>公司</th><th>能力圈</th><th>好生意</th><th>护城河</th><th>管理层</th><th>安全边际</th><th>纪律</th><th>综合建议</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <div class="sg-ov-summary">${summary}</div>
    <div class="note">综合建议由六关程序化打分汇总；🟢不代表买入建议，请结合能力圈与一手财报独立判断。点击公司名查看个股六关详情。</div>
    <div class="src-note">数据来源：六关财务比率（ROE / 毛利率 / 净利率 / 资产负债率 / 经营现金流÷净利润 / 资本开支÷营收 / 净利增速）取自个股六关快照（<code>s.sixgate</code>，年报期 <code>fetched_period</code>），由 <code>fetch_financials.py</code> 抓取新浪单季利润表 + 东财现金流推算；ROE 同时取 <code>ROE_HISTORY</code>（东方财富年报）。价格为实时行情快照。属静态快照，刷新见个股详情「基本面·🔄 刷新财报类数据」。</div>
  `;
}

function updateSixGateView(s) {
  if (sgViewMode === 'overview') { renderSixGateOverview(); return; }
  const el = document.getElementById('masterValueBox');
  if (!el) return;
  const d = calcSixGate(s), c = d.cur;
  const info = `<div class="sg-info">
    <span>现价 <b>${c}${d.price}</b></span>
    <span>市值 <b>${d.mcap ? d.mcap + '亿' : '—'}</b></span>
    <span>PE <b>${d.pe || '—'}</b></span>
    <span>PB <b>${d.pb || '—'}</b></span>
    <span>股息率 <b>${d.dy ? d.dy + '%' : '—'}</b></span>
    ${d.sg ? `<span class="sg-period">数据期 ${d.sg.fetched_period}</span>` : `<span class="sg-period" style="color:#e67e22">六关财务数据缺失（港股/未拉取）</span>`}
  </div>`;
  const gatesHtml = d.gates.map(g => {
    const mh = (g.metrics && g.metrics.length) ? `<table class="sg-metric"><tbody>${g.metrics.map(m => `<tr><td class="sg-m-label">${m.label}</td><td class="sg-m-val">${m.value}</td><td class="sg-m-std">${m.std}</td><td class="sg-m-status sg-${m.status}">${m.status === 'pass' ? '✅' : m.status === 'warn' ? '⚠️' : m.status === 'fail' ? '❌' : '—'}</td></tr>`).join('')}</tbody></table>` : '';
    const sh = g.scenario ? `<table class="sg-scenario"><tbody>
      <tr><td>悲观</td><td>PE ${g.scenario.peP}</td><td>价 ${c}${g.scenario.priceP}</td><td class="${g.scenario.pP < 0 ? 'sg-good' : 'sg-bad'}">${g.scenario.pP != null ? (g.scenario.pP > 0 ? '+' : '') + g.scenario.pP + '%' : '—'}</td></tr>
      <tr><td>中性</td><td>PE ${g.scenario.peB}</td><td>价 ${c}${g.scenario.priceB}</td><td class="${g.scenario.pB < 0 ? 'sg-good' : 'sg-bad'}">${g.scenario.pB != null ? (g.scenario.pB > 0 ? '+' : '') + g.scenario.pB + '%' : '—'}</td></tr>
      <tr><td>乐观</td><td>PE ${g.scenario.peO}</td><td>价 ${c}${g.scenario.priceO}</td><td class="${g.scenario.pO < 0 ? 'sg-good' : 'sg-bad'}">${g.scenario.pO != null ? (g.scenario.pO > 0 ? '+' : '') + g.scenario.pO + '%' : '—'}</td></tr>
    </tbody></table>` : '';
    return `<div class="sg-gate">
      <div class="sg-gate-head">
        <span class="sg-gate-no">第${g.no}关</span>
        <span class="sg-gate-name">${g.icon} ${g.name}</span>
        <span class="sg-stars">${stars(g.stars)}</span>
        <span class="sg-mastertag">${g.masterIcon} ${g.masterTag}</span>
        <span class="sg-verdict ${g.verdict.cls}">${g.verdict.text}</span>
      </div>
      <div class="sg-gate-body">${mh}${sh}
        <div class="sg-narrative"><span class="sg-narr-label">定性</span> <span id="sg-narr-${g.no}" class="sg-pending">${g.narrative.text}</span></div>
        ${g.note ? `<div class="sg-note">${g.note}</div>` : ''}
      </div></div>`;
  }).join('');
  const oc = d.overall.cls;
  el.innerHTML = `<div class="section-title">巴菲特六关 Checklist <span style="font-size:12px;font-weight:400;color:#999">· AI伯克希尔框架（六关为骨架，标注四位大师视角）</span></div>
    ${info}
    <div class="sg-gates">${gatesHtml}</div>
    <div id="sg-extra"></div>
    <div class="sg-overall ${oc}"><span class="sg-overall-label">综合判断</span><span class="sg-overall-val">${d.overall.text}</span><span class="sg-overall-sub">好生意${d.g2fail ? '有短板' : '达标'} · 护城河${d.gates[2].verdict.text} · 安全边际${d.gates[4].verdict.text} · 纪律${d.g6fail ? '有否决' : '过关'}</span></div>
    <div class="note">六关打分由 real_data.js 年报财务字段程序化计算（ROE/毛利率/负债率/现金流等），星标=达标项数量。能力圈/管理层/护城河定性、镜子测试、大师金句为定性内容，运行时由 LLM 生成（需配置后端 LLM_API_KEY）。本模块为结构化启发式，非个性化研究，请结合一手财报与能力圈独立判断。</div>`;
  generateSixGateNarratives(s, d);
}

// ============= SIX-GATE LLM NARRATIVES =============
let sgNarrToken = 0;
const sgNarrCache = new Map();

function buildNarrContext(s, d) {
  const sg = s.sixgate;
  const lines = [];
  lines.push(`名称：${s.name}（${s.symbol}）`);
  lines.push(`现价：${d.cur}${d.price}  市值：${d.mcap ? d.mcap + '亿' : '—'}  PE：${d.pe || '—'}  PB：${d.pb || '—'}  股息率：${d.dy ? d.dy + '%' : '—'}`);
  if (sg) {
    const roeC = sgRoe(s);   // ROE 统一口径（hxDerive 优先），与页面展示值一致
    lines.push(`六关财务（年报期 ${sg.fetched_period || '—'}）：ROE=${roeC != null ? roeC + '%' : '—'}  毛利率=${sg.gross_margin != null ? sg.gross_margin + '%' : '—'}  净利率=${sg.net_margin != null ? sg.net_margin + '%' : '—'}  资产负债率=${sg.debt_ratio != null ? sg.debt_ratio + '%' : '—'}  经营现金流/净利润=${sg.ocf_to_profit != null ? sg.ocf_to_profit + 'x' : '—'}  资本开支/营收=${sg.capex_to_revenue != null ? sg.capex_to_revenue + '%' : '—'}  净利增速=${sg.profit_growth != null ? sg.profit_growth + '%' : '—'}`);
    lines.push(`程序化判定：第二关=${d.gates[1].verdict.text}  第三关=${d.gates[2].verdict.text}  第五关=${d.gates[4].verdict.text}  第六关=${d.gates[5].verdict.text}`);
  } else {
    lines.push(`六关财务数据缺失（港股或未拉取），请基于公开行业认知与价格指标做定性判断，并提示数据局限。`);
  }
  return lines.join('\n');
}

function parseLLMJson(text) {
  if (!text) return null;
  let t = text.trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1].trim();
  const start = t.indexOf('{'), end = t.lastIndexOf('}');
  if (start >= 0 && end > start) t = t.slice(start, end + 1);
  try { return JSON.parse(t); } catch (e) { return null; }
}

// 数据驱动的六关定性叙述（LLM 不可用时的确定性兜底，绝不空着）
// 完全基于 calcSixGate 的 g1..g6 输出 + s.sixgate 原始字段，不编造假数字。
function buildRuleBasedNarratives(s, d) {
  const cur = d.cur, price = d.price, pe = d.pe, pb = d.pb, dy = d.dy;
  const sg = s.sixgate || null;
  const pct = function (v) { return v != null ? v + '%' : '—'; };
  const gm = sg ? sg.gross_margin : null;
  const roe = sgRoe(s);   // ROE 统一口径（hxDerive 优先），与第2关/第3关展示值一致
  const capex = sg ? sg.capex_to_revenue : null;
  const ocfp = sg ? sg.ocf_to_profit : null;
  const g = d.gates;
  if (d.noData) {
    const each = '六关财务数据缺失（港股 / 未拉取），本关定性需结合公开行业认知与价格指标判断。';
    return { g1: each, g2: each, g3: each, g4: each, g5: each, g6: each,
      master_quote: '不懂不做。', quote_author: '段永平' };
  }
  const g2t = g[1].verdict.text;            // 好生意 / 有短板
  const g3t = g[2].verdict.text;            // 护城河宽 / 中 / 窄
  const g5sc = g[4].scenario;
  const fails = g[5].metrics.filter(function (x) { return x.status === 'fail'; });
  const g1 = '数据代理：毛利率 ' + pct(gm) + '、资本开支/营收 ' + pct(capex) +
    ' 近似反映生意复杂度——两项越优，生意通常越简单可理解。但真正的能力圈（段永平：不懂不做）只能由你亲自判断，数据无法替代。';
  const g2 = '盈利质量：ROE ' + pct(roe) + '、毛利率 ' + pct(gm) + '、经营现金流/净利润 ' +
    (ocfp != null ? ocfp + 'x' : '—') + '。' +
    (g2t === '好生意' ? '核心盈利指标达标，生意较“轻松赚钱”；' : '部分指标有短板，需关注盈利的持续性与质量；') +
    '完整定性须结合行业竞争格局。';
  const g3 = '以 ROE ' + pct(roe) + ' 与毛利率 ' + pct(gm) + ' 作护城河代理：' + g3t +
    '。护城河类型（品牌/网络/转换成本/规模）与变化趋势需结合定性研究——高 ROE 长期维持通常意味着某种壁垒存在。';
  const g4 = '股东回报视角：股息率 ' + pct(dy) + '。' +
    (dy >= 3 ? '分红稳定，管理层对股东较友好（段永平：分红是试金石）；'
      : dy >= 1 ? '有一定分红，但股东回报力度一般，需关注回购与再投资效率；'
      : '分红薄弱，管理层是否真正为股东着想需进一步考察（回购、关联交易、资本配置）。');
  let g5;
  if (g5sc) {
    const cheap = g5sc.priceB >= price;
    g5 = '安全边际：PE ' + pe + 'x、PB ' + (pb != null ? pb + 'x' : '—') + '、股息率 ' + pct(dy) +
      '。悲观/中性/乐观参考价 ' + cur + g5sc.priceP + '/' + cur + g5sc.priceB + '/' + cur + g5sc.priceO +
      '（基于情景 PE 估算，非预测）。当前价 ' + cur + price + '，相对中性价' +
      (cheap ? '仍有缓冲。' : '偏高、安全边际不足。');
  } else {
    g5 = '安全边际：PE ' + pe + 'x、PB ' + (pb != null ? pb + 'x' : '—') + '、股息率 ' + pct(dy) +
      '。当前缺乏 EPS 情景测算，便宜与否请结合行业估值中枢与你的买入纪律判断。';
  }
  const g6 = fails.length
    ? '纪律否决清单触发：' + fails.map(function (x) { return x.l; }).join('、') +
      '。芒格/巴菲特强调先排除“必然失败”，再谈收益——这些红灯须在买入前想清楚。'
    : '纪律否决清单（FCF 符号、竞争力趋势、负债率、估值）当前无红色项，但低估值博傻与负债风险仍需持续跟踪。';
  let master_quote, quote_author;
  if (d.overall.cls === 'sg-pass') { master_quote = '以合理的价格买入一家伟大的公司，胜过以便宜的价格买入一家平庸的公司。'; quote_author = '巴菲特'; }
  else if (d.overall.cls === 'sg-warn') { master_quote = '反过来想，总是反过来想。'; quote_author = '芒格'; }
  else { master_quote = '规则一：永远不要亏钱；规则二：永远不要忘记规则一。'; quote_author = '巴菲特'; }
  return { g1: g1, g2: g2, g3: g3, g4: g4, g5: g5, g6: g6, master_quote: master_quote, quote_author: quote_author };
}

function generateSixGateNarratives(s, d) {
  const box = document.getElementById('masterValueBox');
  if (!box) return;
  const token = ++sgNarrToken;

  for (let i = 1; i <= 6; i++) {
    const el = document.getElementById('sg-narr-' + i);
    if (el) { el.className = 'sg-gen'; el.textContent = '生成中…'; }
  }
  const extra = document.getElementById('sg-extra');
  if (extra) extra.innerHTML = '';

  const cached = sgNarrCache.get(s.symbol);
  if (cached) { applyNarratives(cached, token); return; }
  if (!d) d = calcSixGate(s);
  const ruleBased = buildRuleBasedNarratives(s, d);
  const ctx = buildNarrContext(s, d);
  const system = '你是遵循巴菲特/芒格/段永平/李录方法论的价值投资研究助手。语言简洁、有洞察、拒绝空话套话；不编造数据；引用大师原话须真实可信。';
  const prompt = `下面是${s.name}（${s.symbol}）的六关 Checklist 数据与程序化判定。请生成每关的定性叙述，语言精炼（每关1-3句），并给出镜子测试与一句大师金句。\n\n${ctx}\n\n请返回如下 JSON（字段均为字符串）：\n{\n  "g1": "能力圈/生意本质一句话（段永平视角：这门生意我是否真的懂）",\n  "g2": "好生意定性（芒格/巴菲特视角，结合 ROE 与毛利率说明赚钱是否轻松、是否持续）",\n  "g3": "护城河类型与趋势（巴菲特视角：品牌/网络/转换成本/规模等，宽窄与变化方向）",\n  "g4": "管理层评价（段永平/巴菲特视角，结合分红/回购判断是否为股东着想）",\n  "g5": "三情景文字（悲观/中性/乐观下的核心假设与驱动逻辑，1-2句）",\n  "g6": "镜子测试（第一人称，约60-90字：如果这是我家唯一一笔投资，我能否夜安枕持有，为什么）",\n  "master_quote": "一句贴切真实的大师金句",\n  "quote_author": "金句作者（巴菲特/芒格/段永平/李录）"\n}`;

  fetch('/api/llm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ system, prompt, json: true, temperature: 0.6, max_tokens: 1400 })
  })
    .then(r => r.json())
    .then(res => {
      if (token !== sgNarrToken) return;
      if (!res.ok) {
        const reason = res.notConfigured ? '未配置 LLM' : '生成失败';
        applyNarratives(ruleBased, token, '💡 AI 解读暂不可用（' + reason + '），以下为基于六关财务数据的自动解读。', ruleBased);
        return;
      }
      const parsed = parseLLMJson(res.text);
      if (parsed) sgNarrCache.set(s.symbol, parsed);
      applyNarratives(parsed, token, null, ruleBased);
    })
    .catch(err => {
      if (token !== sgNarrToken) return;
      applyNarratives(ruleBased, token, '💡 AI 解读暂不可用（网络错误），以下为基于六关财务数据的自动解读。', ruleBased);
    });
}

function applyNarratives(obj, token, note, ruleBased) {
  if (token !== sgNarrToken) return;
  const map = { 1: 'g1', 2: 'g2', 3: 'g3', 4: 'g4', 5: 'g5', 6: 'g6' };
  for (let i = 1; i <= 6; i++) {
    const el = document.getElementById('sg-narr-' + i);
    let txt = obj ? obj[map[i]] : null;
    if (!txt && ruleBased) txt = ruleBased[map[i]];
    if (el) {
      if (txt) { el.className = 'sg-llm'; el.textContent = txt; }
      else { el.className = 'sg-pending'; el.textContent = '待补充'; }
    }
  }
  const extra = document.getElementById('sg-extra');
  if (!extra) return;
  let html = '';
  if (note) html += `<div class="sg-note">${note}</div>`;
  const q = (obj && obj.master_quote) ? { q: obj.master_quote, a: obj.quote_author || '' }
    : (ruleBased && ruleBased.master_quote ? { q: ruleBased.master_quote, a: ruleBased.quote_author || '' } : null);
  if (q) html += `<div class="sg-quote">“${q.q}”<span class="sg-quote-author">— ${q.a}</span></div>`;
  extra.innerHTML = html;
}
