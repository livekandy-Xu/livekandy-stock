// ============= INTRINSIC VALUE (6 Masters + Composite) =============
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
  
  // Priority 2: ROE × retention ratio (if PB and PE available)
  if (s.pb > 0 && s.pe_ttm > 0) {
    const roe = s.pb / s.pe_ttm * 100; // approximate ROE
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

function calcIntrinsicValues(s) {
  const eps = s.eps_ttm;
  const dps = s.dps_ttm;
  const curr = s.current_price;
  const pe = s.pe_ttm;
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
    reasoning: s.name + 'EPS=' + s.currency + eps.toFixed(2) + '，增长率' + epsGrowth.toFixed(1) + '%' + growthSource + '。格雷厄姆基准PE=8.5+2g=' + grahamPE.toFixed(1) + '倍，以' + grahamY + '%债息折现，内在价值' + s.currency + grahamIV.toFixed(2) + '。'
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
    reasoning: s.name + 'PE=' + pe.toFixed(2) + '，增长' + epsGrowth.toFixed(1) + '%，PEG=' + lynchPEG.toFixed(2) + '。林奇规则：PEG<1=低估，≈1=合理。合理PE=g=' + lynchPE.toFixed(1) + '倍，对应' + s.currency + lynchIV.toFixed(2) + '。'
  });
  
  // 3. DDM (skip if low dividend)
  if (isLowDiv) {
    results.push({
      name: 'DDM股息折现',
      iv: 0,
      devPct: 0,
      verdict: {text: '不适用', cls: 'judge-invalid'},
      params: '股息率<1%，DDM不适用',
      reasoning: s.name + '股息率仅' + (s.dividend_yield||0).toFixed(2) + '%，DDM模型依赖稳定分红，低分红股票使用DDM无意义，已跳过。'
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
      reasoning: s.name + '每股分红' + s.currency + dps.toFixed(2) + '，要求回报10%，股息增长' + ddmG.toFixed(1) + '%，DDM内在价值' + s.currency + (ddmIV > 0 ? ddmIV.toFixed(2) : '无法计算(增长过快)') + '。'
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
    reasoning: s.name + 'EPS=' + s.currency + eps.toFixed(2) + '，增长率' + dcfG.toFixed(1) + '%预测10年，WACC=10%折现。10年后永续增长2%。内在价值' + s.currency + dcfIV.toFixed(2) + '。'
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
    reasoning: s.name + 'EPS=' + s.currency + eps.toFixed(2) + '，扣除' + (capexRatio*100).toFixed(0) + '%资本支出(' + capexLabel + ')，所有者收益=' + s.currency + ownerEarnings.toFixed(2) + '。永续折现内在价值' + s.currency + (buffettIV > 0 ? buffettIV.toFixed(2) : 'N/A(增长过快)') + '。'
  });
  
  // 6. PB-ROE (new): V = BVPS * (ROE/r)^2
  const pbRoeROE = pe > 0 && pb > 0 ? pb / pe * 100 : 0;
  const pbRoeR = 10;
  const pbRoeIV = pbRoeROE > 0 ? bvps * Math.pow(pbRoeROE / pbRoeR, 2) : 0;
  const pbRoeDevPct = pbRoeIV > 0 && curr > 0 ? (pbRoeIV - curr) / curr * 100 : 0;
  const pbRoeVerdict = pbRoeIV > 0 ? getIVJudge(pbRoeDevPct) : {text: 'N/A', cls: 'judge-invalid'};
  results.push({
    name: 'PB-ROE模型',
    iv: pbRoeIV,
    devPct: pbRoeDevPct,
    verdict: pbRoeVerdict,
    params: 'ROE≈' + pbRoeROE.toFixed(1) + '%, PB=' + pb.toFixed(2),
    reasoning: s.name + 'ROE≈' + pbRoeROE.toFixed(1) + '%（PB/PE推算），BVPS=' + s.currency + bvps.toFixed(2) + '。PB-ROE: V=BVPS×(ROE/r)²，适合金融和稳定ROE公司。内在价值' + s.currency + (pbRoeIV > 0 ? pbRoeIV.toFixed(2) : 'N/A') + '。'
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
      reasoning: s.name + '缺少可用的年报营收或总股本数据，PSR（市销率）估值无法计算，已跳过。'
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
        '对应内在价值' + s.currency + (_psrIV > 0 ? _psrIV.toFixed(2) : '不适用(净利率≤0)') + '。PSR 对早期成长/互联网等低利润高营收公司尤其有参考意义；净利率为负时 PSR 估值无意义，已跳过。'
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
      reasoning: s.name + 'EPS=' + s.currency + eps.toFixed(2) + '，扣除资本支出后每股自由现金流≤0，折现率(永续年金)估值无意义，已跳过。'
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
        '。与 DCF/巴菲特OE 的区别：本模型不假设增长（g=0），是折现率法最保守的形态，适合稳定现金流成熟企业。'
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
      reasoning: s.name + '综合估值取' + validIVs.length + '个有效模型的中位数=' + s.currency + medianIV.toFixed(2) + '。各模型权重均等，排除IV=0的无效模型（如DDM用于低分红股）。'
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
          `;
        }).join('')}
      </tbody>
    </table>
    <div class="note">正数(红)=内在价值高于现价(低估)，负数(绿)=内在价值低于现价(高估)。增长率优先使用财报利润/营收CAGR，辅以ROE留存率或分红增长率。综合估值取各有效模型的中位数。估值仅供参考，请结合基本面分析。</div>
  `;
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
