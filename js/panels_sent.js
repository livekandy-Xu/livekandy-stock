// ============= 情绪面面板 (panels_sent.js) =============
// 从 panels.js 拆出：舆情/社媒/雷达/管理言论。依赖 panels.js 共享层。
// 加载顺序：panels.js 之后、app.js 之前。本文件在加载时自注册 'sent' Tab。

function normSent(x) {
  if (x === '利好' || x === '正面') return '利好';
  if (x === '利空' || x === '负面') return '利空';
  return '中性';
}

// 合并多源数据：个股对象 s + 舆论样本 OPINION_DATA + 用户覆盖 s.opinion

function getSentimentData(s) {
  var base = (typeof OPINION_DATA !== 'undefined' && OPINION_DATA[s.symbol]) ? OPINION_DATA[s.symbol] : null;
  var ov = s.opinion || null;
  var sh = s.heat || null;
  var HD = (typeof HEAT_DATA !== 'undefined' && HEAT_DATA[s.symbol]) ? HEAT_DATA[s.symbol] : null;
  var SD = (typeof SOCIAL_DATA !== 'undefined' && SOCIAL_DATA[s.symbol]) ? SOCIAL_DATA[s.symbol] : null;
  var news = (s.news && s.news.length) ? s.news : (base ? base.news : []);
  var heat = null;
  if (sh || (base && base.heat) || HD) {
    var bh = (base && base.heat) || {};
    heat = {
      searchTrend: (sh && sh.searchTrend) || bh.searchTrend || null,
      discussTrend: (sh && sh.discussTrend) || bh.discussTrend || null,
      socialBullBear: (sh && sh.socialBullBear) || bh.socialBullBear || null,
      xueqiu: bh.xueqiu || (sh && sh.xueqiu) || null,
      guba: bh.guba || (sh && sh.guba) || null,
      // 异常放量日：优先用真实成交量序列实时计算（修复此前快照字段恒为空的缺陷）
      anomalies: (HD && HD.volTrend && HD.volTrend.length >= 8) ? computeVolumeAnomalies(HD.volTrend) : (bh.anomalies || (sh && sh.anomalies) || []),
      // 真实数据源（东方财富 人气榜 + 历史日K 成交量/换手率）
      rank: (HD && HD.rank != null) ? HD.rank : ((sh && sh.rank != null) ? sh.rank : (bh.rank != null ? bh.rank : null)),
      rankChg: (HD && HD.rankChg != null) ? HD.rankChg : null,
      rankChgStage: (HD && HD.rankChgStage != null) ? HD.rankChgStage : null,
      turnoverTrend: (HD && HD.turnoverTrend && HD.turnoverTrend.length) ? HD.turnoverTrend : null,
      volTrend: (HD && HD.volTrend && HD.volTrend.length) ? HD.volTrend : null,
      avgTurnover: (HD && HD.avgTurnover != null) ? HD.avgTurnover : null,
      realHeat: !!(HD && (HD.turnoverTrend || HD.rank != null))
    };
  }
  var sentiment = (ov && ov.sentiment) || (base && base.sentiment) || null;
  var reports = (base && base.reports) || [];
  var events = (base && base.events) || [];
  var celebrity = (base && base.celebrity_quotes) || [];
  var userMarks = (ov && ov.userMarks) || {};
  return { sentiment: sentiment, news: news, heat: heat, reports: reports, events: events, celebrity: celebrity, userMarks: userMarks, social: SD };
}

// 极性 → 0-100（看多/利好偏红、看空/利空偏绿）

function sentScoreFromPolar(bull, bear, total) {
  if (!total) return null;
  return Math.round(50 + (bull - bear) / total * 50);
}

// 热度序列的"当前活跃度"0-100：取末值在区间内的相对位置

function heatLevel(values) {
  if (!Array.isArray(values) || values.length < 2) return null;
  var mn = Math.min.apply(null, values), mx = Math.max.apply(null, values);
  if (mx === mn) return 60;
  var last = values[values.length - 1];
  return Math.round((last - mn) / (mx - mn) * 100);
}

// 异常放量日：成交量相对其前序滚动均线（最多 20 日、至少 5 日）放大 >= 2.0 倍。
// 用真实 volume 序列实时计算，避免依赖快照里的静态字段（此前快照 anomalies 恒为空）。

function computeVolumeAnomalies(vol) {
  if (!Array.isArray(vol) || vol.length < 8) return [];
  var out = [];
  for (var i = 6; i < vol.length; i++) {
    var win = Math.min(20, i);            // 取前 win 日做基线
    if (win < 5) continue;
    var sum = 0;
    for (var j = i - win; j < i; j++) sum += vol[j];
    var ma = sum / win;
    if (ma > 0 && vol[i] >= 2.0 * ma) out.push(i);
  }
  return out;
}

// 计算多维度情绪/热度（方向性维度参与综合评分，热度维度仅展示关注度）

function computeSentimentDimensions(s, sd) {
  var dims = [];
  // 1. 新闻情绪
  if (sd.news && sd.news.length) {
    var nb = 0, ne = 0;
    sd.news.forEach(function (n) {
      var x = normSent(n.sentiment);
      if (x === '利好') nb++; else if (x === '利空') ne++;
    });
    dims.push({ key: 'news', label: '新闻情绪', score: sentScoreFromPolar(nb, ne, nb + ne), type: 'sent' });
  }
  // 2. 社媒多空
  if (sd.heat && sd.heat.socialBullBear) {
    var b = sd.heat.socialBullBear.bull || 0, r = sd.heat.socialBullBear.bear || 0;
    dims.push({ key: 'social', label: '社媒多空', score: sentScoreFromPolar(b, r, b + r), type: 'sent' });
  }
  // 3. 研报评级
  if (sd.reports && sd.reports.length) {
    var sum = 0, cnt = 0;
    sd.reports.forEach(function (rp) {
      var rt = rp.rating;
      if (rt === '买入' || rt === '增持') sum += 1;
      else if (rt === '减持' || rt === '卖出') sum -= 1;
      cnt++;
    });
    dims.push({ key: 'report', label: '研报评级', score: Math.round(50 + (sum / cnt) * 50), type: 'sent' });
  }
  // 4. 名人言论（样本 + 名人模块关联，去重）
  var celebMerged = (typeof getCelebrityQuotesForStock === 'function')
    ? sd.celebrity.concat(getCelebrityQuotesForStock(s.symbol))
    : sd.celebrity.slice();
  var seen = {};
  celebMerged = celebMerged.filter(function (c) { if (seen[c.quote]) return false; seen[c.quote] = 1; return true; });
  var agg = (typeof aggregateCelebritySentiment === 'function') ? aggregateCelebritySentiment(celebMerged) : null;
  if (agg && agg.total > 0) dims.push({ key: 'celeb', label: '名人言论', score: sentScoreFromPolar(agg.bull, agg.bear, agg.total), type: 'sent' });
  // 5. 情绪趋势（当前情绪水平）
  if (sd.sentiment && sd.sentiment.score != null) dims.push({ key: 'trend', label: '情绪趋势', score: sd.sentiment.score, type: 'sent' });
  else if (sd.sentiment && sd.sentiment.trend && sd.sentiment.trend.length) dims.push({ key: 'trend', label: '情绪趋势', score: sd.sentiment.trend[sd.sentiment.trend.length - 1], type: 'sent' });
  // 5b. 我的手动情绪研判（手动录入，纳入综合评分，权重同趋势 0.20）
  if (s.opinion && s.opinion.manualScore != null) dims.push({ key: 'manual', label: '我的研判', score: s.opinion.manualScore, type: 'sent' });
  // 6/7. 热度维度（关注度，非方向性）
  if (sd.heat && sd.heat.turnoverTrend) dims.push({ key: 'activity', label: '成交活跃度', score: heatLevel(sd.heat.turnoverTrend), type: 'heat' });
  if (sd.heat && sd.heat.searchTrend) dims.push({ key: 'search', label: '搜索热度', score: heatLevel(sd.heat.searchTrend), type: 'heat' });
  return { dims: dims, celebMerged: celebMerged, agg: agg };
}

// 多维情绪/热度雷达图（SVG，六~七轴）

function renderSentimentRadar(dims) {
  if (!dims || dims.length < 3) return '<div class="placeholder-empty sm">维度不足，暂无法绘制雷达</div>';
  var W = 280, H = 252, cx = W / 2, cy = H / 2 + 6, R = 86;
  var n = dims.length;
  function ang(i) { return -Math.PI / 2 + i * 2 * Math.PI / n; }
  function pt(i, r) { return [cx + r * Math.cos(ang(i)), cy + r * Math.sin(ang(i))]; }
  var rings = '';
  [0.25, 0.5, 0.75, 1].forEach(function (f) {
    var p = [];
    for (var i = 0; i < n; i++) { var q = pt(i, R * f); p.push(q[0].toFixed(1) + ',' + q[1].toFixed(1)); }
    rings += '<polygon points="' + p.join(' ') + '" fill="none" stroke="#e6e2d8" stroke-width="1"/>';
  });
  var axes = '', labels = '';
  for (var i = 0; i < n; i++) {
    var o = pt(i, R);
    axes += '<line x1="' + cx + '" y1="' + cy + '" x2="' + o[0].toFixed(1) + '" y2="' + o[1].toFixed(1) + '" stroke="#e6e2d8" stroke-width="1"/>';
    var lp = pt(i, R + 18);
    var anchor = Math.abs(lp[0] - cx) < 6 ? 'middle' : (lp[0] < cx ? 'end' : 'start');
    labels += '<text x="' + lp[0].toFixed(1) + '" y="' + (lp[1] + 3).toFixed(1) + '" text-anchor="' + anchor + '" font-size="11" fill="#7A7368">' + dims[i].label + '</text>';
  }
  var dp = [];
  for (var j = 0; j < n; j++) { var r = (dims[j].score == null ? 50 : dims[j].score) / 100 * R; var q = pt(j, r); dp.push(q[0].toFixed(1) + ',' + q[1].toFixed(1)); }
  var poly = '<polygon points="' + dp.join(' ') + '" class="sent-radar-fill" stroke-width="2"/>';
  var dots = '';
  for (var k = 0; k < n; k++) { var r2 = (dims[k].score == null ? 50 : dims[k].score) / 100 * R; var q2 = pt(k, r2); dots += '<circle cx="' + q2[0].toFixed(1) + '" cy="' + q2[1].toFixed(1) + '" r="5" class="sent-radar-dot" data-tip="' + tipAttr(dims[k].label + ' ' + (dims[k].score == null ? '—' : dims[k].score) + ' / 100') + '"/>'; }
  return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="' + H + '" class="sent-radar-svg">' + rings + axes + poly + dots + labels + '</svg>';
}

// 维度判定：看多/看空/中性

function dimVerdict(sc) {
  if (sc == null) return { t: '待接入', c: 'sent-dim-mid' };
  if (sc >= 60) return { t: '看多', c: 'sent-dim-bull' };
  if (sc <= 40) return { t: '看空', c: 'sent-dim-bear' };
  return { t: '中性', c: 'sent-dim-mid' };
}

// 小红书 / 抖音 / 百度 单个社媒平台讨论热度卡片
// 数据：sd.social[tag] = { discussTrend:[近30天讨论量], bull, bear, heatScore, fetchedAt }（真实快照·非实时）
// 无数据（平台无免费接口或未抓取）：诚实渲染「待接入」骨架，不编造数字

function renderSocialPlatformCard(name, tag, data) {
  var has = data && Array.isArray(data.discussTrend) && data.discussTrend.length;
  var tagTxt = has ? '快照·非实时' : '待接入';
  var html = '<div class="panel-card" id="sentSocial_' + tag + '"><div class="panel-card-title">' + name + ' 讨论热度 <span class="src-tag">' + tagTxt + '</span></div>';
  if (!has) {
    html += '<div class="placeholder-empty sm">该平台无可脚本化的个股热度接口：百度指数明确屏蔽金融类关键词，小红书/抖音需登录签名且反爬。暂以「待接入」呈现；真实数据需后端抓取或官方数据合作后写入 social_data.js（与 heat_data.js 同模式）。</div></div>';
    return html;
  }
  html += '<div class="cap-sub-label">讨论量趋势（近30天）</div>' + renderOpinionTrendSVG(data.discussTrend);
  if (data.heatScore != null) html += '<span class="metric-ph-val">热度值 ' + data.heatScore + ' / 100</span>';
  if (data.bull != null && data.bear != null) {
    html += '<div class="cap-sub-label">多空情绪（样本讨论极性）</div>' +
      renderPercentBar('看多', data.bull, 'var(--up,#C0392B)') +
      renderPercentBar('看空', data.bear, 'var(--down,#1E8E5A)');
  }
  if (data.fetchedAt) html += '<div class="cap-sub-label">快照抓取于 ' + opEsc(data.fetchedAt) + ' · 非实时</div>';
  html += '</div>';
  return html;
}

// 合并后的情绪面主面板

function renderSentimentPanel(s) {
  var el = document.getElementById('tab-sent');
  if (!el) return;
  var ss = computeSentScore(s);
  var dims = ss.dims || [];
  var sd = ss.sd;
  var mgmtList = getManagementSpeeches(s.symbol);
  // 样本/实时判定：news 若来自个股实时抓取(s.news)则非样本，否则取自 OPINION_DATA 样本
  var newsIsLive = !!(s.news && s.news.length);
  var sampleBadge = '<span class="src-tag sample">样本</span>';
  // 无数据降级
  if (!dims.length && !sd.news.length && !sd.reports.length && !sd.celebrity.length && !sd.heat && !mgmtList.length) {
    el.innerHTML = '<div class="section-title">情绪面</div>' +
      renderPlaceholderCard('市场情绪与舆论聚合', '<div class="placeholder-empty">数据·待接入</div>', {});
    return;
  }

  // 1. 情绪概览：综合分 + 温度计 + 30天趋势 + 用户个人判断
  var sent = sd.sentiment || { level: '中性', score: ss.score, trend: [] };
  var judge = opUserJudgement(s, sd);
  var lvlCls = ss.score >= 60 ? 'op-lvl-bull' : ss.score <= 40 ? 'op-lvl-bear' : 'op-lvl-mid';
  var overviewHTML =
    '<div class="panel-card" id="sentOverview"><div class="panel-card-title">情绪概览</div>' +
      '<div class="sent-overview-top">' +
        '<div class="sent-score-big ' + lvlCls + '">' + ss.score + '</div>' +
        '<div class="sent-overview-right">' +
          opThermoBar(ss.score, ss.score >= 60 ? '乐观' : ss.score <= 40 ? '悲观' : '中性') +
          '<div class="op-gauge-meta"><span class="op-level ' + lvlCls + '">' + opEsc(ss.label) + '</span></div>' +
        '</div>' +
      '</div>' +
      '<div class="cap-sub-label">近 30 天情绪趋势</div>' +
      renderOpinionTrendSVG(sent.trend && sent.trend.length ? sent.trend : []) +
      '<div class="cap-sub-label">我的个人判断</div>' +
      '<div class="op-judge ' + judge.cls + '">' + opEsc(judge.text) + '</div>' +
      (judge.has ? opThermoBar(judge.score, judge.score >= 60 ? '乐观' : judge.score <= 40 ? '悲观' : '中性') : '') +
    '</div>';

  // 1b. 我的情绪 / 舆论记录（手动录入：整体研判 + 自由备注，纳入综合情绪评分）
  var ov = s.opinion || {};
  var mSent = ov.manualSentiment || null;
  var mNote = ov.manualNote || '';
  var mAt = ov.manualAt || null;
  var mScore = (mSent === '利好') ? 80 : (mSent === '利空') ? 20 : (mSent === '中性') ? 50 : null;
  var manualMarks = ['利好', '利空', '中性'].map(function (m) {
    var active = mSent === m ? ' active' : '';
    var c = m === '利好' ? 'op-mk-bull' : m === '利空' ? 'op-mk-bear' : 'op-mk-mid';
    return '<span class="op-mark-btn ' + c + active + '" onclick="setManualSentiment(\'' + s.symbol + '\',\'' + m + '\')">' + m + '</span>';
  }).join('');
  var manualHTML =
    '<div class="panel-card" id="sentManual"><div class="panel-card-title">我的情绪 / 舆论记录 <span class="src-tag">手动录入</span></div>' +
      '<div class="cap-sub-label">手动研判（纳入综合情绪评分）</div>' +
      '<div class="op-news-marks">' + manualMarks + '</div>' +
      (mScore != null ? '<div class="cap-sub-label">手动情绪分：' + mScore + ' / 100' + (mAt ? ' · 记录于 ' + opEsc(mAt) : '') + '</div>' : '') +
      '<div class="cap-sub-label">舆论备注（自由文本，仅本地保存）</div>' +
      '<textarea id="manualNote_' + s.symbol + '" class="op-note-area" placeholder="例如：雪球大V看多业绩修复；机构调研反馈订单饱满；港股通减持明显…" onblur="setManualNote(\'' + s.symbol + '\', this.value)">' + opEsc(mNote) + '</textarea>' +
      '<div class="op-note-hint">备注仅保存在本地（localStorage / user_data.json），不会上传；刷新或重启后保留。</div>' +
    '</div>';

  // 2. 情绪/热度雷达 + 多维分解
  var chips = dims.map(function (d) {
    var v = dimVerdict(d.score);
    var suffix = d.type === 'heat' ? ' · 热度' : '';
    return '<div class="sent-dim-chip ' + v.c + '"><span class="sent-dim-label">' + d.label + suffix + '</span>' +
      '<span class="sent-dim-val">' + (d.score == null ? '—' : d.score) + '</span>' +
      '<span class="sent-dim-verdict">' + v.t + '</span></div>';
  }).join('');
  var radarHTML =
    '<div class="panel-card" id="sentRadar"><div class="panel-card-title">市场情绪 · 多维度雷达</div>' +
      '<div class="sent-radar-wrap">' + renderSentimentRadar(dims) + '</div>' +
      '<div class="sent-dim-chips">' + chips + '</div>' +
    '</div>';

  // 3. 热度总览（真实数据源：东财 历史日K 成交量/换手率 + 人气榜）
  var hd = sd.heat;
  var isHK = s.symbol && s.symbol.indexOf('.HK') >= 0;
  var volUnit = isHK ? '股' : '手';
  var heatHTML = '<div class="panel-card" id="sentHeat"><div class="panel-card-title">热度总览 <span class="src-tag">真实数据·东财</span></div>';
  if (hd) {
    // 成交活跃度（换手率%）：全市场通用的真实热度主指标，覆盖全部样本
    heatHTML += '<div class="cap-sub-label">成交活跃度（换手率%） <span class="src-tag">东财·真实</span></div>';
    heatHTML += (hd.turnoverTrend ? renderMiniTrendSVG(hd.turnoverTrend) : renderSkeletonMini('待接入'));
    if (hd.avgTurnover != null) {
      var lastTO = (hd.turnoverTrend && hd.turnoverTrend.length) ? hd.turnoverTrend[hd.turnoverTrend.length - 1] : null;
      heatHTML += '<span class="metric-ph-val">近30日均值 ' + hd.avgTurnover + '%' + (lastTO != null ? ' · 末值 ' + lastTO + '%' : '') + '</span>';
    }
    // 成交量趋势（真实 · 单位按市场：A股=手 / 港股=股）
    heatHTML += '<div class="cap-sub-label">成交量趋势（' + volUnit + '） <span class="src-tag">东财·真实</span></div>';
    heatHTML += (hd.volTrend ? renderMiniTrendSVG(hd.volTrend) : renderSkeletonMini('待接入'));
    // 异常放量日（真实 · 成交量相对前序滚动均线放大 >= 2 倍，运行时计算）
    var anoms = hd.anomalies || [];
    if (hd.volTrend) {
      heatHTML += '<div class="cap-sub-label">异常放量日（近30日，成交量 ≥ 前序 2 倍）</div>';
      if (anoms.length) {
        heatHTML += '<div class="op-anomaly-note">⚠️ ' + anoms.map(function (d) { return 'D' + (d + 1); }).join('、') + '</div>';
      } else {
        heatHTML += '<div class="placeholder-empty sm">近30日无异常放量</div>';
      }
    }
    // 市场关注度排名（东财人气榜，仅覆盖高关注个股，排名缺失≠数据缺失）
    heatHTML += '<div class="cap-sub-label">市场关注度排名 <span class="src-tag">东财人气榜</span></div>';
    if (hd.rank != null) {
      heatHTML += '<span class="metric-ph-val">全市场第 ' + hd.rank + ' 名</span>';
      if (hd.rankChg != null) {
        var hotUp = hd.rankChg >= 0;
        heatHTML += ' <span class="' + (hotUp ? 'op-lvl-bull' : 'op-lvl-bear') + '">' + (hotUp ? '↑升温 ' : '↓降温 ') + Math.abs(hd.rankChg) + '</span>';
      }
    } else {
      heatHTML += '<div class="placeholder-empty sm">未进入东财人气榜 TOP（非数据缺失，该榜仅覆盖高关注个股）</div>';
    }
    // 雪球/股吧帖子量（样本数据，非真实源，明确标注）
    if (hd.xueqiu) { heatHTML += '<div class="cap-sub-label">雪球帖子量（近30天·样本） <span class="src-tag sample">样本</span></div>' + renderOpinionTrendSVG(hd.xueqiu); }
    if (hd.guba) { heatHTML += '<div class="cap-sub-label">东方财富股吧帖子量（近30天·样本） <span class="src-tag sample">样本</span></div>' + renderOpinionTrendSVG(hd.guba); }
    // 小红书 / 抖音 / 百度 社媒平台热度（真实快照·非实时；无免费接口则待接入，见 social_data.js）
    // 注意：键名须与 social_data.js 的 schema 对齐（xiaohongshu / douyin / baidu）
    var soc = { xhs: sd.social && sd.social.xiaohongshu, dy: sd.social && sd.social.douyin, bd: sd.social && sd.social.baidu };
    var socAny = !!(soc.xhs || soc.dy || soc.bd);
    heatHTML += renderSocialPlatformCard('小红书', 'xhs', soc.xhs);
    heatHTML += renderSocialPlatformCard('抖音', 'dy', soc.dy);
    heatHTML += renderSocialPlatformCard('百度', 'bd', soc.bd);
    if (!socAny) {
      heatHTML += '<div class="placeholder-empty sm">社交平台（小红书 / 抖音 / 百度）当前均无可用数据：百度指数明确屏蔽金融类关键词，小红书 / 抖音需登录签名且反爬，已统一以「待接入」呈现；真实数据需后端抓取或官方数据合作后写入 social_data.js。</div>';
    }
    // 社媒多空
    if (hd.socialBullBear) {
      heatHTML += '<div class="cap-sub-label">社媒多空情绪</div>' +
        renderPercentBar('看多', hd.socialBullBear.bull, 'var(--up,#C0392B)') +
        renderPercentBar('看空', hd.socialBullBear.bear, 'var(--down,#1E8E5A)');
    }
  } else {
    heatHTML += renderSkeletonMini('待接入（暂无热度序列数据）');
  }
  heatHTML += '</div>';

  // 4. 相关新闻（含手动标注）
  var newsSorted = (sd.news || []).slice().sort(function (a, b) { return (b.time || '').localeCompare(a.time || ''); });
  var userMarks = sd.userMarks;
  var newsItems = newsSorted.map(function (n, i) {
    var cur = userMarks[i];
    var btns = ['利好', '利空', '中性'].map(function (m) {
      var active = cur === m ? ' active' : '';
      var c = m === '利好' ? 'op-mk-bull' : m === '利空' ? 'op-mk-bear' : 'op-mk-mid';
      return '<span class="op-mark-btn ' + c + active + '" onclick="markNewsSentiment(\'' + s.symbol + '\',' + i + ',\'' + m + '\')">' + m + '</span>';
    }).join('');
    return '<div class="op-news-item">' +
      '<div class="op-news-head"><span class="op-news-sent ' + opNewsSentClass(normSent(n.sentiment)) + '">' + opEsc(normSent(n.sentiment)) + '</span>' +
      '<span class="op-news-title">' + opEsc(n.title) + '</span>' +
      '<span class="op-news-time">' + opEsc(n.time) + '</span></div>' +
      '<div class="op-news-sum">' + opEsc(n.summary || '') + '</div>' +
      '<div class="op-news-foot"><span class="op-news-src">来源：' + opEsc(n.source || '') + '</span>' +
      '<span class="op-news-marks">我的标注：' + btns + '</span></div></div>';
  }).join('');
  var newsHTML = '<div class="panel-card" id="sentNews"><div class="panel-card-title">相关新闻' + (newsIsLive ? '' : sampleBadge) + '</div>' +
    (newsItems || '<div class="placeholder-empty sm">待接入新闻源</div>') + '</div>';

  // 5. 研报摘要
  var reportItems = (sd.reports || []).slice().sort(function (a, b) { return (b.date || '').localeCompare(a.date || ''); }).map(function (r) {
    return '<div class="op-report-item"><div class="op-report-head"><span class="op-rating ' + opRatingClass(r.rating) + '">' + opEsc(r.rating) + '</span>' +
      '<span class="op-report-title">' + opEsc(r.title) + '</span></div>' +
      '<div class="op-report-meta">机构：' + opEsc(r.broker) + ' · 目标价：' + (r.target_price != null ? '¥' + r.target_price : '—') + ' · ' + opEsc(r.date) + '</div>' +
      '<div class="op-report-sum">' + opEsc(r.summary || '') + '</div></div>';
  }).join('');
  var reportHTML = '<div class="panel-card" id="sentReports"><div class="panel-card-title">研报摘要（近 30 天）' + sampleBadge + '</div>' +
    (reportItems || '<div class="placeholder-empty sm">待接入券商研报</div>') + '</div>';

  // 6. 舆论事件标注
  var eventItems = (sd.events || []).slice().sort(function (a, b) { return (b.date || '').localeCompare(a.date || ''); }).map(function (e) {
    var sev = e.severity === 'high' ? 'op-ev-high' : 'op-ev-mid';
    return '<div class="op-event-item ' + sev + '"><span class="op-event-date">' + opEsc(e.date) + '</span>' +
      '<span class="op-event-type">' + opEsc(e.type) + '</span>' +
      '<span class="op-event-title">' + opEsc(e.title) + '</span></div>';
  }).join('');
  var eventHTML = '<div class="panel-card" id="sentEvents"><div class="panel-card-title">舆论事件标注' + sampleBadge + '</div>' +
    (eventItems || '<div class="placeholder-empty sm">暂无重大舆论事件</div>') + '</div>';

  // 7. 关联名人言论（样本 + 名人模块关联）
  var agg = ss.agg; var celebMerged = ss.celebMerged || [];
  var vclsShort = agg ? agg.vcls.replace('cel-agg-', '') : 'none';
  var aggHTML = '';
  if (agg) {
    aggHTML = '<div class="op-celeb-agg ' + vclsShort + '">' +
      '<div class="op-celeb-agg-head"><span class="op-celeb-agg-verdict">' + opEsc(agg.verdict) + '</span>' +
      '<span class="op-celeb-agg-count">共 ' + agg.total + ' 条关联言论</span></div>' +
      '<div class="op-celeb-bar"><span class="op-celeb-bar-seg bull" style="width:' + agg.bullPct + '%"></span>' +
      '<span class="op-celeb-bar-seg neu" style="width:' + agg.neuPct + '%"></span>' +
      '<span class="op-celeb-bar-seg bear" style="width:' + agg.bearPct + '%"></span></div>' +
      '<div class="op-celeb-agg-legend">利好 ' + agg.bull + ' · 中性 ' + agg.neutral + ' · 利空 ' + agg.bear + '</div>' +
      (agg.total > 0 ? '<div class="op-celeb-agg-note">注：对「' + opEsc(s.name) + '」关联言论的主动汇总，仅作信息参考，不构成投资建议。</div>' : '') +
      '</div>';
  }
  var celebItems = celebMerged.map(function (c) {
    var stCls = (c.stance === '看多' || c.stance === '中性偏多') ? 'op-sent-bull'
      : (c.stance === '看空' || c.stance === '中性偏空') ? 'op-sent-bear' : 'op-sent-mid';
    var stTag = c.stance ? ' · <span class="' + stCls + '">方向:' + opEsc(c.stance) + '</span>' : '';
    return '<div class="op-celeb-item"><div class="op-celeb-quote">“' + opEsc(c.quote) + '”</div>' +
      '<div class="op-celeb-meta"><b>' + opEsc(c.name) + '</b> · ' + opEsc(c.title) + ' · ' + opEsc(c.date) + ' · ' +
      '<span class="' + opNewsSentClass(c.sentiment) + '">' + opEsc(c.sentiment) + '</span>' + stTag + '</div></div>';
  }).join('');
  var celebHTML = '<div class="panel-card" id="sentCeleb"><div class="panel-card-title">关联名人言论<span class="example-badge">来自名人模块</span>' + sampleBadge + '</div>' +
    aggHTML + (celebItems || '<div class="placeholder-empty sm">暂无关联到该股票的名人观点</div>') + '</div>';

  // 8. 公司管理层公开言论（数据：window.MANAGEMENT_SPEECHES）
  var mgmtHTML = renderManagementSpeeches(s, mgmtList);

  el.innerHTML = renderSectionNav('sentNav', SENT_NAV_ITEMS) +
    '<div class="section-title">情绪面</div>' +
    '<div class="src-note">数据来源：<b>新闻 / 研报 / 事件 / 名人言论</b> 取自样本舆论（<code>OPINION_DATA</code>·离线）· <b>热度</b> 取自真实数据（东方财富）· <b>社交平台</b> 多数待接入或快照，不构成实时舆情</div>' +
    overviewHTML + manualHTML + radarHTML + heatHTML + newsHTML + reportHTML + eventHTML + celebHTML + mgmtHTML;
  initDetailNavSpy('sentNav', SENT_NAV_ITEMS);
}

// 公司管理层公开言论（数据：window.MANAGEMENT_SPEECHES，基于公开报道整理）

function getManagementSpeeches(symbol) {
  if (typeof MANAGEMENT_SPEECHES === 'undefined') return [];
  var list = MANAGEMENT_SPEECHES[symbol];
  return (list && list.length) ? list.slice() : [];
}


function mgmtDetailLink(sp, companyName) {
  if (sp.link) return sp.link;
  var q = sp.query || ((sp.speaker || '') + ' ' + (companyName || ''));
  return 'https://so.eastmoney.com/news/s?keyword=' + encodeURIComponent(q);
}


function renderManagementSpeeches(s, list) {
  var html = '<div class="panel-card" id="sentMgmt"><div class="panel-card-title">公司管理层公开言论 <span class="src-tag">公开报道整理</span></div>';
  if (!list || !list.length) {
    html += '<div class="placeholder-empty sm">暂无该公司管理层公开言论样本（可由 IR / 新闻源实时接入）</div></div>';
    return html;
  }
  var items = list.map(function (sp) {
    var link = mgmtDetailLink(sp, s.name);
    return '<div class="mgmt-item">' +
      '<div class="mgmt-head">' +
        '<span class="mgmt-speaker">' + opEsc(sp.speaker) + '</span>' +
        '<span class="mgmt-title">' + opEsc(sp.title) + '</span>' +
        '<span class="mgmt-date">' + opEsc(sp.date) + '</span>' +
      '</div>' +
      '<div class="mgmt-sum">' + opEsc(sp.summary) + '</div>' +
      '<div class="mgmt-foot">' +
        '<span class="mgmt-source">来源：' + opEsc(sp.source || '') + '</span>' +
        '<a class="mgmt-link" href="' + opEsc(link) + '" target="_blank" rel="noopener noreferrer">查看详情 ›</a>' +
      '</div>' +
    '</div>';
  }).join('');
  html += items + '</div>';
  return html;
}


function opRatingClass(r) {
  if (r === '买入' || r === '增持') return 'op-rating-bull';
  if (r === '减持' || r === '卖出') return 'op-rating-bear';
  return 'op-rating-mid';
}


function opNewsSentClass(sent) {
  if (sent === '利好') return 'op-sent-bull';
  if (sent === '利空') return 'op-sent-bear';
  return 'op-sent-mid';
}

// 用户在新闻上的手动标注 → 计算"用户个人判断"子指标

function opUserJudgement(s, od) {
  var marks = (s.opinion && s.opinion.userMarks) || {};
  var bull = 0, bear = 0, neu = 0;
  Object.keys(marks).forEach(function (k) {
    var m = marks[k];
    if (m === '利好') bull++; else if (m === '利空') bear++; else if (m === '中性') neu++;
  });
  var total = bull + bear + neu;
  if (total === 0) return { has: false, text: '暂无手动标注', cls: 'op-judge-none', bull: bull, bear: bear };
  // 净多空：利好-利空 映射到 0-100（50 为中性）
  var net = Math.round(50 + (bull - bear) / total * 50);
  var lvl = net >= 60 ? '偏乐观' : net <= 40 ? '偏悲观' : '中性';
  var cls = net >= 60 ? 'op-judge-bull' : net <= 40 ? 'op-judge-bear' : 'op-judge-mid';
  return { has: true, text: lvl + '（利好' + bull + '/利空' + bear + '/中性' + neu + '）', cls: cls, score: net, bull: bull, bear: bear, neu: neu };
}

// 用户点击新闻的 利好/利空/中性 按钮

function markNewsSentiment(symbol, idx, mark) {
  var s = null;
  if (typeof allStocks !== 'undefined') s = allStocks.find(function (x) { return x.symbol === symbol; });
  if (!s && typeof currentStockId !== 'undefined') s = allStocks.find(function (x) { return x.id === currentStockId; });
  if (!s) return;
  if (!s.opinion) s.opinion = {};
  if (!s.opinion.userMarks) s.opinion.userMarks = {};
  if (s.opinion.userMarks[idx] === mark) delete s.opinion.userMarks[idx];
  else s.opinion.userMarks[idx] = mark;
  // 逐条标注属用户情绪/舆论数据，须与 news 一起持久化（此前仅 saveSettings 会丢失）
  if (typeof saveFullData === 'function') saveFullData(s);
  renderSentimentPanel(s);
}

// 手动录入整体情绪研判（利好/利空/中性），纳入综合情绪评分

function setManualSentiment(symbol, val) {
  var s = null;
  if (typeof allStocks !== 'undefined') s = allStocks.find(function (x) { return x.symbol === symbol; });
  if (!s) return;
  if (!s.opinion) s.opinion = {};
  if (s.opinion.manualSentiment === val) {
    delete s.opinion.manualSentiment;
    delete s.opinion.manualScore;
  } else {
    s.opinion.manualSentiment = val;
    s.opinion.manualScore = val === '利好' ? 80 : val === '利空' ? 20 : 50;
    s.opinion.manualAt = new Date().toISOString().slice(0, 10);
  }
  if (typeof saveFullData === 'function') saveFullData(s);
  renderSentimentPanel(s);
}

// 手动录入舆论备注（自由文本），失焦即持久化

function setManualNote(symbol, val) {
  var s = null;
  if (typeof allStocks !== 'undefined') s = allStocks.find(function (x) { return x.symbol === symbol; });
  if (!s) return;
  if (!s.opinion) s.opinion = {};
  s.opinion.manualNote = val;
  if (!s.opinion.manualAt) s.opinion.manualAt = new Date().toISOString().slice(0, 10);
  if (typeof saveFullData === 'function') saveFullData(s);
  // 不重渲染：textarea 已失焦，避免跳动；备注已写入状态，下次渲染自动体现
}

// （原 renderOpinionPanel 已合并至 renderSentimentPanel —— 2026-07-19 情绪面/舆论面合并）



registerDetailTab('sent', '情绪面', renderSentimentPanel);
