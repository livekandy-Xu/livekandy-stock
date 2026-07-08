// ============= SOTP VALUATION (分部估值) =============
function loadCustomSegments(symbol) {
  const raw = localStorage.getItem('stockinsight_sotp_custom_' + symbol) || '[]';
  try { return JSON.parse(raw); } catch(e) { return []; }
}

function saveCustomSegments(symbol, segments) {
  localStorage.setItem('stockinsight_sotp_custom_' + symbol, JSON.stringify(segments));
}

function updateSOTP(s) {
  const el = document.getElementById('sotpBox');
  if (!el) return;
  
  const curr = s.current_price;
  
  // Get segments: prefer business_segments, fall back to custom, allow manual adding
  let segmentsData = null;
  let segments = [];
  let reportDate = '';
  
  // Try auto data
  if (typeof BUSINESS_SEGMENTS !== 'undefined' && BUSINESS_SEGMENTS[s.symbol]) {
    segmentsData = BUSINESS_SEGMENTS[s.symbol];
    segments = segmentsData.by_product || [];
    reportDate = segmentsData.report_date || '';
  }
  
  // Load custom segments (always available, supplements or replaces auto data)
  const customSegs = loadCustomSegments(s.symbol);
  
  // Merge: custom segments are additional rows
  const allSegments = [...segments];
  // Add custom segments to the end
  customSegs.forEach(cs => {
    // Check if already exists (by name)
    if (!allSegments.find(s => s.name === cs.name)) {
      allSegments.push({
        name: cs.name,
        income: cs.income * 100000000,  // store in yuan
        cost: cs.income * 100000000 * (1 - cs.profit_margin/100),
        profit: cs.income * 100000000 * cs.profit_margin / 100,
        ratio: cs.ratio / 100,
        profit_margin: cs.profit_margin / 100,
        is_custom: true
      });
    }
  });
  
  if (allSegments.length === 0) {
    // No data at all — show manual input prompt
    el.innerHTML = `
      <div class="section-title">分部估值（SOTP）</div>
      <div class="note">该股票暂无分部业务数据。您可以通过下方表单手动添加各业务板块。</div>
      ${renderSOTPAddForm(s)}
    `;
    return;
  }
  
  // Build table rows
  let totalSOTP = 0;
  let effectiveCount = 0;
  
  const combinedRows = allSegments.map((seg, idx) => {
    const revenueYi = seg.income / 100000000;
    const profitYi = (seg.profit || 0) / 100000000;
    const profitMarginPct = (seg.profit_margin || 0) * 100;
    const ratioPct = (seg.ratio || 0) * 100;
    
    // Load saved PE from localStorage
    const storageKey = 'stockinsight_sotp_pe_' + s.symbol + '_' + encodeURIComponent(seg.name);
    const savedPE = localStorage.getItem(storageKey);
    const defaultPE = seg.profit > 0 ? 15 : 0;
    const currentPE = savedPE ? parseFloat(savedPE) : defaultPE;
    
    // Calculate segment contribution to SOTP
    const segValueYi = profitYi * currentPE;
    if (seg.profit > 0 && currentPE > 0) {
      totalSOTP += segValueYi;
      effectiveCount++;
    }
    
    const segNameEncoded = encodeURIComponent(seg.name);
    const isCustom = seg.is_custom;
    
    return '<tr>' +
      '<td>' + seg.name + (isCustom ? ' <span style="font-size:10px;color:#4e9af1">[手动]</span>' : '') + '</td>' +
      '<td class="num">' + revenueYi.toFixed(2) + '</td>' +
      '<td class="num">' + ratioPct.toFixed(1) + '%</td>' +
      '<td class="num">' + profitMarginPct.toFixed(1) + '%</td>' +
      '<td class="num"><input type="number" class="sotp-pe-input" value="' + currentPE + '" min="0" max="100" step="1" data-sid="' + s.id + '" data-seg="' + segNameEncoded + '" data-symbol="' + s.symbol + '" onchange="updateSOTPPE(this)" oninput="updateSOTPPE(this)"></td>' +
      (isCustom ? '<td><button class="btn-del-seg" onclick="deleteCustomSegment(\'' + s.symbol + '\',\'' + encodeURIComponent(seg.name) + '\');updateSOTP(allStocks.find(x=>x.id===\'' + s.id + '\'))" title="删除板块">x</button></td>' : '<td></td>') +
      '</tr>';
  }).join('');
  
  const sotpPerShare = s.total_shares_yi > 0 ? totalSOTP / s.total_shares_yi : 0;
  const sotpDevPct = curr > 0 ? (sotpPerShare - curr) / curr * 100 : 0;
  const sotpCls = sotpDevPct > 0 ? 'up' : sotpDevPct < 0 ? 'down' : 'flat';
  const sotpSign = sotpDevPct >= 0 ? '+' : '';
  const sotpVerdict = getIVJudge(sotpDevPct);
  
  el.innerHTML = 
    '<div class="section-title">分部估值（SOTP）</div>' +
    (reportDate ? '<div style="font-size:12px;color:#888;margin-bottom:10px">报告期：' + reportDate + ' | 板块可按不同PE倍数分别估值</div>' : '') +
    '<div style="display:flex;gap:20px;flex-wrap:wrap">' +
      '<div style="flex:1;min-width:300px">' +
        '<table class="sotp-table"><thead><tr>' +
          '<th>业务板块</th><th class="num">收入(亿)</th><th class="num">收入占比</th><th class="num">利润率</th><th class="num">板块PE</th><th></th>' +
        '</tr></thead><tbody>' + combinedRows + '</tbody></table>' +
      '</div>' +
      '<div style="width:280px;flex-shrink:0">' +
        '<canvas id="sotpPieChart" width="280" height="280" style="max-width:100%"></canvas>' +
        '<div style="text-align:center;font-size:11px;color:#888;margin-top:4px">各板块收入占比</div>' +
      '</div>' +
    '</div>' +
    '<div class="sotp-summary">' +
      '<div class="sotp-summary-row"><span class="label">SOTP总估值</span><span class="val">' + totalSOTP.toFixed(2) + '亿 (' + effectiveCount + '个板块)</span></div>' +
      '<div class="sotp-summary-row"><span class="label">总股本</span><span class="val">' + (s.total_shares_yi > 0 ? s.total_shares_yi.toFixed(2) + '亿股' : '—') + '</span></div>' +
      '<div class="sotp-summary-row"><span class="label">SOTP每股价值</span><span class="val">' + (sotpPerShare > 0 ? s.currency + sotpPerShare.toFixed(2) : '—') + '</span></div>' +
      '<div class="sotp-summary-row"><span class="label">当前价格</span><span class="val">' + s.currency + curr.toFixed(2) + '</span></div>' +
      '<div class="sotp-summary-row"><span class="label">偏离</span><span class="val ' + sotpCls + '">' + sotpSign + sotpDevPct.toFixed(2) + '% <span class="iv-verdict ' + sotpVerdict.cls + '">' + sotpVerdict.text + '</span></span></div>' +
    '</div>' +
    renderSOTPAddForm(s) +
    '<div class="note">SOTP(Sum Of The Parts)：各业务板块分别估值后加总，再除以总股本得到每股价值。PE倍数请根据各板块行业性质自行输入。正向偏离=SOTP>现价(低估)，负向偏离=SOTP<现价(高估)。</div>';
  
  // Draw pie chart (after DOM update)
  setTimeout(function() { drawSOTPPieChart(allSegments); }, 50);
}

function renderSOTPAddForm(s) {
  return '<div style="margin-top:16px;padding:12px 16px;background:#f8f9fa;border-radius:8px">' +
    '<div style="font-size:13px;font-weight:600;margin-bottom:8px">+ 手动添加业务板块</div>' +
    '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">' +
      '<div style="flex:1;min-width:120px"><label style="font-size:11px;color:#888">板块名称</label><input id="sotpAddName" placeholder="如:云计算" style="width:100%;padding:6px 8px;border:1px solid #ddd;border-radius:4px;font-size:13px"></div>' +
      '<div style="width:100px"><label style="font-size:11px;color:#888">收入(亿)</label><input id="sotpAddIncome" type="number" placeholder="100" min="0" step="0.01" style="width:100%;padding:6px 8px;border:1px solid #ddd;border-radius:4px;font-size:13px"></div>' +
      '<div style="width:80px"><label style="font-size:11px;color:#888">占比%</label><input id="sotpAddRatio" type="number" placeholder="20" min="0" max="100" step="0.1" style="width:100%;padding:6px 8px;border:1px solid #ddd;border-radius:4px;font-size:13px"></div>' +
      '<div style="width:80px"><label style="font-size:11px;color:#888">利润率%</label><input id="sotpAddMargin" type="number" placeholder="30" min="0" max="100" step="0.1" style="width:100%;padding:6px 8px;border:1px solid #ddd;border-radius:4px;font-size:13px"></div>' +
      '<div><button class="refresh-btn" style="margin-left:0;margin-bottom:0;padding:6px 14px;font-size:12px;background:#27ae60" onclick="addCustomSegment(\'' + s.symbol + '\',\'' + s.id + '\')">添加</button></div>' +
    '</div>' +
  '</div>';
}

function addCustomSegment(symbol, sid) {
  const name = document.getElementById('sotpAddName').value.trim();
  const income = parseFloat(document.getElementById('sotpAddIncome').value);
  const ratio = parseFloat(document.getElementById('sotpAddRatio').value);
  const margin = parseFloat(document.getElementById('sotpAddMargin').value);
  
  if (!name || isNaN(income) || income <= 0) { alert('请输入板块名称和有效收入'); return; }
  
  const segs = loadCustomSegments(symbol);
  segs.push({
    name: name,
    income: income,
    ratio: isNaN(ratio) ? 0 : ratio,
    profit_margin: isNaN(margin) ? 0 : margin
  });
  saveCustomSegments(symbol, segs);
  
  const s = allStocks.find(x => x.id === sid);
  if (s) updateSOTP(s);
}

function deleteCustomSegment(symbol, nameEncoded) {
  const name = decodeURIComponent(nameEncoded);
  let segs = loadCustomSegments(symbol);
  segs = segs.filter(s => s.name !== name);
  saveCustomSegments(symbol, segs);
}

function drawSOTPPieChart(segments) {
  const canvas = document.getElementById('sotpPieChart');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  const cx = w/2, cy = h/2, r = Math.min(w,h)/2 - 20;
  
  ctx.clearRect(0, 0, w, h);
  
  // Filter segments with positive ratio
  const segs = segments.filter(s => (s.ratio || 0) > 0);
  if (segs.length === 0) {
    ctx.fillStyle = '#999';
    ctx.font = '13px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('无数据', cx, cy);
    return;
  }
  
  // Calculate total and sort by ratio descending
  const total = segs.reduce((sum, s) => sum + (s.ratio || 0), 0);
  const colors = ['#3498db','#e74c3c','#2ecc71','#f39c12','#9b59b6','#1abc9c','#e67e22','#2980b9','#c0392b','#27ae60'];
  
  let startAngle = -Math.PI / 2;
  
  segs.forEach((seg, i) => {
    const sliceAngle = (seg.ratio || 0) / total * Math.PI * 2;
    
    // Draw slice
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, startAngle, startAngle + sliceAngle);
    ctx.closePath();
    ctx.fillStyle = colors[i % colors.length];
    ctx.fill();
    
    // Draw label if slice is big enough
    if (sliceAngle > 0.3) {
      const midAngle = startAngle + sliceAngle / 2;
      const labelR = r * 0.65;
      const lx = cx + Math.cos(midAngle) * labelR;
      const ly = cy + Math.sin(midAngle) * labelR;
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const pct = ((seg.ratio || 0) / total * 100).toFixed(1);
      ctx.fillText(pct + '%', lx, ly);
    }
    
    startAngle += sliceAngle;
  });
  
  // Draw legend below
  const legendCanvas = document.createElement('canvas');
  legendCanvas.width = w;
  legendCanvas.height = 20 * segs.length + 10;
  const lctx = legendCanvas.getContext('2d');
  segs.forEach((seg, i) => {
    const y = 15 + i * 18;
    lctx.fillStyle = colors[i % colors.length];
    lctx.fillRect(10, y - 6, 12, 12);
    lctx.fillStyle = '#333';
    lctx.font = '11px sans-serif';
    lctx.textAlign = 'left';
    lctx.fillText(seg.name + ' (' + ((seg.ratio || 0) / total * 100).toFixed(1) + '%)', 28, y + 4);
  });
  
  // Append legend canvas
  const existingLegend = document.getElementById('sotpLegend');
  if (existingLegend) existingLegend.remove();
  legendCanvas.id = 'sotpLegend';
  legendCanvas.style.display = 'block';
  legendCanvas.style.marginTop = '4px';
  const pieCanvas = document.getElementById('sotpPieChart');
  if (pieCanvas && pieCanvas.parentNode) {
    pieCanvas.parentNode.appendChild(legendCanvas);
  }
}

function updateSOTPPE(inputEl) {
  const v = parseFloat(inputEl.value);
  const sid = inputEl.dataset.sid;
  const segEncoded = inputEl.dataset.seg;
  const symbol = inputEl.dataset.symbol;
  
  if (isNaN(v) || v < 0) return;
  
  const storageKey = 'stockinsight_sotp_pe_' + symbol + '_' + segEncoded;
  localStorage.setItem(storageKey, v);
  
  const s = allStocks.find(x => x.id === sid);
  if (s) updateSOTP(s);
}

function getYearFinancial(s, year, type) {
  const fin = s.annual_financials;
  if (!fin || !fin[year]) return '—';
  return type === 'revenue' ? fin[year].revenue + '亿' : fin[year].profit + '亿';
}

// ============= DIVIDEND HISTORY =============
function updateDividendHistory(s) {
  const el = document.getElementById('dividendBox');
  
  if (!s.dividends || s.dividends.length === 0) {
    el.innerHTML = `
      <div class="section-title">分红记录</div>
      <div class="note">该股票无分红记录数据。</div>
    `;
    return;
  }
  
  const recentDivs = s.dividends.filter(d => d.year >= 2021);
  if (recentDivs.length === 0) {
    el.innerHTML = `
      <div class="section-title">分红记录</div>
      <div class="note">近5年无分红记录数据。</div>
    `;
    return;
  }
  
  const yearlyMap = {};
  recentDivs.forEach(d => {
    if (!yearlyMap[d.year]) yearlyMap[d.year] = [];
    yearlyMap[d.year].push(d);
  });
  const years = Object.keys(yearlyMap).sort((a, b) => b - a);
  
  const divRows = years.map(yr => {
    const divs = yearlyMap[yr];
    const annualTotal = divs.reduce((sum, d) => sum + d.dps, 0);
    const yieldAtTime = s.current_price > 0 ? 
      (annualTotal / s.current_price * 100).toFixed(2) : '0.00';
    
    return divs.map((d, i) => `
      <tr>
        ${i === 0 ? `<td rowspan="${divs.length}">${yr}</td>` : ''}
        <td>${d.date}</td>
        <td class="num">${s.currency}${d.dps.toFixed(4)}</td>
        ${i === 0 ? `<td rowspan="${divs.length}" class="num">${s.currency}${annualTotal.toFixed(4)}</td>` : ''}
        ${i === 0 ? `<td rowspan="${divs.length}" class="num">${getYearFinancial(s, yr, 'revenue') || '—'}</td>` : ''}
        ${i === 0 ? `<td rowspan="${divs.length}" class="num">${getYearFinancial(s, yr, 'profit') || '—'}</td>` : ''}
        ${i === 0 ? `<td rowspan="${divs.length}" class="num">${yieldAtTime}%</td>` : ''}
      </tr>
    `).join('');
  }).join('');
  
  el.innerHTML = `
    <div class="section-title">近5年分红记录</div>
    <table class="div-table">
      <thead>
        <tr>
          <th>年度</th>
          <th>除权日</th>
          <th class="num">每股分红</th>
          <th class="num">年度合计</th>
          <th class="num">营收(亿)</th>
          <th class="num">利润(亿)</th>
          <th class="num">按现价股息率</th>
        </tr>
      </thead>
      <tbody>${divRows}</tbody>
    </table>
    <div class="note">数据来源：新浪财经分红数据。价格保留2位小数。数据更新时间：${new Date().toLocaleString('zh-CN')}</div>
  `;
}
