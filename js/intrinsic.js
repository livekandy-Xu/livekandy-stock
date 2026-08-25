// ============= INTRINSIC VALUE (6 Masters + Composite) =============

// ---------- ROE 单一口径收口（T04 · 方案 3.4 / 痛点 A） ----------
// 本文件原有两处各自推算 ROE（estimateGrowthRate 的 Priority-2、PB-ROE 模型），
// 与 research2.js 的 r2Roe 并存 → 同一个股会出现两个 ROE 值。现全部改走 L2 的
// hxDerive(hxFacts(symbol),'roe')：优先真实年报 ROE（ROE_HISTORY 东财口径），
// 无年报数据才回退 PB/PE 代理值（低置信）。
// ⚠️ 惰性取数：只在计算函数内部调用 hxFacts，绝不在脚本加载时执行。
// 返回 { value:number|null, source:object|null, available:boolean, isReal:boolean }
function ivRoe(s) {
  const sym = (s && s.symbol) ? String(s.symbol) : '';
  if (sym && typeof hxFacts === 'function' && typeof hxDerive === 'function') {
    let facts = null;
    try { facts = hxFacts(sym); } catch (e) { facts = null; }
    if (facts) {
      const d = hxDerive(facts, 'roe');
      if (d && d.value != null && isFinite(d.value)) {
        return {
          value: d.value,
          source: d.source || null,
          available: true,
          isReal: !!(d.source && d.source.type === 'financial_report')
        };
      }
    }
  }
  // 降级链（L0/L2 缺席或个股无 ROE 历史与 PB/PE 时）：沿用改造前的 PB/PE 代理口径，行为不变
  const pb = Number(s && s.pb);
  const pe = Number(s && s.pe_ttm);
  if (isFinite(pb) && isFinite(pe) && pb > 0 && pe > 0) {
    return { value: pb / pe * 100, source: null, available: true, isReal: false };
  }
  return { value: null, source: null, available: false, isReal: false };
}

// ROE 口径的中文短标（写进 reasoning / params 纯文本，供无 provenance 的消费方阅读）
function ivRoeCaliber(u) {
  if (!u || !u.available) return '';
  return u.isReal ? '真实年报口径' : 'PB/PE推算';
}

// ROE 口径的来源 chip（provenance）。L1 缺席、开关关闭或无 source 时返回空串。
// 注意：仅用于 updateIntrinsicValue 的「参数」列（该列按原样注入 HTML）；
// updateReportValuation 会对 params 做 escapeHTML，但其只渲染 DCF/PSR/折现率三卡，不含 PB-ROE。
function ivRoeProvTag(u) {
  if (!u || !u.source || typeof hxProvTag !== 'function') return '';
  const tag = hxProvTag(u.source, { prefix: 'ROE来源：' });
  return tag ? ' ' + tag : '';
}

function estimateGrowthRate(s) {
  // Priority 1: Financial data (annual_financials profit growth)
  const fin = s.annual_financials || {};
  const years = Object.keys(fin).map(Number).sort();
  
  if (years.length >= 2) {
    // Use CAGR of profit over last 3 years, annualized
    const recent = years.slice(-3);
    if (recent.length >= 2) {
      const profitGrowth = (Math.pow(fin[recent[recent.length-1]].profit / fin[recent[0]].profit, 1/(recent.length-1)) - 1) * 100;
      const revenueGrowth = fin[recent[0]].revenue > 0 ? (Math.pow(fin[recent[recent.length-1]].revenue / fin[recent[0]].revenue, 1/(recent.length-1)) - 1) * 100 : 0;
      
      // Blend profit and revenue growth, cap at reasonable range
      const blended = (profitGrowth * 0.6 + revenueGrowth * 0.4);
      return Math.max(-10, Math.min(blended, 30));
    }
  }
  
  // Priority 2: ROE × retention ratio
  // ROE 走 ivRoe → hxDerive 单一口径（真实年报优先，无年报才回退 PB/PE 代理），
  // 不再在此处二次推算，避免与 PB-ROE 模型 / research2 出现第三个 ROE 值。
  const roeU = ivRoe(s);
  if (roeU.available && roeU.value > 0) {
    const roe = roeU.value;
    const payoutRatio = s.dps_ttm > 0 && s.eps_ttm > 0 ? s.dps_ttm / s.eps_ttm : 0.3;
    const rr = (1 - payoutRatio);
    const impliedGrowth = roe * rr;
    if (impliedGrowth > 0 && impliedGrowth < 30) return impliedGrowth;
  }
  
  // Priority 3: Dividend growth (legacy fallback)
  const annualDivs = s.annual_dividends || {};
  const divYears = Object.keys(annualDivs).filter(y => parseInt(y) >= 2022).sort();
  if (divYears.length >= 2) {
    const recentDps = divYears.map(y => annualDivs[y]);
    const divGrowth = (recentDps[recentDps.length-1] / recentDps[0] - 1) / (divYears.length - 1) * 100;
    return Math.max(3, Math.min(divGrowth * 1.2, 20));
  }
  
  return 8; // Default
}

function getCapexRatio(s) {
  const code = s.code || '';
  const name = s.name || '';
  // Financial/Insurance
  if (['601318', '600036', '601398', '601939', '002027'].some(x => code === x)) return 0.02;
  // Light-asset / tech / internet
  if (['300033'].some(x => code === x) || name.includes('同花顺') || name.includes('三七') || name.includes('分众')) return 0.05;
  // Heavy manufacturing / auto
  if (['002594', '600104'].some(x => code === x) || name.includes('比亚迪') || name.includes('汽车')) return 0.12;
  // Pharma / biotech (medium-high capex for R&D)
  if (['603259', '600276'].some(x => code === x) || name.includes('药明') || name.includes('恒瑞')) return 0.08;
  // Default: general manufacturing
  return 0.08;
}

// 构造方法的常显说明（逻辑 + 适用情景），供「大师视角」表格与「基于当前财报估值」卡片展示。
// 说明为开发者静态写入（无用户输入），不 escape。
function buildExplain(logic, bestFor) {
  return '📖 方法逻辑：' + logic + '。｜ 适用情景：' + bestFor + '。';
}

function calcIntrinsicValues(s) {
  // 防御：自选/自定义股未拉取完整财报时 eps_ttm/dps_ttm/pe_ttm 可能为 undefined，
  // 直接 .toFixed 会抛错 → 基本面评估卡整体崩溃。回落 0 仅影响「未接入」股的估值占位，不改正常股行为。
  const eps = (s.eps_ttm != null && isFinite(s.eps_ttm)) ? s.eps_ttm : 0;
  const dps = (s.dps_ttm != null && isFinite(s.dps_ttm)) ? s.dps_ttm : 0;
  const curr = (s.current_price != null && isFinite(s.current_price)) ? s.current_price : 0;
  const pe = (s.pe_ttm != null && isFinite(s.pe_ttm)) ? s.pe_ttm : 0;
  const pb = s.pb || 0;
  const bvps = pb > 0 ? curr / pb : 0;
  const hasFinancials = !!(s.annual_financials && Object.keys(s.annual_financials).length >= 1);
  
  const epsGrowth = estimateGrowthRate(s);
  const growthSource = hasFinancials ? '（基于财报利润/营收CAGR）' : (s.annual_dividends && Object.keys(s.annual_dividends).length >= 2 ? '（基于分红增长率）' : '（默认8%）');
  const isLowDiv = (s.dividend_yield || 0) < 1;
  
  const results = [];
  
  // 1. Graham: V = EPS × (8.5 + 2g) × Y / 4.4
  const grahamY = 4.0; // AAA corporate bond yield approximation
  const grahamPE = 8.5 + 2 * epsGrowth;
  const grahamIV = eps * grahamPE * grahamY / 4.4;
  const grahamDevPct = curr > 0 ? (grahamIV - curr) / curr * 100 : 0;
  const grahamVerdict = getIVJudge(grahamDevPct);
  results.push({
    name: '格雷厄姆',
    iv: grahamIV,
    devPct: grahamDevPct,
    verdict: grahamVerdict,
    params: '合理PE=' + grahamPE.toFixed(1) + ', g=' + epsGrowth.toFixed(1) + '%' + growthSource,
    reasoning: s.name + 'EPS=' + s.currency + eps.toFixed(2) + '，增长率' + epsGrowth.toFixed(1) + '%' + growthSource + '。格雷厄姆基准PE=8.5+2g=' + grahamPE.toFixed(1) + '倍，以' + grahamY + '%债息折现，内在价值' + s.currency + grahamIV.toFixed(2) + '。',
    explain: buildExplain(
      '给盈利一个随增长抬升的"安全PE"（基准 8.5+2g 倍），再按当前债息(' + grahamY.toFixed(1) + '%)相对历史 4.4% 基准折现，属于防御型估值',
      '盈利稳定、可预测性强的成熟蓝筹；对高成长、周期或亏损股会明显失真'
    )
  });
  
  // 2. Lynch PEG
  const lynchPE = epsGrowth;
  const lynchIV = eps * lynchPE;
  const lynchPEG = pe > 0 && epsGrowth > 0 ? pe / epsGrowth : 999;
  const lynchVerdict = lynchPEG < 0.5 ? {text: '严重低估', cls: 'judge-negative'} :
                       lynchPEG < 1 ? {text: '低估', cls: 'judge-negative'} :
                       lynchPEG < 1.5 ? {text: '合理估值', cls: 'judge-close'} :
                       {text: '高估', cls: 'judge-positive'};
  const lynchDevPct = curr > 0 ? (lynchIV - curr) / curr * 100 : 0;
  results.push({
    name: '林奇PEG',
    iv: lynchIV,
    devPct: lynchDevPct,
    verdict: lynchVerdict,
    params: 'PEG=' + lynchPEG.toFixed(2) + ', 合理PE=' + lynchPE.toFixed(1),
    reasoning: s.name + 'PE=' + pe.toFixed(2) + '，增长' + epsGrowth.toFixed(1) + '%，PEG=' + lynchPEG.toFixed(2) + '。林奇规则：PEG<1=低估，≈1=合理。合理PE=g=' + lynchPE.toFixed(1) + '倍，对应' + s.currency + lynchIV.toFixed(2) + '。',
    explain: buildExplain(
      '把估值倍数(PE)与盈利增速(g)挂钩，用 PEG=PE/g 判断成长股"贵不贵"',
      '盈利正增长、增速清晰可见的成长股；g 为负或接近 0 时 PEG 失效'
    )
  });
  
  // 3. DDM (skip if low dividend)
  if (isLowDiv) {
    results.push({
      name: 'DDM股息折现',
      iv: 0,
      devPct: 0,
      verdict: {text: '不适用', cls: 'judge-invalid'},
      params: '股息率<1%，DDM不适用',
      reasoning: s.name + '股息率仅' + (s.dividend_yield||0).toFixed(2) + '%，DDM模型依赖稳定分红，低分红股票使用DDM无意义，已跳过。',
      explain: buildExplain(
        '股息永续增长模型 V=DPS/(r−g)，r=10%、g=0.7×增长率，将稳定分红折现（当前股息率<1%，不适用）',
        '高分红、分红稳定且增长温和的成熟公司（银行、公用事业、消费龙头）；股息率<1% 的低分红股不适用'
      )
    });
  } else {
    const ddmR = 10;
    const ddmG = epsGrowth * 0.7;
    const ddmIV = ddmR > ddmG ? dps / ((ddmR - ddmG) / 100) : 0;
    const ddmDevPct = ddmIV > 0 && curr > 0 ? (ddmIV - curr) / curr * 100 : 0;
    const ddmVerdict = ddmIV > 0 ? getIVJudge(ddmDevPct) : {text: 'N/A(增长过快)', cls: 'judge-invalid'};
    results.push({
      name: 'DDM股息折现',
      iv: ddmIV,
      devPct: ddmDevPct,
      verdict: ddmVerdict,
      params: 'DPS=' + dps.toFixed(2) + ', r=10%, g=' + ddmG.toFixed(1) + '%',
      reasoning: s.name + '每股分红' + s.currency + dps.toFixed(2) + '，要求回报10%，股息增长' + ddmG.toFixed(1) + '%，DDM内在价值' + s.currency + (ddmIV > 0 ? ddmIV.toFixed(2) : '无法计算(增长过快)') + '。',
      explain: buildExplain(
        '股息永续增长模型 V=DPS/(r−g)，r=10%、g=0.7×增长率，将稳定分红折现',
        '高分红、分红稳定且增长温和的成熟公司（银行、公用事业、消费龙头）；股息率<1% 的低分红股不适用'
      )
    });
  }
  
  // 4. DCF: 10-year EPS + terminal
  const dcfR = 10;
  const dcfG = epsGrowth;
  const dcfTG = 2.0; // Lower terminal growth for China maturing economy
  const dcfN = 10;
  let dcfCF = 0;
  for (let t = 1; t <= dcfN; t++) {
    dcfCF += eps * Math.pow(1 + dcfG/100, t) / Math.pow(1 + dcfR/100, t);
  }
  const terminalValue = eps * Math.pow(1 + dcfG/100, dcfN) * (1 + dcfTG/100) / ((dcfR - dcfTG)/100);
  const dcfIV = dcfCF + terminalValue / Math.pow(1 + dcfR/100, dcfN);
  const dcfDevPct = curr > 0 ? (dcfIV - curr) / curr * 100 : 0;
  const dcfVerdict = getIVJudge(dcfDevPct);
  results.push({
    name: 'DCF折现',
    iv: dcfIV,
    devPct: dcfDevPct,
    verdict: dcfVerdict,
    params: 'WACC=10%, g=' + dcfG.toFixed(1) + '%, 终值g=2%',
    reasoning: s.name + 'EPS=' + s.currency + eps.toFixed(2) + '，增长率' + dcfG.toFixed(1) + '%预测10年，WACC=10%折现。10年后永续增长2%。内在价值' + s.currency + dcfIV.toFixed(2) + '。',
    explain: buildExplain(
      '未来自由现金流折现：10 年 EPS 按 WACC=10% 折现，再加 2% 永续终值',
      '现金流可预测、生命周期长、增长可见的公司；对 g 假设高度敏感，周期/早期公司误差大'
    )
  });
  
  // 5. Buffett Owner Earnings
  const capexRatio = getCapexRatio(s);
  const ownerEarnings = eps * (1 - capexRatio);
  const buffettR = 10;
  const buffettG = epsGrowth * 0.8;
  const buffettIV = buffettR > buffettG ? ownerEarnings * (1 + buffettG/100) / ((buffettR - buffettG)/100) : 0;
  const buffettDevPct = buffettIV > 0 && curr > 0 ? (buffettIV - curr) / curr * 100 : 0;
  const buffettVerdict = buffettIV > 0 ? getIVJudge(buffettDevPct) : {text: 'N/A(增长过快)', cls: 'judge-invalid'};
  const capexLabel = capexRatio <= 0.03 ? '轻资产(金融/互联网)' : capexRatio <= 0.06 ? '轻资产' : capexRatio <= 0.10 ? '制造业' : '重资产';
  results.push({
    name: '巴菲特OE',
    iv: buffettIV,
    devPct: buffettDevPct,
    verdict: buffettVerdict,
    params: 'OE=' + ownerEarnings.toFixed(2) + ', capex=' + (capexRatio*100).toFixed(0) + '%(' + capexLabel + ')',
    reasoning: s.name + 'EPS=' + s.currency + eps.toFixed(2) + '，扣除' + (capexRatio*100).toFixed(0) + '%资本支出(' + capexLabel + ')，所有者收益=' + s.currency + ownerEarnings.toFixed(2) + '。永续折现内在价值' + s.currency + (buffettIV > 0 ? buffettIV.toFixed(2) : 'N/A(增长过快)') + '。',
    explain: buildExplain(
      '在盈利中扣除维持性资本支出（按行业 capex 比率），得到"所有者真正能拿到的钱"再永续折现 V=OE×(1+g)/(r−g)，g=0.8×增长率、r=10%',
      '资本支出结构清晰、轻到中资产、自由现金流质量高的公司；重资产/capex 难估的需谨慎'
    )
  });
  
  // 6. PB-ROE (new): V = BVPS * (ROE/r)^2
  // ROE 口径收口到 ivRoe → hxDerive（真实年报优先 → PB/PE 代理兜底），与「深入商业分析 / 六关」同源。
  // ⚠️ 口径修正提示：改用真实年报 ROE 后，本模型 IV 与「综合估值(中位数)」会较旧代理口径发生变化，属预期内。
  const pbRoeU = ivRoe(s);
  const pbRoeROE = (pbRoeU.available && pbRoeU.value > 0) ? pbRoeU.value : 0;
  const pbRoeCaliber = ivRoeCaliber(pbRoeU);
  const pbRoeR = 10;
  const pbRoeIV = pbRoeROE > 0 ? bvps * Math.pow(pbRoeROE / pbRoeR, 2) : 0;
  const pbRoeDevPct = pbRoeIV > 0 && curr > 0 ? (pbRoeIV - curr) / curr * 100 : 0;
  const pbRoeVerdict = pbRoeIV > 0 ? getIVJudge(pbRoeDevPct) : {text: 'N/A', cls: 'judge-invalid'};
  results.push({
    name: 'PB-ROE模型',
    iv: pbRoeIV,
    devPct: pbRoeDevPct,
    verdict: pbRoeVerdict,
    params: 'ROE≈' + pbRoeROE.toFixed(1) + '%' + (pbRoeCaliber ? '（' + pbRoeCaliber + '）' : '') +
      ', PB=' + pb.toFixed(2) + ivRoeProvTag(pbRoeU),
    reasoning: s.name + 'ROE≈' + pbRoeROE.toFixed(1) + '%（' + (pbRoeCaliber || 'ROE不可用') + '），BVPS=' + s.currency + bvps.toFixed(2) + '。PB-ROE: V=BVPS×(ROE/r)²，适合金融和稳定ROE公司。内在价值' + s.currency + (pbRoeIV > 0 ? pbRoeIV.toFixed(2) : 'N/A') + '。' +
      (pbRoeU.isReal ? 'ROE 已统一为真实年报口径（东财 ROE_HISTORY），与旧版 PB/PE 代理推算不同，估值结果随之变化。' : ''),
    explain: buildExplain(
      '用 ROE 与要求回报的关系给账面净值一个合理倍数 V=BVPS×(ROE/r)²，r=10%；ROE 全站单一口径：真实年报优先，缺年报才用 PB/PE 代理',
      '金融（银行/保险）、ROE 稳定可预测的公司；ROE 波动大或为负时失效'
    )
  });

  // 7. PSR 市销率（稳态 P/S 估值，对低利润/高营收公司尤为有用）
  //    合理 P/S（g≈0 稳态）= 净利率 / 要求回报；IV = 合理PS × 营收每股。
  //    营收每股(元) = 年报营收(亿) / 总股本(亿股)，与现价同币种（A股¥ / 港股HK$），单位自然约去。
  const fin = s.annual_financials || {};
  const _psYears = Object.keys(fin).map(Number).sort();
  const _psLast = _psYears.length ? fin[_psYears[_psYears.length - 1]] : null;
  const _psRev = (_psLast && _psLast.revenue > 0) ? _psLast.revenue : null;
  const _psProfit = _psLast ? (_psLast.profit || 0) : 0;
  if (!_psRev || !(s.total_shares_yi > 0)) {
    results.push({
      name: '市销率PSR',
      iv: 0, devPct: 0,
      verdict: { text: '不适用', cls: 'judge-invalid' },
      params: '缺年报营收或总股本',
      reasoning: s.name + '缺少可用的年报营收或总股本数据，PSR（市销率）估值无法计算，已跳过。',
      explain: buildExplain(
        '对尚无利润但营收扎实的公司用营收口径估值：合理 P/S=净利率/要求回报(封顶15)，IV=合理PS×营收/股（当前缺营收或总股本，不适用）',
        '早期成长/互联网/高营收低利润公司；净利率≤0 不适用'
      )
    });
  } else {
    const _revPerShare = _psRev / s.total_shares_yi;            // 元/股
    const _curPS = curr > 0 ? curr / _revPerShare : 0;
    const _netMargin = _psProfit > 0 ? _psProfit / _psRev : 0;  // 净利率（小数）
    const _rPSR = 0.10;                                         // 要求回报 10%
    const _fairPS = _netMargin > 0 ? Math.min(_netMargin / _rPSR, 15) : 0;
    const _psrIV = _fairPS * _revPerShare;
    const _psrDevPct = _psrIV > 0 && curr > 0 ? (_psrIV - curr) / curr * 100 : 0;
    const _psrVerdict = _psrIV > 0 ? getIVJudge(_psrDevPct) : { text: '不适用', cls: 'judge-invalid' };
    results.push({
      name: '市销率PSR',
      iv: _psrIV, devPct: _psrDevPct, verdict: _psrVerdict,
      params: '当前PS=' + _curPS.toFixed(2) + '倍, 净利率=' + (_netMargin * 100).toFixed(1) + '%, 合理PS=' + _fairPS.toFixed(2) + '倍',
      reasoning: s.name + '最新年报营收' + s.currency + _psRev.toFixed(0) + '亿，总股本' + s.total_shares_yi.toFixed(2) + '亿股，营收/股=' + s.currency + _revPerShare.toFixed(2) +
        '。当前市销率 PS=' + _curPS.toFixed(2) + '倍。按稳态模型（净利率/要求回报10%，封顶15倍）合理 PS=' + _fairPS.toFixed(2) + '倍，' +
        '对应内在价值' + s.currency + (_psrIV > 0 ? _psrIV.toFixed(2) : '不适用(净利率≤0)') + '。PSR 对早期成长/互联网等低利润高营收公司尤其有参考意义；净利率为负时 PSR 估值无意义，已跳过。',
      explain: buildExplain(
        '对尚无利润但营收扎实的公司用营收口径估值：合理 P/S=净利率/要求回报(封顶15)，IV=合理PS×营收/股',
        '早期成长/互联网/高营收低利润公司；净利率≤0 不适用'
      )
    });
  }

  // 8. 折现率估值（永续年金，g=0）：V = 每股自由现金流 / 折现率
  //    与 DCF折现(g=epsGrowth, 终值g=2%) / 巴菲特OE(g=epsGrowth*0.8) 的区别：本模型零增长，是"折现率法"最朴素保守的形态。
  const _drFCF = eps * (1 - capexRatio);   // 每股自由现金流（与巴菲特OE同口径：扣除资本支出）
  const _drR = 0.10;                       // 折现率 = 要求回报 10%
  if (_drFCF <= 0) {
    results.push({
      name: '折现率估值',
      iv: 0, devPct: 0,
      verdict: { text: '不适用', cls: 'judge-invalid' },
      params: 'EPS≤0 或自由现金流≤0',
      reasoning: s.name + 'EPS=' + s.currency + eps.toFixed(2) + '，扣除资本支出后每股自由现金流≤0，折现率(永续年金)估值无意义，已跳过。',
      explain: buildExplain(
        '最保守的零增长永续年金：V=每股自由现金流÷折现率(10%, g=0)（当前自由现金流≤0，不适用）',
        '极度稳健、现金流确定、几乎无增长的成熟企业，作为价值下限参考'
      )
    });
  } else {
    const _drIV = _drFCF / _drR;
    const _drDevPct = curr > 0 ? (_drIV - curr) / curr * 100 : 0;
    const _drVerdict = getIVJudge(_drDevPct);
    results.push({
      name: '折现率估值',
      iv: _drIV, devPct: _drDevPct, verdict: _drVerdict,
      params: '每股FCF=' + _drFCF.toFixed(2) + ', 折现率=' + (_drR*100).toFixed(0) + '%(g=0)',
      reasoning: s.name + '每股自由现金流(扣' + (capexRatio*100).toFixed(0) + '%资本支出)=' + s.currency + _drFCF.toFixed(2) +
        '。折现率估值（永续年金·零增长）：内在价值=每股自由现金流÷要求回报(10%)=' + s.currency + _drIV.toFixed(2) +
        '。与 DCF/巴菲特OE 的区别：本模型不假设增长（g=0），是折现率法最保守的形态，适合稳定现金流成熟企业。',
      explain: buildExplain(
        '最保守的零增长永续年金：V=每股自由现金流÷折现率(10%, g=0)',
        '极度稳健、现金流确定、几乎无增长的成熟企业，作为价值下限参考'
      )
    });
  }

  // Composite: median of valid valuations
  const validIVs = results.filter(r => r.iv > 0).map(r => r.iv);
  if (validIVs.length >= 2) {
    validIVs.sort((a,b) => a - b);
    const medianIV = validIVs.length % 2 === 1 ? validIVs[Math.floor(validIVs.length/2)] : (validIVs[validIVs.length/2-1] + validIVs[validIVs.length/2]) / 2;
    const compDevPct = curr > 0 ? (medianIV - curr) / curr * 100 : 0;
    results.push({
      name: '综合估值(中位数)',
      iv: medianIV,
      devPct: compDevPct,
      verdict: getIVJudge(compDevPct),
      params: '有效模型' + validIVs.length + '个, g=' + epsGrowth.toFixed(1) + '%' + growthSource,
      reasoning: s.name + '综合估值取' + validIVs.length + '个有效模型的中位数=' + s.currency + medianIV.toFixed(2) + '。各模型权重均等，排除IV=0的无效模型（如DDM用于低分红股）。',
      explain: buildExplain(
        '非独立方法，取各有效估值模型（IV>0）的中位数作为综合估计',
        '它是以上各独立模型的汇总，不是独立估值方法，用于交叉验证、降低单一模型偏差'
      )
    });
  }
  
  return results;
}

function updateIntrinsicValue(s) {
  const results = calcIntrinsicValues(s);
  const curr = s.current_price;
  
  const el = document.getElementById('intrinsicValueBox');
  el.innerHTML = `
    <div class="section-title">大师视角：内在价值测算</div>
    <table class="iv-table">
      <thead>
        <tr>
          <th>方法</th>
          <th>判断</th>
          <th class="num">内在价值</th>
          <th class="num">偏离现价</th>
          <th>参数</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        ${results.map((r, idx) => {
          const devSign = r.devPct >= 0 ? '+' : '';
          const devCls = r.devPct > 0 ? 'up' : r.devPct < 0 ? 'down' : 'flat';
          const isComposite = r.name.indexOf('综合估值') >= 0;
          const rowStyle = isComposite ? 'background:#e8f5e9;border-top:2px solid #27ae60' : '';
          const rowClass = isComposite ? ' iv-composite-row' : '';
          return `
            <tr class="${rowClass}" style="${rowStyle}">
              <td style="font-weight:600">${r.name}</td>
              <td><span class="iv-verdict ${r.verdict.cls}">${r.verdict.text}</span></td>
              <td class="num">${s.currency}${r.iv.toFixed(2)}</td>
              <td class="num ${devCls}">${devSign}${r.devPct.toFixed(2)}%</td>
              <td style="font-size:11px;color:#888">${r.params}</td>
              <td><button class="iv-expand-btn" onclick="toggleIVReasoning(${idx})">▶理由</button></td>
            </tr>
            <tr class="iv-reasoning-row" id="ivReasoning${idx}">
              <td colspan="6"><div class="iv-reasoning">${r.reasoning}</div></td>
            </tr>
            <tr class="iv-method-note-row">
              <td colspan="6"><div class="iv-method-note">${r.explain}</div></td>
            </tr>
          `;
        }).join('')}
      </tbody>
    </table>
    <div class="note">正数(红)=内在价值高于现价(低估)，负数(绿)=内在价值低于现价(高估)。增长率优先使用财报利润/营收CAGR，辅以ROE留存率或分红增长率。综合估值取各有效模型的中位数。估值仅供参考，请结合基本面分析。</div>
  `;
}

// ============= 投资要素 5 年数据对比（巴菲特6要素）=============
// 6 项指标 × 近5年：ROIC>15% / 净利率>10% / 债务倍数<3 / 营收增长率>7% / 利润增长率>9% / FCF转换率>90%
// 数据源：QUARTERLY_FINANCIALS 的 Q4 记录（YTD=全年值）+ ROE_HISTORY（年度 ROE）。
// 诚实标注：ROIC 为近似（ROE×(1-资产负债率)）；债务倍数缺净债务历史→GAP"—"。
function renderInvestmentFactorsCard(s) {
  if (!s || !s.symbol) return '';
  var qf = (typeof QUARTERLY_FINANCIALS !== 'undefined' && QUARTERLY_FINANCIALS && QUARTERLY_FINANCIALS.bySymbol)
    ? QUARTERLY_FINANCIALS.bySymbol[s.symbol] : null;
  if (!qf || !qf.length) {
    return '<div class="panel-card" id="investmentFactors"><div class="panel-card-title">投资要素 · 5年数据对比</div>' +
      '<div class="placeholder-empty">季度财报数据缺失（运行 fetch_cash_flow.py 生成 quarterly_financials.js 后可展示）</div></div>';
  }
  // Q4 记录 = 全年值（YTD 累计），取近5年
  var q4s = qf.filter(function (q) { return String(q.period).endsWith('1231'); })
    .sort(function (a, b) { return String(a.period) < String(b.period) ? -1 : 1; })
    .slice(-5);
  if (q4s.length < 2) {
    return '<div class="panel-card" id="investmentFactors"><div class="panel-card-title">投资要素 · 5年数据对比</div>' +
      '<div class="placeholder-empty">年度数据不足（需≥2个年报周期），当前仅 ' + q4s.length + ' 期</div></div>';
  }

  // ROE 历史 → 按年映射（ROIC 近似用）
  var roeByYear = {};
  if (typeof ROE_HISTORY !== 'undefined' && ROE_HISTORY && ROE_HISTORY.bySymbol && ROE_HISTORY.bySymbol[s.symbol]) {
    ROE_HISTORY.bySymbol[s.symbol].forEach(function (r) { roeByYear[r.year] = r.roe; });
  }

  var years = q4s.map(function (q) { return parseInt(String(q.period).slice(0, 4), 10); });

  // 逐年计算 6 项指标
  function fmt(v, decimals) {
    if (v == null || !isFinite(v)) return '—';
    return Number(v).toFixed(decimals != null ? decimals : 2);
  }
  function badge(passed) {
    return passed === true ? '<span class="ivf-pass">✓</span>'
      : (passed === false ? '<span class="ivf-fail">✗</span>' : '<span class="ivf-na">—</span>');
  }

  // 指标定义：{ key, label, formula, threshold, op, unit, compute(q4, year) → {val, pass, note} }
  var metrics = [
    {
      key: 'roic', label: 'ROIC', formula: 'NOPAT ÷ 投入资本（近似：ROE×(1−资产负债率)）',
      threshold: '15%', op: '>',
      compute: function (q, year) {
        var roe = roeByYear[year];
        var alr = q.asset_liab_ratio;
        if (roe == null || alr == null) return { val: null, pass: null, note: '缺ROE或资产负债率' };
        var roic = roe * (1 - alr / 100);
        return { val: roic, pass: roic > 15, note: '近似值（ROE ' + roe.toFixed(1) + '% × (1−' + alr.toFixed(0) + '%))' };
      }
    },
    {
      key: 'netMargin', label: '净利率', formula: '净利润 ÷ 营业收入',
      threshold: '10%', op: '>',
      compute: function (q) {
        var np = q.net_profit_yi, rev = q.revenue_yi;
        if (np == null || rev == null || rev <= 0) return { val: null, pass: null };
        var m = np / rev * 100;
        return { val: m, pass: m > 10 };
      }
    },
    {
      key: 'debtMult', label: '债务倍数', formula: '净债务 ÷ 年自由现金流',
      threshold: '3', op: '<',
      compute: function (q) {
        // 缺净债务历史（有息负债−现金），诚实 GAP
        return { val: null, pass: null, note: '缺净债务历史' };
      }
    },
    {
      key: 'revGrowth', label: '营收增长率', formula: '(本年营收 − 上年营收) ÷ 上年营收',
      threshold: '7%', op: '>',
      compute: function (q) {
        var g = q.yoy_revenue;
        if (g == null) return { val: null, pass: null };
        return { val: g, pass: g > 7 };
      }
    },
    {
      key: 'profitGrowth', label: '利润增长率', formula: '(本期利润 − 上期利润) ÷ 上期利润',
      threshold: '9%', op: '>',
      compute: function (q) {
        var g = q.yoy_profit;
        if (g == null) return { val: null, pass: null };
        return { val: g, pass: g > 9 };
      }
    },
    {
      key: 'fcfConv', label: 'FCF转换率', formula: '自由现金流 ÷ 净利润',
      threshold: '90%', op: '>',
      compute: function (q) {
        var fcf = q.free_cash_flow_yi, np = q.net_profit_yi;
        if (fcf == null || np == null || np <= 0) return { val: null, pass: null };
        var r = fcf / np * 100;
        return { val: r, pass: r > 90 };
      }
    },
  ];

  // 表头：指标名 + 各年份
  var head = '<tr><th class="ivf-th-label">指标</th><th class="ivf-th-formula">公式 / 阈值</th>';
  years.forEach(function (y) { head += '<th class="ivf-th-yr">' + y + '</th>'; });
  head += '</tr>';

  // 指标行
  var rows = metrics.map(function (m) {
    var cells = q4s.map(function (q) {
      var y = parseInt(String(q.period).slice(0, 4), 10);
      var r = m.compute(q, y);
      var cls = r.pass === true ? 'ivf-cell-pass' : (r.pass === false ? 'ivf-cell-fail' : 'ivf-cell-na');
      var valTxt = m.key === 'debtMult' ? '—' : fmt(r.val, m.key === 'debtMult' ? 1 : 2);
      var unit = m.key === 'debtMult' ? '' : (m.key === 'fcfConv' ? '%' : (m.key === 'debtMult' ? 'x' : '%'));
      return '<td class="ivf-cell ' + cls + '" data-tip="' + tipAttr((r.note || '') + (r.val != null ? ' ' + m.label + ' ' + fmt(r.val, 2) + unit : '')) + '">'
        + badge(r.pass) + ' ' + valTxt + (r.val != null ? '<span class="ivf-unit">' + unit + '</span>' : '')
        + '</td>';
    }).join('');
    return '<tr><td class="ivf-label">' + m.label + '</td>'
      + '<td class="ivf-formula" data-tip="' + tipAttr(m.formula) + '">' + m.op + m.threshold + '</td>'
      + cells + '</tr>';
  }).join('');

  // 统计达标数
  var passCount = 0, totalCells = 0;
  metrics.forEach(function (m) {
    q4s.forEach(function (q) {
      var y = parseInt(String(q.period).slice(0, 4), 10);
      var r = m.compute(q, y);
      if (r.pass === true) passCount++;
      if (r.pass !== null) totalCells++;
    });
  });
  var passRate = totalCells > 0 ? Math.round(passCount / totalCells * 100) : 0;

  var note = '<div class="note">'
    + '<b>数据源</b>：QUARTERLY_FINANCIALS Q4 记录（YTD=全年值，真实抓取）+ ROE_HISTORY（年度 ROE，东财口径）。'
    + '<b>ROIC</b> 为近似值（ROE×(1−资产负债率)），因缺投入资本历史；<b>债务倍数</b> 缺净债务历史标"—"（诚实 GAP）。'
    + '近 ' + years.length + ' 年（' + years[0] + '–' + years[years.length - 1] + '）达标率 <b>' + passRate + '%</b>（' + passCount + '/' + totalCells + ' 项达标）。'
    + '阈值：ROIC>15% / 净利率>10% / 债务倍数<3 / 营收增长率>7% / 利润增长率>9% / FCF转换率>90%。</div>';

  return '<div class="panel-card" id="investmentFactors">' +
    '<div class="panel-card-title">投资要素 · 5年数据对比 <span class="src-tag">真实·Q4年报值</span></div>' +
    '<div class="ivf-table-wrap"><table class="ivf-table"><thead>' + head + '</thead><tbody>' + rows + '</tbody></table></div>' +
    note +
    '</div>';
}

function toggleIVReasoning(idx) {
  const row = document.getElementById('ivReasoning' + idx);
  const btn = row.previousElementSibling.querySelector('.iv-expand-btn');
  if (row.classList.contains('show')) {
    row.classList.remove('show');
    btn.textContent = '▶理由';
  } else {
    row.classList.add('show');
    btn.textContent = '▼理由';
  }
}

// ============= 基于当前财报估值（折现法 DCF / 市销率 PSR / 折现率） =============
// 与「大师视角」汇总表的区别：本模块聚焦"基于当前财报"的两类估值——
//   ① 折现法估值(DCF)：10年EPS折现+永续终值（g=2%），WACC=10%
//   ② 市销率估值(PSR)：以最新年报营收/净利率推算合理P/S，再乘营收/股
//   ③ 折现率估值（保守形态）：每股自由现金流÷折现率(10%, g=0)
// 数据口径全部来自当前个股的 annual_financials / total_shares_yi / eps_ttm 等真实字段。
function updateReportValuation(s) {
  const el = document.getElementById('reportValuationBox');
  if (!el) return;
  const cur = s.currency || '¥';
  const results = calcIntrinsicValues(s);

  const pick = (name) => results.filter(r => r.name === name)[0];
  const dcf = pick('DCF折现');
  const psr = pick('市销率PSR');
  const dr  = pick('折现率估值');
  const cards = [dcf, dr, psr].filter(Boolean);

  // 当前财报输入摘要（明确"基于当前财报"）
  const fin = s.annual_financials || {};
  const years = Object.keys(fin).map(Number).sort();
  const lastYr = years.length ? years[years.length - 1] : null;
  const lastFin = lastYr != null ? fin[lastYr] : null;
  const g = estimateGrowthRate(s);
  const hasFin = !!(lastFin);
  const inputRows = [
    ['最新财报年度', lastYr != null ? lastYr + ' 年' : '—'],
    ['年度营收', lastFin && lastFin.revenue > 0 ? cur + lastFin.revenue.toFixed(0) + ' 亿' : '—'],
    ['年度净利润', lastFin && lastFin.profit != null ? cur + lastFin.profit.toFixed(0) + ' 亿' : '—'],
    ['EPS(TTM)', s.eps_ttm > 0 ? cur + s.eps_ttm.toFixed(2) : '—'],
    ['总股本', s.total_shares_yi > 0 ? s.total_shares_yi.toFixed(2) + ' 亿股' : '—'],
    ['增长率(g)', g.toFixed(1) + '%' + (hasFin ? '（财报CAGR）' : '（默认/其他口径）')],
    ['当前价', cur + s.current_price.toFixed(2)]
  ];
  const inputHTML = '<div class="rv-inputs">' + inputRows.map(function (r) {
    return '<div class="rv-input-row"><span class="rv-input-k">' + r[0] + '</span><span class="rv-input-v">' + r[1] + '</span></div>';
  }).join('') + '</div>';

  const cardHTML = cards.map(function (r) {
    const devSign = r.devPct >= 0 ? '+' : '';
    const devCls = r.devPct > 0 ? 'up' : r.devPct < 0 ? 'down' : 'flat';
    return '<div class="panel-card rv-card">' +
      '<div class="panel-card-title">' + escapeHTML(r.name) + '</div>' +
      '<div class="rv-val-row">' +
        '<div class="rv-val"><span class="rv-val-num">' + cur + (r.iv > 0 ? r.iv.toFixed(2) : '—') + '</span>' +
          '<span class="rv-val-sub">内在价值</span></div>' +
        '<div class="rv-val"><span class="rv-val-num ' + devCls + '">' + (r.iv > 0 ? (devSign + r.devPct.toFixed(1) + '%') : '不适用') + '</span>' +
          '<span class="rv-val-sub">偏离现价</span></div>' +
        '<div class="rv-verdict ' + (r.verdict.cls || '') + '">' + escapeHTML(r.verdict.text) + '</div>' +
      '</div>' +
      '<div class="cap-sub-label">' + escapeHTML(r.params) + '</div>' +
      '<div class="rv-reason">' + escapeHTML(r.reasoning) + '</div>' +
      '<div class="rv-method-note">' + escapeHTML(r.explain) + '</div>' +
    '</div>';
  }).join('');

  const finYears = years.length;
  const finInsufficient = (finYears > 0 && finYears < 5)
    ? dataNote('财报仅覆盖 <b>' + finYears + ' 年</b>（' + years[0] + '–' + years[finYears - 1] + '）。DCF/PSR 估值与增长率(g)均基于现有年数推算，样本偏少、结论仅供参考；完整估值建议至少 5 年财报。', 'warn')
    : '';

  el.innerHTML =
    '<div class="section-title">基于当前财报估值（折现法 / 市销率）</div>' +
    inputHTML +
    '<div class="rv-cards">' + (cardHTML || '<div class="placeholder-empty">暂无可计算的财报估值方法</div>') + '</div>' +
    finInsufficient +
    '<div class="note">本区块方法均基于当前个股财报/行情真实字段：<b>折现法估值(DCF)</b>按10年EPS折现+2%永续终值（WACC=10%）；<b>市销率估值(PSR)</b>以最新年报营收与净利率推算合理P/S再乘营收/股；<b>折现率估值</b>为每股自由现金流÷折现率(10%, g=0)的最保守形态。与上方「大师视角」汇总表同源计算，仅视角不同。估值仅供参考。</div>';
}

function toggleRVReasoning() { /* 占位：当前为常显文本，无需折叠 */ }

// ============= FOUR MASTERS INTRINSIC VALUE (AI伯克希尔 四大师框架) =============
// 四位大师（巴菲特/芒格/段永平/李录）各自推荐的内在价值与击球区。
// 融合来源：~/.workbuddy/skills/ai-berkshire/ 系列（investment-research / investment-checklist / earnings-review）。
// 注：本模块为基于可得财务数据的程序化启发式，非个性化研究。

// 生意质量分（0-100）：ROE + 净利率 + 增长 + 分红稳定性 + 轻资产
function getBusinessQuality(s) {
  const pe = s.pe_ttm || 0, pb = s.pb || 0, eps = s.eps_ttm || 0;
  const roe = (pe > 0 && pb > 0) ? pb / pe * 100 : 0;
  const fin = s.annual_financials || {};
  const years = Object.keys(fin).map(Number).sort();
  let netMargin = 0;
  if (years.length) {
    const last = fin[years[years.length - 1]];
    if (last && last.revenue > 0) netMargin = last.profit / last.revenue * 100;
  }
  const g = estimateGrowthRate(s);
  const capex = getCapexRatio(s);
  const divYears = Object.keys(s.annual_dividends || {}).map(Number);
  const paidYears = divYears.filter(y => (s.annual_dividends[y] || 0) > 0).length;

  const roeScore    = roe>=25?40: roe>=20?34: roe>=15?27: roe>=10?18: roe>=5?10:4;
  const marginScore = netMargin>=40?25: netMargin>=30?21: netMargin>=20?16: netMargin>=10?10: netMargin>=5?6:3;
  const growthScore = g>=20?20: g>=15?17: g>=10?13: g>=5?8: g>=0?4:1;
  const stabScore   = paidYears>=5?15: paidYears>=4?12: paidYears>=3?9: paidYears>=2?6:3;
  const assetScore  = capex<=0.03?10: capex<=0.06?7: capex<=0.10?4:2;
  const total = roeScore + marginScore + growthScore + stabScore + assetScore; // /110
  const qualityPct = Math.round(total / 110 * 100);
  return { roe, netMargin, g, capex, paidYears, qualityPct,
           comp: { roeScore, marginScore, growthScore, stabScore, assetScore } };
}

// 通用 DCF 内在价值（g 封顶 6%：价值投资视角下长期永续增长不可持续更高；terminalG 已确保 < r）
function dcfIV(eps, g, r, terminalG, years) {
  const gEff = Math.max(-10, Math.min(g, 6));
  const tG = Math.min(terminalG, r - 0.5);
  let cf = 0;
  for (let t = 1; t <= years; t++) cf += eps * Math.pow(1 + gEff/100, t) / Math.pow(1 + r/100, t);
  const tv = eps * Math.pow(1 + gEff/100, years) * (1 + tG/100) / ((r - tG)/100);
  return cf + tv / Math.pow(1 + r/100, years);
}

// 反向 DCF：给定价格反推隐含增长率（巴菲特式"当前股价隐含了什么增长预期"），此处不封顶以反映真实隐含增长
function reverseDCF(price, base, r, terminalG, years) {
  if (price <= 0 || base <= 0) return null;
  let lo = 0, hi = 40;
  const denom = (r - terminalG) / 100;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (denom <= 0) { hi = mid; continue; }
    let cf = 0;
    for (let t = 1; t <= years; t++) cf += base * Math.pow(1 + mid/100, t) / Math.pow(1 + r/100, t);
    const tv = base * Math.pow(1 + mid/100, years) * (1 + terminalG/100) / denom;
    const v = cf + tv / Math.pow(1 + r/100, years);
    if (v < price) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

// 李录式：行业是否处于"文明级范式转移"
function isParadigmIndustry(s) {
  const name = s.name || '';
  if (name.includes('比亚迪') || name.includes('阳光电源') || name.includes('宁德') || name.includes('隆基') || name.includes('亿纬'))
    return { boost: 2.5, horizon: 20, label: '新能源/电动化（文明级范式）' };
  if (['腾讯','阿里','美团','小米','网易','京东','快手'].some(n => name.includes(n)))
    return { boost: 2.0, horizon: 18, label: '互联网平台（范式红利）' };
  if (name.includes('同花顺') || name.includes('三七') || name.includes('海康') || name.includes('科大讯飞') || name.includes('恒生电子'))
    return { boost: 1.5, horizon: 15, label: '科技/AI（成长范式）' };
  return { boost: 0, horizon: 10, label: '成熟行业（稳定现金流）' };
}
