// ============= ALL UPDATES =============
function updateArrivalRatio(s) {
  const el = document.getElementById('arrivalRatioBox');
  if (!el) return;
  
  if (!s.price_history || !s.price_history.closes) {
    el.innerHTML = '<div class="section-title">历史价格到达分布</div><div class="note">暂无历史数据</div>';
    return;
  }
  
  const windows = [
    {label: '半年', days: 180},
    {label: '1年', days: 365},
    {label: '2年', days: 730},
    {label: '3年', days: 1095},
    {label: '5年', days: 1825},
  ];
  
  const rows = windows.map(w => {
    const r = calcArrivalRatio(s, w.days);
    if (r.buyPct === -1) return '<tr><td>' + w.label + '</td><td class="num">—</td><td class="num">—</td><td class="num">—</td></tr>';
    
    const totalDays = r.total;
    const buyDays = Math.round(r.buyPct / 100 * totalDays);
    const sellDays = Math.round(r.sellPct / 100 * totalDays);
    
    return '<tr>' +
      '<td>' + w.label + '</td>' +
      '<td class="num">' + totalDays + '天</td>' +
      '<td class="num"><span class="down">' + buyDays + '天 (' + r.buyPct.toFixed(1) + '%)</span></td>' +
      '<td class="num"><span class="up">' + sellDays + '天 (' + r.sellPct.toFixed(1) + '%)</span></td>' +
      '</tr>';
  }).join('');
  
  el.innerHTML = 
    '<div class="section-title">历史价格到达分布（天数占比）</div>' +
    '<table class="eval-table"><thead><tr>' +
      '<th>时间窗口</th><th class="num">总交易日</th><th class="num">≤买入价天数</th><th class="num">≥卖出价天数</th>' +
    '</tr></thead><tbody>' + rows + '</tbody></table>' +
    '<div class="note">说明：统计各时间窗口内股价低于买入目标价/高于卖出目标价的交易天数及占比。天数占比越高 → 历史越容易到达该价格。与离散信号法的区别：天数占比反映价格"接触频率"，离散信号法反映"实际可操作买入机会"的胜率。</div>';
}

function updateCalculations(s) {
  updateDataStatus(s);
  updateInputArea(s, 'buy');
  updateInputArea(s, 'sell');
  updateCalcResults(s, 'buy');
  updateCalcResults(s, 'sell');
  updateDeviation(s);
  updateEvaluation(s);
  updateArrivalRatio(s);
  updateIntrinsicValue(s);
  updateSixGateView(s);
  updateSOTP(s);
  updateDividendHistory(s);
}

// ============= UTILS =============
function formatMarketCap(yi) {
  if (!yi || yi === 0) return '—';
  if (yi >= 10000) return (yi / 10000).toFixed(2) + '万亿';
  return yi.toFixed(2) + '亿';
}

// ============= START =============
init();
