// ============= SIX-GATE CHECKLIST (AI伯克希尔 巴菲特六关) =============
function stars(n) { n = Math.max(1, Math.min(5, Math.round(n))); return '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n); }
function sgOverall(pass, fail) {
  if (fail >= 2) return { text: '未通过', cls: 'sg-fail' };
  if (pass >= 3) return { text: '通过', cls: 'sg-pass' };
  return { text: '灰色地带', cls: 'sg-warn' };
}

function calcSixGate(s) {
  const sg = s.sixgate || null, cur = s.currency || '¥', price = s.current_price || 0;
  const pe = s.pe_ttm || 0, pb = s.pb || 0, dy = s.dividend_yield || 0, eps = s.eps_ttm || 0;
  const shares = s.total_shares_yi || 0, mcap = s.total_market_cap_yi || 0;
  const profit_yi = eps * shares, financial = !!(s.is_financial || (sg && sg.gross_margin == null));
  const roe = sg ? sg.roe : null, gm = sg ? sg.gross_margin : null, nm = sg ? sg.net_margin : null;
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
    if (s.buy_source === 'auto') { const r = getSuggestedBuy(s); if (r.price > 0) s.buy_price = r.price; }
    if (s.sell_source === 'auto') { const r = getSuggestedSell(s); if (r.price > 0) s.sell_price = r.price; }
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
    lines.push(`六关财务（年报期 ${sg.fetched_period || '—'}）：ROE=${sg.roe != null ? sg.roe + '%' : '—'}  毛利率=${sg.gross_margin != null ? sg.gross_margin + '%' : '—'}  净利率=${sg.net_margin != null ? sg.net_margin + '%' : '—'}  资产负债率=${sg.debt_ratio != null ? sg.debt_ratio + '%' : '—'}  经营现金流/净利润=${sg.ocf_to_profit != null ? sg.ocf_to_profit + 'x' : '—'}  资本开支/营收=${sg.capex_to_revenue != null ? sg.capex_to_revenue + '%' : '—'}  净利增速=${sg.profit_growth != null ? sg.profit_growth + '%' : '—'}`);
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
        const msg = res.notConfigured ? '待补充（LLM 未配置）' : '待补充（生成失败）';
        for (let i = 1; i <= 6; i++) {
          const el = document.getElementById('sg-narr-' + i);
          if (el) { el.className = 'sg-pending'; el.textContent = msg; }
        }
        if (extra) {
          if (res.notConfigured) {
            extra.innerHTML = `<div class="sg-note">💡 定性叙述（能力圈/护城河/镜子测试/大师金句）需后端配置 LLM_API_KEY 后由 LLM 运行时生成；当前仅展示数据驱动的六关打分。</div>`;
          } else {
            extra.innerHTML = `<div class="sg-note">定性叙述生成失败：${(res.error || '未知错误')}</div>`;
          }
        }
        return;
      }
      const parsed = parseLLMJson(res.text);
      if (parsed) sgNarrCache.set(s.symbol, parsed);
      applyNarratives(parsed, token);
    })
    .catch(err => {
      if (token !== sgNarrToken) return;
      for (let i = 1; i <= 6; i++) {
        const el = document.getElementById('sg-narr-' + i);
        if (el) { el.className = 'sg-pending'; el.textContent = '待补充（网络错误）'; }
      }
    });
}

function applyNarratives(obj, token) {
  if (token !== sgNarrToken) return;
  const map = { 1: 'g1', 2: 'g2', 3: 'g3', 4: 'g4', 5: 'g5', 6: 'g6' };
  for (let i = 1; i <= 6; i++) {
    const el = document.getElementById('sg-narr-' + i);
    const txt = obj ? obj[map[i]] : null;
    if (el) {
      if (txt) { el.className = 'sg-llm'; el.textContent = txt; }
      else { el.className = 'sg-pending'; el.textContent = '待补充'; }
    }
  }
  const extra = document.getElementById('sg-extra');
  if (!extra) return;
  let html = '';
  if (obj && obj.master_quote) {
    const author = obj.quote_author || '';
    html += `<div class="sg-quote">“${obj.master_quote}”<span class="sg-quote-author">— ${author}</span></div>`;
  }
  extra.innerHTML = html;
}
