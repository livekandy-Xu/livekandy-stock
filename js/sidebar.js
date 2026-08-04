// ============= SIDEBAR =============
function renderSidebar() {
  const el = document.getElementById('sidebarStocks');
  // 置顶「返回列表」：清除当前选股并回到主列表，同时滚到顶部。
  // 取代原先的「🏷 标签管理」入口（标签管理现统一从列表页头部进入）。
  const backBtn = '<div class="sidebar-back-btn" onclick="goToListFromSidebar()" title="返回股票列表顶部">← 返回列表</div>';
  el.innerHTML = backBtn + allStocks.map(s => {
    const curr = s.current_price;
    // 距目标买入价: (buy - current) / current * 100 → 正数红=买入价高于现价, 负数绿=买入价低于现价
    const buyPct = curr > 0 ? (s.buy_price - curr) / curr * 100 : 0;
    const buyCls = buyPct > 0 ? 'up' : buyPct < 0 ? 'down' : 'flat';
    const buySign = buyPct >= 0 ? '+' : '';
    // 距目标卖出价: (sell - current) / current * 100
    const sellPct = curr > 0 ? (s.sell_price - curr) / curr * 100 : 0;
    const sellCls = sellPct > 0 ? 'up' : sellPct < 0 ? 'down' : 'flat';
    const sellSign = sellPct >= 0 ? '+' : '';
    // 侧边栏不展示个股标签 chip（详情页头部 / 列表页行内已展示），仅保留 🏷 加标入口。
    const tagAdd = '<span class="sidebar-tag-add" title="管理个股标签" onclick="event.stopPropagation();openStockTagEditor(\'' + s.symbol + '\')">🏷</span>';
    return `
      <div class="sidebar-stock ${s.id === currentStockId ? 'active' : ''}" onclick="showDetail('${s.id}')">
        <span class="name">${s.name}</span>${tagAdd}
        <div class="price-col">
          <span class="cur-price">${s.currency}${curr.toFixed(2)}</span>
          <br>
          <span class="target-gap ${buyCls}">买入${buySign}${buyPct.toFixed(1)}%</span>
          <span class="target-gap ${sellCls}">卖出${sellSign}${sellPct.toFixed(1)}%</span>
          <span class="remove-btn" onclick="event.stopPropagation();removeStock('${s.symbol}')">×</span>
        </div>
      </div>
    `;
  }).join('');
}

// 从侧边栏「← 返回列表」点击：清选股 + 回到主列表 + 滚到顶部
function goToListFromSidebar() {
  currentStockId = null;
  homeView = 'list';
  // 重置标签筛选回全部（如果有筛选）
  if (typeof window._tagFilter !== 'undefined' && window._tagFilter !== '__all__') {
    window._tagFilter = '__all__';
  }
  try { renderStockList(); } catch (e) { /* 列表函数可能未加载 */ }
  try { renderSidebar(); } catch (e) {}
  // 滚到顶部（页面 + 主内容区）
  window.scrollTo(0, 0);
  const main = document.getElementById('mainContent');
  if (main) main.scrollTop = 0;
}

// ============= DEVIATION JUDGMENT (A-share convention) =============
// All deviation formulas: (reference - current) / current * 100
// Positive → reference above current → RED (涨)
// Negative → reference below current → GREEN (跌)

function getBuyJudge(devPct) {
  // devPct = (buy_price - current) / current * 100
  // Positive (red): buy above current → stock is cheap relative to buy target → "便宜"
  // Negative (green): buy below current → stock is expensive relative to buy target → "偏高"
  if (devPct >= 20)  return { text: '很便宜', cls: 'judge-negative' };  // green bg = cheap = good
  if (devPct >= 10)  return { text: '便宜',   cls: 'judge-negative' };
  if (devPct >= -5)  return { text: '接近目标', cls: 'judge-close' };
  if (devPct >= -15) return { text: '偏高',   cls: 'judge-positive' };  // red bg = expensive = caution
  return              { text: '很偏高', cls: 'judge-positive' };
}

function getSellJudge(devPct) {
  // devPct = (sell_price - current) / current * 100
  // Positive (red): sell above current → haven't reached → "未达"
  // Negative (green): sell below current → already exceeded → "已超"
  if (devPct >= 10)  return { text: '远未达', cls: 'judge-positive' };   // red bg = not reached yet
  if (devPct >= 0)   return { text: '未达',   cls: 'judge-positive' };
  if (devPct >= -5)  return { text: '接近目标', cls: 'judge-close' };
  if (devPct >= -20) return { text: '已超',   cls: 'judge-negative' };    // green bg = already exceeded
  return              { text: '已远超', cls: 'judge-negative' };
}

function getIVJudge(devPct) {
  // devPct = (intrinsic_value - current) / current * 100
  // Positive (red): IV above current → undervalued → "低估"
  // Negative (green): IV below current → overvalued → "高估"
  if (devPct >= 20)  return { text: '严重低估', cls: 'judge-negative' };  // green bg = undervalued = good
  if (devPct >= 5)   return { text: '低估',   cls: 'judge-negative' };
  if (devPct >= -5)  return { text: '合理估值', cls: 'judge-close' };
  if (devPct >= -15) return { text: '高估',   cls: 'judge-positive' };    // red bg = overvalued = caution
  return              { text: '严重高估', cls: 'judge-positive' };
}

// ============= DATA VALIDATION =============
function validateStockData(s) {
  // Returns {valid: bool, issues: string[], score: number}
  // Score: 0-100 (100 = perfect)
  var issues = [];
  var score = 100;
  
  // Check basic quote data
  if (!s.current_price || s.current_price <= 0) { issues.push('缺少价格数据'); score -= 30; }
  if (!s.pe_ttm || s.pe_ttm <= 0 || s.pe_ttm > 1000) { issues.push('PE数据异常'); score -= 10; }
  if (!s.total_market_cap_yi || s.total_market_cap_yi <= 0) { issues.push('缺少市值数据'); score -= 15; }
  if (!s.total_shares_yi || s.total_shares_yi <= 0) { issues.push('缺少股本数据'); score -= 10; }
  
  // Check dividend data
  if (!s.dps_ttm || s.dps_ttm < 0) { issues.push('缺少分红数据'); score -= 10; }
  if ((s.dividend_yield || 0) <= 0 && s.dps_ttm > 0) { issues.push('股息率计算异常'); score -= 5; }
  if ((s.dividend_yield || 0) > 20) { issues.push('股息率过高(>20%)可能异常'); score -= 5; }
  
  // Check history data (most important for evaluation)
  var ph = s.price_history;
  if (!ph || !ph.closes || ph.closes.length < 100) {
    issues.push('缺少历史K线数据(无法评估)');
    score -= 40;
  }
  
  // Check dividend records
  if (!s.dividends || s.dividends.length === 0) {
    issues.push('缺少分红记录');
    score -= 10;
  }
  
  return {
    valid: issues.length === 0,
    issues: issues,
    score: Math.max(0, score)
  };
}

function getDataStatusLabel(score) {
  if (score >= 90) return { text: '完整', cls: 'judge-negative' };
  if (score >= 60) return { text: '部分缺失', cls: 'judge-close' };
  return { text: '需补充', cls: 'judge-positive' };
}

// ============= DATA STATUS DISPLAY =============
function updateDataStatus(s) {
  const el = document.getElementById('dataStatusBox');
  if (!el) return;
  const v = validateStockData(s);
  const ds = getDataStatusLabel(v.score);
  
  if (v.issues.length === 0) {
    el.innerHTML = '<div style="display:flex;align-items:center;gap:8px;font-size:13px;color:#27ae60">' +
      '<span style="font-weight:600">数据完整性 100%</span>' +
      '<span style="font-size:11px;color:#888">所有数据校验通过</span></div>';
    return;
  }
  
  const hasCritical = v.score < 60;
  el.innerHTML = '<div style="padding:8px 12px;background:' + (hasCritical ? '#fff5f5' : '#fff8e1') + ';border-radius:6px;border:1px solid ' + (hasCritical ? '#ffcdd2' : '#ffe0b2') + '">' +
    '<div style="display:flex;align-items:center;gap:8px;font-size:13px">' +
      '<span style="font-weight:600;color:' + (hasCritical ? '#c62828' : '#e65100') + '">数据完整性 ' + v.score + '%</span>' +
      '<span class="' + ds.cls + '" style="font-size:11px;padding:2px 8px;border-radius:3px">' + ds.text + '</span>' +
      (hasCritical ? '<span style="font-size:11px;color:#c62828">⚠ 缺失关键数据，评估和测算功能受限</span>' : '') +
    '</div>' +
    '<div style="margin-top:4px;font-size:12px;color:#666">' +
      v.issues.map(function(i) { return '• ' + i; }).join('<br>') +
    '</div>' +
    (!s.has_full_data ? '<div style="margin-top:8px"><button class="refresh-btn" style="margin-left:0;margin-bottom:0;background:#27ae60;font-size:12px;padding:4px 12px" onclick="fetchFullData(\'' + s.id + '\',\'' + (s.code || '') + '\',\'' + (s.market || '') + '\',\'' + (s.name || '') + '\')">📊 获取完整数据</button></div>' : '') +
  '</div>';
}
