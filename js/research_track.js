// ============= 研报跟踪模块（research_track.js） =============
// 前端渲染 + 挂载逻辑（vanilla JS，沿用项目「全局函数 + 全局变量」范式，不引入任何框架/构建）。
// 数据来源：js/research_reports.js 的全局 RESEARCH_REPORTS（前端只读，由抓取脚本写回）。
// 铁律：绝不伪造；解析失败/低置信度字段以 .rt-low-conf 角标标注。
//
// 依赖（需在 prototype.html 中于本文件之前加载）：real_data.js / js/research_reports.js
// 被调用点：js/panels_sent.js 的 renderSentimentPanel 末尾（加法挂载）。

// ---------- 共享常量 ----------
var DEFAULT_INSTITUTIONS = ["中信", "中金", "华泰", "国泰君安", "招商", "国盛", "天风", "高盛", "大摩", "小摩", "瑞银"];

// 评级序数（用于 diff 升降判定；与抓取脚本 norm_rating 对应）
var RATING_ORD = { "买入": 5, "增持": 4, "中性": 3, "减持": 2, "卖出": 1 };

// ---------- 最后抓取时间 工具 ----------
// 取某股票研报「最后抓取」时间：优先 entry.lastFetched（脚本实抓写入），
// 否则回退到数据文件 meta.generatedAt（文件整体生成时间，作为合理代理）。
function rtLastFetched(sym, entry) {
  var lf = entry && entry.lastFetched;
  if (!lf && typeof RESEARCH_REPORTS !== "undefined" && RESEARCH_REPORTS.meta) {
    lf = RESEARCH_REPORTS.meta.generatedAt;
  }
  return lf || null;
}

// ISO 时间格式化：'2026-08-04T23:02:18' -> '2026-08-04 23:02'；失败回退原串。
function rtFmtTime(iso) {
  if (!iso) return "—";
  var m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(iso);
  if (m) return m[1] + "-" + m[2] + "-" + m[3] + " " + m[4] + ":" + m[5];
  return iso;
}

// 安全重渲染（避免极端情况下 outerHTML 替换抛错打断交互）
function rtRerenderSafe(sym) {
  try { rtRerender(sym); } catch (e) {}
}

// ---------- T1 工具函数（照搬设计 §8，toPeriod 兼容 NeoData 的 Unix 秒） ----------

// 归季：Unix 秒 / 毫秒 / Date / ISO -> 'YYQn'（如 2026-04 -> '26Q2'）；失败返回 null。
function toPeriod(publishTime) {
  var d = null;
  if (publishTime == null) return null;
  if (typeof publishTime === "number") {
    // NeoData 返回 Unix 秒；若数值过大则视为毫秒
    var v = publishTime < 1e12 ? publishTime * 1000 : publishTime;
    d = new Date(v);
  } else if (typeof publishTime === "string") {
    if (/^\d{4}-\d{2}-\d{2}/.test(publishTime)) d = new Date(publishTime);
    else d = new Date(publishTime);
  } else {
    d = new Date(publishTime);
  }
  if (isNaN(d.getTime())) return null;
  var y = d.getFullYear(), m = d.getMonth() + 1, q = Math.ceil(m / 3);
  return (y % 100) + "Q" + q;
}

// 评级归一化 -> { rating, ord }
function normRating(raw) {
  if (!raw) return { rating: "中性", ord: 3 };
  if (/买入|buy|强推|strong\s*buy|推荐/i.test(raw)) return { rating: "买入", ord: 5 };
  if (/增持|overweight|add|加配/i.test(raw)) return { rating: "增持", ord: 4 };
  if (/中性|hold|neutral|持有|equal[\s.]*weight/i.test(raw)) return { rating: "中性", ord: 3 };
  if (/减持|underweight|reduce/i.test(raw)) return { rating: "减持", ord: 2 };
  if (/卖出|sell|strong\s*sell/i.test(raw)) return { rating: "卖出", ord: 1 };
  return { rating: "中性", ord: 3 };
}

// 字段置信度（R7）：评级+目标价+来源齐全 -> high；评级明确但缺其一 -> mid；否则 low。
// 注意：机构归属置信度由抓取脚本合并进 report.confidence（low=查询归属/弱解析）。
function fieldConfidence(rating, targetPrice, source) {
  var hasRating = !!rating;
  var hasTarget = !!(targetPrice && targetPrice.value != null);
  var hasSrc = !!(source && source.docId && source.publishTime);
  if (hasRating && hasTarget && hasSrc) return "high";
  if (hasRating && (hasTarget || hasSrc)) return "mid";
  return "low";
}

// ---------- 内部工具 ----------
function rtEsc(s) {
  if (s == null) return "";
  return String(s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function rtStripRisk(s) {
  return String(s == null ? "" : s)
    .replace(/^[\d]+[.、)）\s]*/, "")
    .replace(/[。.\s]+$/g, "")
    .trim();
}

function rtInstOrder(inst) {
  var i = DEFAULT_INSTITUTIONS.indexOf(inst);
  return i < 0 ? 999 : i;
}

function rtPeriodNum(p) {
  var m = /(\d+)Q(\d+)/.exec(p || "");
  return m ? parseInt(m[1], 10) * 4 + parseInt(m[2], 10) : 0;
}

function rtRatingCls(rating) {
  if (rating === "买入" || rating === "增持") return "bull";
  if (rating === "中性") return "mid";
  if (rating === "减持" || rating === "卖出") return "bear";
  return "mid";
}

function rtRatingBadge(rating) {
  return '<span class="rt-badge rt-rating-' + rtRatingCls(rating) + '">' + rtEsc(rating || "—") + "</span>";
}

// T7：研报类型角标（季报点评/年报点评/深度报告/首次覆盖/盈利预测/跟踪点评/其它）
function rtReportTypeBadge(t) {
  if (!t) return "";
  var cls = {
    "季报点评": "rt-type-q", "年报点评": "rt-type-y", "深度报告": "rt-type-d",
    "首次覆盖": "rt-type-f", "盈利预测": "rt-type-e", "跟踪点评": "rt-type-t", "其它": "rt-type-o"
  }[t] || "rt-type-o";
  return '<span class="rt-type-badge ' + cls + '">' + rtEsc(t) + "</span>";
}

// T7：原文形态标注（summary=原文摘要；fulltext=全文）
function rtTextKindLabel(kind) {
  if (kind === "fulltext") return '<span class="rt-kind-full">全文</span>';
  return '<span class="rt-kind-sum" title="点击来源链接查看完整原文">原文摘要</span>';
}

// diff 方向箭头：dir=up/down/flat；delta 为数值（带符号显示）；from/to 为文本（评级变化时展示）
function rtDiffArrow(dir, delta, cur, from, to) {
  if (dir === "up") {
    var d = (delta != null) ? " " + (cur || "") + (Number(delta) >= 0 ? "+" : "") + Number(delta).toFixed(2) : "";
    return '<span class="rt-diff-up" title="较上期上调">▲' + d + "</span>";
  }
  if (dir === "down") {
    var d2 = (delta != null) ? " " + (cur || "") + (Number(delta) >= 0 ? "+" : "") + Number(delta).toFixed(2) : "";
    return '<span class="rt-diff-down" title="较上期下调">▼' + d2 + "</span>";
  }
  if (from && to && from !== to) return '<span class="rt-diff-flat" title="评级变化">— ' + rtEsc(from) + "→" + rtEsc(to) + "</span>";
  return '<span class="rt-diff-flat" title="较上期无变化">—</span>';
}

// ---------- 全局状态 ----------
var _rtInstFilter = "ALL";        // 当前机构筛选：'ALL' 或某机构名
var _rtStockMap = {};              // symbol -> stock 对象（供筛选重渲染使用）
var _rtExpanded = {};              // sym_inst -> '1'/'0'：表格是否展开全部
var _rtFilterExpanded = {};        // symbol -> '1'/'0'：机构筛选是否展开 11 家
var _rtPrevById = {};              // report.id -> 上一期 report（供 diff/抽屉使用）
var _rtReportById = {};            // report.id -> report（供抽屉按 id 取数）
var _rtDrawerEl = null;            // 当前打开的抽屉 DOM（备用）
var _rtFetching = {};              // symbol -> true：该股票研报正在抓取中（loading 态）

// ---------- T3 主入口：研报跟踪卡片 ----------
function renderResearchTrackCard(s) {
  if (!s || !s.symbol) return "";
  _rtStockMap[s.symbol] = s;
  // 打开该股票详情时，若研报缺失/曾失败为空，best-effort 补齐（覆盖自选股从 localStorage 加载、未走 addStockByCode 的场景）
  if (typeof ensureResearchForStock === "function") {
    try { ensureResearchForStock(s); } catch (e) {}
  }
  var sym = s.symbol, name = s.name || "";
  var entry = (typeof RESEARCH_REPORTS !== "undefined" && RESEARCH_REPORTS.bySymbol)
    ? RESEARCH_REPORTS.bySymbol[sym] : undefined;

  // 最后抓取时间 + 抓取态
  var lfTxt = rtFmtTime(rtLastFetched(sym, entry));
  var isFetching = !!_rtFetching[sym];
  var hasData = !!entry && entry.initialized !== false && !entry.empty;

  var html = '<div class="rt-card" id="rtCard_' + rtEsc(sym) + '">';
  html += '<div class="panel-card-title">研报跟踪 <span class="src-tag">NeoData·真实</span>' +
    (typeof noteCardContextHTML === 'function' ? noteCardContextHTML('sent', sym, 'sent:research') : '') +
    (typeof getSectionExplainBtnHTML === 'function' ? getSectionExplainBtnHTML('sentiment') : '') + '</div>';

  // 顶部元信息行：最后抓取时间 + 单股「抓取新研报」按钮（仅数据态显示该按钮）
  html += '<div class="rt-meta-row">' +
    '<span class="rt-lastfetch"><span class="rt-lf-label">最后抓取</span> <b id="rtLf_' + rtEsc(sym) + '">' + rtEsc(lfTxt) + "</b></span>";
  if (hasData) {
    html += '<button class="rt-fetch-btn" id="rtFetchBtn_' + rtEsc(sym) + '"' +
      (isFetching ? " disabled" : "") +
      ' onclick="rtFetchNewResearch(\'' + rtEsc(sym) + "','" + rtEsc(name) + '\')">' +
      (isFetching ? "⏳ 抓取中…" : "🔄 抓取新研报") + "</button>";
  }
  html += "</div>";

  if (!entry || entry.initialized === false) {
    html += rtEmptyHTML(sym, name, false);
  } else if (entry.empty) {
    html += rtEmptyHTML(sym, name, true);
  } else {
    html += rtDataHTML(sym, entry);
  }

  // 全局操作行：一键为所有未抓取股票补齐研报（默认股/自选股/自定义股一视同仁）
  html += '<div class="rt-global-row">' +
    '<button class="rt-update-all-btn" onclick="rtUpdateAllUnfetched()">📡 更新全部未抓取股票的研报</button></div>';

  html += "</div>";
  return html;
}

// 空态（未初始化 / 已初始化无数据）
function rtEmptyHTML(sym, name, initialized) {
  var code = (sym || "").split(".")[0];
  var btn = '<button class="rt-init-btn" onclick="initFetchResearch(\'' + rtEsc(sym) + "',\'" + rtEsc(name) + "')\">"
    + (initialized ? "重新抓取" : "点击初始化") + "</button>";
  if (!initialized) {
    return '<div class="placeholder-empty rt-empty-body">'
      + '<div class="rt-empty-icon">📄</div>'
      + '<div class="rt-empty-title">暂无研报数据</div>'
      + '<div class="rt-empty-sub">该股票尚未抓取券商研报。点击初始化将从 NeoData 拉取真实研报（不编造）。</div>'
      + btn + "</div>";
  }
  return '<div class="placeholder-empty rt-empty-body">'
    + '<div class="rt-empty-icon">📭</div>'
    + '<div class="rt-empty-title">已初始化 · 暂无研报</div>'
    + '<div class="rt-empty-sub">已为「' + rtEsc(name) + '」建立研报位，但暂未抓到真实研报。请运行 '
    + '<code>python fetch_research_reports.py ' + rtEsc(code) + " " + rtEsc(name) + "</code> 后刷新，或点击重新抓取。</div>"
    + btn + "</div>";
}

// 有数据态
function rtDataHTML(sym, entry) {
  var reports = entry.reports || [];
  var html = "";
  // 构建 report 索引，供抽屉/对比按 id 取数
  _rtReportById = _rtReportById || {};
  reports.forEach(function (r) { if (r && r.id) _rtReportById[r.id] = r; });
  html += rtConsensusHTML(sym, entry.consensus, reports);
  html += rtFilterHTML(sym, reports);
  var groups = rtGroupByInstitution(reports);
  var showInsts = (_rtInstFilter === "ALL") ? Object.keys(groups) : [_rtInstFilter];
  showInsts.sort(function (a, b) { return rtInstOrder(a) - rtInstOrder(b); });
  if (!showInsts.length) {
    html += '<div class="placeholder-empty sm">该机构暂无研报数据</div>';
  }
  showInsts.forEach(function (inst) {
    var list = groups[inst];
    if (!list || !list.length) return;
    html += rtInstitutionGroupHTML(sym, inst, list);
  });
  html += '<div class="rt-foot">低置信度（<span class="rt-low-conf-inline">?</span>）表示机构归属或字段解析较弱'
    + '（NeoData 未暴露券商元数据，归属为最佳努力推断）。所有数据均来自 NeoData 真实研报，未编造。</div>';
  return html;
}

// 共识汇总条（v3：单行 5 段 · 分隔）。由研报列表实时计算；无共识时显示空态。
// 多研报聚合（NOT just reports[0]），并在末尾附逐来源 provenance 标签（无源结论禁令）。
function rtConsensusHTML(sym, c, reports) {
  if (!c) {
    return '<div class="rt-cv3-empty">该股票暂无机构评级目标价共识</div>';
  }
  var now = new Date();
  var WINDOW = 180 * 24 * 3600 * 1000; // 近 6 月窗口（毫秒）
  var n6 = 0;
  var ords = [];
  var tpVals = [];
  var curCount = {};
  (reports || []).forEach(function (r) {  // 遍历全部研报（多源合并），而非仅 reports[0]
    var pt = r.source && r.source.publishTime;
    if (pt) {
      var d = new Date(pt);
      if (!isNaN(d.getTime()) && (now.getTime() - d.getTime()) <= WINDOW) n6++;
    }
    if (r.rating && RATING_ORD[r.rating]) ords.push(RATING_ORD[r.rating]);
    var tp = r.targetPrice;
    if (tp && tp.value != null) {
      tpVals.push(tp.value);
      var cur = tp.currency || "¥";
      curCount[cur] = (curCount[cur] || 0) + 1;
    }
  });
  // 平均评级：RATING_ORD 中位 -> 取整 -> 映射回中文
  var avgRating = "—";
  if (ords.length) {
    ords.sort(function (a, b) { return a - b; });
    var median = (ords.length % 2)
      ? ords[(ords.length - 1) / 2]
      : (ords[ords.length / 2 - 1] + ords[ords.length / 2]) / 2;
    var ordRounded = Math.max(1, Math.min(5, Math.round(median)));
    var MAP = { "5": "买入", "4": "增持", "3": "中性", "2": "减持", "1": "卖出" };
    avgRating = MAP[String(ordRounded)] || "—";
  }
  // 平均目标价：有效目标价算术平均（2 位），币种取最高频
  var avgTp = "—";
  if (tpVals.length) {
    var sum = 0; tpVals.forEach(function (v) { sum += v; });
    var cur = "¥", maxc = 0;
    Object.keys(curCount).forEach(function (k) { if (curCount[k] > maxc) { maxc = curCount[k]; cur = k; } });
    avgTp = cur + (sum / tpVals.length).toFixed(2);
  }
  var upd = c.lastUpdated || "—";
  // 来源链：惰性取 hxFacts，逐篇研报标源（避免裸读全局，满足无源结论禁令）
  var provHtml = "";
  if (typeof hxFacts === "function" && sym) {
    try {
      var f = hxFacts(sym);
      var basedOn = [];
      if (f && f.reports) {
        f.reports.forEach(function (rp) {
          var src = rp && rp.source;
          if (src && src.ref) basedOn.push(src);
        });
      }
      if (!basedOn.length && f && f.consensus && f.consensus.lastUpdated) {
        basedOn.push({ type: "research_report", ref: "研报一致预期聚合", date: f.consensus.lastUpdated, confidence: "medium" });
      }
      if (basedOn.length && typeof hxProvTags === "function") provHtml = hxProvTags(basedOn);
    } catch (e) {}
  }
  var html = '<div class="rt-consensus rt-cv3">'
    + '<span class="rt-cv3-cell">近 6 月 <b>' + n6 + "</b> 篇研报</span>"
    + '<span class="rt-cv3-sep">·</span>'
    + '<span class="rt-cv3-cell">平均评级 <b>' + rtEsc(avgRating) + "</b></span>"
    + '<span class="rt-cv3-sep">·</span>'
    + '<span class="rt-cv3-cell">平均目标价 <b>' + rtEsc(avgTp) + "</b></span>"
    + '<span class="rt-cv3-sep">·</span>'
    + '<span class="rt-cv3-cell">NeoData</span>'
    + '<span class="rt-cv3-sep">·</span>'
    + '<span class="rt-cv3-cell">更新 ' + rtEsc(upd) + "</span>"
    + "</div>"
    + provHtml;
  return html;
}

// 由单篇研报构造 provenance 信封（raw entry.reports 的 source 含 broker/publishTime）
function rtReportSrc(r) {
  if (!r) return null;
  var s = r.source || {};
  var ref = (s.broker || r.institution || "研报") + (s.publishTime ? " " + s.publishTime : "");
  return { type: "research_report", ref: ref.trim() || "研报", date: s.publishTime || null, url: s.url || null, confidence: r.confidence || "medium" };
}

// 机构筛选器（v3：默认仅显示有数据的机构 + 「全部」；右侧展开按钮切换 11 家，localStorage 记忆）
function rtFilterHTML(sym, reports) {
  var counts = {};
  (reports || []).forEach(function (r) {
    if (r.institution) counts[r.institution] = (counts[r.institution] || 0) + 1;
  });
  var expanded = (_rtFilterExpanded[sym] === "1")
    || (function () { try { return localStorage.getItem("rtFilterExpand_" + sym) === "1"; } catch (e) { return false; } })();
  _rtFilterExpanded[sym] = expanded ? "1" : "0";
  var hasData = DEFAULT_INSTITUTIONS.filter(function (i) { return (counts[i] || 0) > 0; });
  var shown = expanded ? DEFAULT_INSTITUTIONS : hasData;

  var html = '<div class="rt-filter">';
  html += rtFilterChip("ALL", "全部", sym, (reports || []).length);
  shown.forEach(function (inst) {
    var cnt = counts[inst] || 0;
    var title = cnt > 0 ? (inst + "：" + cnt + " 篇研报")
      : (inst + "：暂无数据（NeoData 未返回 / 机构归属未识别，不编造）");
    html += rtFilterChip(inst, inst, sym, cnt, title);
  });
  html += '<button class="rt-filter-toggle" onclick="rtToggleFilterExpand(\'' + rtEsc(sym) + '\')">'
    + (expanded ? "▴ 收起" : "▾ 展开全部 11 家") + "</button>";
  html += "</div>";
  return html;
}

// 切换机构筛选「展开 11 家」状态并持久化
function rtToggleFilterExpand(sym) {
  var cur = _rtFilterExpanded[sym] === "1";
  _rtFilterExpanded[sym] = cur ? "0" : "1";
  try { localStorage.setItem("rtFilterExpand_" + sym, _rtFilterExpanded[sym]); } catch (e) {}
  rtRerender(sym);
}

function rtFilterChip(val, label, sym, cnt, title) {
  var active = (_rtInstFilter === val) ? " active" : "";
  var tt = title ? ' title="' + rtEsc(title) + '"' : "";
  return '<button class="rt-filter-chip' + active + '"' + tt + ' onclick="rtSetInstFilter(\'' + rtEsc(val) + "','" + rtEsc(sym) + "')\">"
    + rtEsc(label) + ' <span class="rt-filter-cnt">' + cnt + "</span></button>";
}

// 按机构分组（组内按 period 升序、publishTime 升序）
function rtGroupByInstitution(reports) {
  var g = {};
  (reports || []).forEach(function (r) {
    (g[r.institution] = g[r.institution] || []).push(r);
  });
  Object.keys(g).forEach(function (k) {
    g[k].sort(function (a, b) {
      var p = rtPeriodNum(a.period) - rtPeriodNum(b.period);
      if (p !== 0) return p;
      var pa = (a.source && a.source.publishTime) || "", pb = (b.source && b.source.publishTime) || "";
      return pa < pb ? -1 : pa > pb ? 1 : 0;
    });
  });
  return g;
}

// 单机构分组（v3：横向表格 + 整表上方 1 条 vs 上期趋势线）
function rtInstitutionGroupHTML(sym, inst, list) {
  var html = '<div class="rt-group">';
  html += '<div class="rt-group-head">'
    + '<span class="rt-pill rt-pill-inst">' + rtEsc(inst) + "</span>"
    + '<span class="rt-pill rt-pill-cnt">' + list.length + " 篇</span>";
  if (inst === "大摩") {
    html += '<span class="rt-pill rt-pill-ms" title="大摩（摩根士丹利）：NeoData 未暴露券商元数据，归属为最佳努力推断">Morgan Stanley</span>';
  }
  html += "</div>";
  // J5 OQ5：整表上方 1 条 vs 上期趋势线（最近一期 vs 上一期）
  var desc = list.slice().sort(function (a, b) {
    var p = rtPeriodNum(b.period) - rtPeriodNum(a.period);
    if (p !== 0) return p;
    var pa = (a.source && a.source.publishTime) || "", pb = (b.source && b.source.publishTime) || "";
    return pb < pa ? -1 : pb > pa ? 1 : 0;
  });
  if (desc.length) {
    var cur = desc[0], prev = desc.length > 1 ? desc[1] : null;
    html += rtDiffStripHTML(computeDiff(prev, cur), cur);
  }
  html += rtTableHTML(sym, inst, list);
  html += "</div>";
  return html;
}

// I3：vs 上期 对比条（位于 .rt-period-head 之上，显眼大字）
function rtDiffStripHTML(diff, r) {
  if (!diff) return "";
  if (diff.first) {
    return '<div class="rt-diff-strip rt-diff-strip-first">首期研报 · 暂无对比</div>';
  }
  var parts = [];
  // 评级升/降
  var rDir = diff.ratingDir;
  if (rDir === "up") parts.push('<span class="rt-ds-item rt-ds-up">▲评级升</span>');
  else if (rDir === "down") parts.push('<span class="rt-ds-item rt-ds-down">▼评级降</span>');
  else parts.push('<span class="rt-ds-item rt-ds-flat">—评级平</span>');
  // 目标价 +/-%（计算 (cur-prev)/prev）
  if (diff.tpDelta != null && diff.tpPrev != null && diff.tpPrev !== 0) {
    var pct = (diff.tpDelta / diff.tpPrev) * 100;
    var sign = diff.tpDelta >= 0 ? "+" : "";
    var tpCls = diff.tpDelta > 0 ? "rt-ds-up" : diff.tpDelta < 0 ? "rt-ds-down" : "rt-ds-flat";
    parts.push('<span class="rt-ds-item ' + tpCls + '">目标价 ' + sign + diff.tpDelta.toFixed(2)
      + "（" + sign + pct.toFixed(1) + "%）</span>");
  } else if (diff.tpDelta != null) {
    var s2 = diff.tpDelta >= 0 ? "+" : "";
    var c2 = diff.tpDelta > 0 ? "rt-ds-up" : diff.tpDelta < 0 ? "rt-ds-down" : "rt-ds-flat";
    parts.push('<span class="rt-ds-item ' + c2 + '">目标价 ' + s2 + diff.tpDelta.toFixed(2) + "</span>");
  } else {
    parts.push('<span class="rt-ds-item rt-ds-flat">目标价 —</span>');
  }
  // 风险增减（净值）
  var ra = (diff.risksAdded && diff.risksAdded.length) || 0;
  var rr = (diff.risksRemoved && diff.risksRemoved.length) || 0;
  var net = ra - rr;
  if (net > 0) parts.push('<span class="rt-ds-item rt-ds-up">＋' + net + " 风险</span>");
  else if (net < 0) parts.push('<span class="rt-ds-item rt-ds-down">－' + Math.abs(net) + " 风险</span>");
  else parts.push('<span class="rt-ds-item rt-ds-flat">风险 0</span>');
  // 估值法变化
  if (diff.valChanged) parts.push('<span class="rt-ds-item rt-ds-val">Δ估值法</span>');
  else parts.push('<span class="rt-ds-item rt-ds-flat">估值法 —</span>');
  return '<div class="rt-diff-strip">' + parts.join('<span class="rt-ds-sep">｜</span>') + "</div>";
}

// I2：核心观点深底区块（3 行内折叠；confidence=low 附「AI 抽取·仅供参考」；缺数据显示灰态）
function rtCoreViewHTML(coreView) {
  if (!coreView || !coreView.text) {
    return '<div class="rt-section rt-core-view rt-core-view-empty">'
      + '<div class="rt-cv-label">核心观点</div>'
      + '<div class="rt-cv-text rt-cv-muted">暂无核心观点</div></div>';
  }
  var cls = "rt-section rt-core-view";
  if (coreView.text.length > 180) cls += " rt-cv-clamp";
  var note = (coreView.confidence === "low")
    ? '<span class="rt-cv-note">AI 抽取·仅供参考</span>' : "";
  return '<div class="' + cls + '">'
    + '<div class="rt-cv-label">核心观点 ' + note + '</div>'
    + '<div class="rt-cv-text">' + rtEsc(coreView.text) + '</div></div>';
}

// 单期卡片（v2：已退役，v3 改为横向表格 rtTableHTML）。保留签名以避免破坏其它引用。
function rtPeriodCardHTML(sym, r, diff) {
  return "<!-- v3: 表格模式 -->";
}

// ---------- T4 diff 计算（同机构时间轴上最近一期） ----------
function computeDiff(prev, cur) {
  if (!prev) return { first: true, ratingDir: "flat", tpDir: "flat", tpDelta: null, risksAdded: [], risksRemoved: [], valChanged: false, ratingFrom: null, ratingTo: cur.rating };
  var d = {};
  // 评级升降
  var pOrd = RATING_ORD[prev.rating] || 3, cOrd = RATING_ORD[cur.rating] || 3;
  d.ratingDir = cOrd > pOrd ? "up" : cOrd < pOrd ? "down" : "flat";
  d.ratingFrom = prev.rating; d.ratingTo = cur.rating;
  // 目标价涨跌
  var pt = (prev.targetPrice && prev.targetPrice.value != null) ? prev.targetPrice.value : null;
  var ct = (cur.targetPrice && cur.targetPrice.value != null) ? cur.targetPrice.value : null;
  d.tpPrev = pt; d.tpCur = ct;
  if (pt != null && ct != null) {
    d.tpDelta = +(ct - pt).toFixed(2);
    d.tpDir = d.tpDelta > 0 ? "up" : d.tpDelta < 0 ? "down" : "flat";
  } else {
    d.tpDelta = null; d.tpDir = "flat";
  }
  // 风险点增删（按归一化文本比对）
  var ps = (prev.riskPoints || []).map(rtStripRisk);
  var cs = (cur.riskPoints || []).map(rtStripRisk);
  d.risksAdded = cs.filter(function (x) { return ps.indexOf(x) < 0; });
  d.risksRemoved = ps.filter(function (x) { return cs.indexOf(x) < 0; });
  // 估值方法变化
  d.valChanged = (prev.valuationMethod || "") !== (cur.valuationMethod || "");
  return d;
}

// ---------- T5 交互：筛选 / 重渲染 / 初始化 ----------
function rtSetInstFilter(inst, sym) {
  _rtInstFilter = inst;
  rtRerender(sym);
}

function rtRerender(sym) {
  var s = _rtStockMap[sym];
  var host = document.getElementById("rtCard_" + sym);
  if (s && host) host.outerHTML = renderResearchTrackCard(s);
}

// 初始化 / 抓取触发：优先 POST /api/fetch_research，file:// 无后端则降级建空结构。
// onDone(ok, data)：抓取结束回调（成功 ok=true 且 data 为返回研报结构；失败 ok=false）。
function initFetchResearch(symbol, name, silent, onDone) {
  function done(ok, data) {
    if (typeof onDone === "function") { try { onDone(ok, data); } catch (e) {} }
  }
  if (typeof RESEARCH_REPORTS === "undefined") { done(false, null); return; }
  if (!RESEARCH_REPORTS.bySymbol) RESEARCH_REPORTS.bySymbol = {};
  var fallback = function (msg) {
    // 防御：已有真实研报时不覆盖（避免抓取失败/令牌过期把静态好数据清成 empty）
    var existing = RESEARCH_REPORTS.bySymbol[symbol];
    var hasGood = existing && existing.reports && existing.reports.length > 0;
    if (!hasGood) {
      RESEARCH_REPORTS.bySymbol[symbol] = { initialized: true, empty: true, reports: [] };
    }
    if (!silent && typeof showToast === "function") {
      showToast(hasGood
        ? "研报实时抓取未返回新数据，保留已有研报"
        : "请运行 python fetch_research_reports.py " + (symbol || "").split(".")[0] + " " + (name || "") + " 后刷新");
    }
    rtRerender(symbol);
    done(false, existing);
  };
  if (typeof location === "undefined" || location.protocol.indexOf("http") !== 0) {
    fallback("file://");
    return;
  }
  try {
    fetch("/api/fetch_research", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ symbol: symbol, name: name })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.ok && j.data) {
        RESEARCH_REPORTS.bySymbol[symbol] = j.data;
        rtRerender(symbol);
        if (!silent && typeof showToast === "function") showToast("研报数据已更新");
        done(true, j.data);
      } else {
        var err = (j && j.tokenExpired) ? "NeoData 令牌已过期，请重新授权后重试" : (j && j.error ? j.error : "no-data");
        if (!silent && typeof showToast === "function") showToast(err);
        fallback(err);
      }
    }).catch(function (e) { fallback(String(e)); });
  } catch (e) {
    fallback(String(e));
  }
}

// 单股「抓取新研报」：带 loading 态 + 抓取后 toast，并刷新「最后抓取」时间。
function rtFetchNewResearch(symbol, name) {
  if (_rtFetching[symbol]) return;
  _rtFetching[symbol] = true;
  rtRerenderSafe(symbol);   // 立即进入「⏳ 抓取中…」态
  initFetchResearch(symbol, name, true, function (ok, data) {
    _rtFetching[symbol] = false;
    rtRerenderSafe(symbol); // 退出 loading 态（成功则数据+lastFetched 已更新）
    if (typeof showToast === "function") {
      if (ok && data) {
        var n = (data.reports && data.reports.length) || 0;
        showToast(n ? ("已更新研报（" + n + " 篇）") : "已重新抓取，但该股票暂无可解析研报");
      } else {
        showToast("抓取未返回新数据，保留已有研报");
      }
    }
  });
}

// 全局「更新全部未抓取股票的研报」：统计未抓取数量并提示，复用 ensureResearchForAll
// 对【默认股 / 自选股 / 自定义股】一视同仁地补齐（与窗口 load 时的自动补齐逻辑一致）。
function rtUpdateAllUnfetched() {
  var n = 0;
  if (typeof allStocks !== "undefined" && Array.isArray(allStocks)
      && typeof RESEARCH_REPORTS !== "undefined" && RESEARCH_REPORTS.bySymbol) {
    n = allStocks.filter(function (s) {
      var e = s && RESEARCH_REPORTS.bySymbol[s.symbol];
      return !(e && e.reports && e.reports.length > 0);
    }).length;
  }
  if (typeof showToast === "function") {
    showToast(n > 0 ? ("正在为 " + n + " 只未抓取股票拉取研报…") : "所有股票均已抓取研报 ✓");
  }
  if (typeof ensureResearchForAll === "function") ensureResearchForAll();
}

// 新股票接入挂载点（由 js/data.js 的 addStockByCode 调用）：建空结构使卡片显示
// 「已初始化·暂无研报」，不阻塞加股流程；若后端可用则 best-effort 异步抓取。
//
// 2026-08-04 重构：取消「默认持仓 vs 后加股票」的差别对待。
// 统一入口 ensureResearchForStock 对【默认股 / 自选股 / 自定义股】一视同仁：
//   - 已有真实研报 -> 跳过（不重复抓）
//   - 缺失 / 曾失败残留 empty:true -> 本会话 best-effort 抓取一次（_rtAutoAttempted 节流防循环）
// 这样打开任意股票详情（含自选股）都会自动尝试补齐研报，不再「默认股有、自选股无」。
var _rtAutoAttempted = {};

function ensureResearchForStock(s) {
  if (!s || !s.symbol) return;
  if (typeof RESEARCH_REPORTS === "undefined" || !RESEARCH_REPORTS.bySymbol) return;
  if (_rtAutoAttempted[s.symbol]) return;               // 本会话已尝试过，避免重复/循环
  var entry = RESEARCH_REPORTS.bySymbol[s.symbol];
  var hasGood = entry && entry.reports && entry.reports.length > 0;
  if (hasGood) return;                                  // 已有真实研报，无需再抓
  _rtAutoAttempted[s.symbol] = true;                    // 标记已尝试（含曾失败空态，给一次重试机会）
  if (typeof location !== "undefined" && location.protocol.indexOf("http") === 0) {
    if (typeof initFetchResearch === "function") {
      try { initFetchResearch(s.symbol, s.name || "", true); } catch (e) {}
    }
  }
}

// 对全部持仓（默认 + 自选 + 自定义）统一补抓研报，消除差别对待。
// 仅对「缺数据」的股票发起抓取，并对并发做轻量错峰，避免一次性打爆 NeoData。
function ensureResearchForAll() {
  if (typeof allStocks === "undefined" || !Array.isArray(allStocks)) return;
  var need = allStocks.filter(function (s) {
    if (!s || !s.symbol) return false;
    if (typeof RESEARCH_REPORTS === "undefined" || !RESEARCH_REPORTS.bySymbol) return false;
    var e = RESEARCH_REPORTS.bySymbol[s.symbol];
    return !(e && e.reports && e.reports.length > 0);
  });
  need.forEach(function (s, i) {
    setTimeout(function () { ensureResearchForStock(s); }, i * 400);
  });
}

function initResearchTrackForStock(stock) {
  if (!stock || !stock.symbol) return;
  if (typeof RESEARCH_REPORTS === "undefined") return;
  if (!RESEARCH_REPORTS.bySymbol) RESEARCH_REPORTS.bySymbol = {};
  // 不再预置 empty 结构（避免与自动抓取冲突），统一交给 ensure 逻辑 best-effort 抓取。
  ensureResearchForStock(stock);
}

// 应用启动后对所有持仓统一补抓一次（默认股/自选股/自定义股一视同仁）。
// 监听一次 load 即可，此时 allStocks 已构建、RESEARCH_REPORTS 已加载。
if (typeof window !== "undefined") {
  window.addEventListener("load", function () { ensureResearchForAll(); });
}

// =====================================================================
// v3 新增：横向表格 / 列高亮 / 展开全部 / 研报抽屉
// =====================================================================

// 表头日期 MM-DD 提取（YYYY-MM-DD -> MM-DD）
function rtMmDd(pt) {
  var m = /^\d{4}-(\d{2})-(\d{2})/.exec(pt || "");
  return m ? (m[1] + "-" + m[2]) : (pt || "—");
}

// 横向表格：默认 5 列（period 降序），6 行字段。整列 hover 高亮。
function rtTableHTML(sym, inst, list) {
  if (!list || !list.length) return "";
  // 降序排序（最近在前），并构建「上一期」映射（供 diff 与抽屉）
  var sorted = list.slice().sort(function (a, b) {
    var p = rtPeriodNum(b.period) - rtPeriodNum(a.period);
    if (p !== 0) return p;
    var pa = (a.source && a.source.publishTime) || "", pb = (b.source && b.source.publishTime) || "";
    return pb < pa ? -1 : pb > pa ? 1 : 0;
  });
  _rtPrevById = _rtPrevById || {};
  sorted.forEach(function (r, i) {
    _rtPrevById[r.id] = (i + 1 < sorted.length) ? sorted[i + 1] : null;
  });
  var key = sym + "_" + inst;
  var expanded = (_rtExpanded[key] === "1")
    || (function () { try { return localStorage.getItem("rtExpanded_" + sym + "_" + inst) === "1"; } catch (e) { return false; } })();
  _rtExpanded[key] = expanded ? "1" : "0";
  var shown = expanded ? sorted : sorted.slice(0, 5);
  var total = sorted.length;
  if (!shown.length) return "";

  var html = '<div class="rt-table-wrap">';
  html += '<table class="rt-table" onmouseover="rtTableHover(event)" onmouseout="rtTableHoverOut(event)">';

  // 表头双行：上行 period，下行 MM-DD
  html += '<thead><tr class="rt-table-head1">';
  html += '<th class="rt-table-corner" data-col="0">字段 \\ 期</th>';
  shown.forEach(function (r, i) {
    html += '<th data-col="' + (i + 1) + '">' + rtEsc(r.period || "—") + "</th>";
  });
  html += '</tr><tr class="rt-table-head2">';
  html += '<th class="rt-table-corner2" data-col="0"></th>';
  shown.forEach(function (r, i) {
    html += '<th class="rt-table-date" data-col="' + (i + 1) + '">' + rtEsc(rtMmDd(r.source && r.source.publishTime)) + "</th>";
  });
  html += "</tr></thead><tbody>";

  // 行 1：季度
  html += '<tr class="rt-tr-field" data-field="季度"><th class="rt-rowlabel" data-col="0">季度</th>';
  shown.forEach(function (r, i) {
    html += '<td data-col="' + (i + 1) + '">' + rtEsc(r.period || "—") + "</td>";
  });
  html += "</tr>";

  // 行 1b：研报类型（T7）
  html += '<tr class="rt-tr-field" data-field="类型"><th class="rt-rowlabel" data-col="0">类型</th>';
  shown.forEach(function (r, i) {
    html += '<td class="rt-td-type" data-col="' + (i + 1) + '">' + rtReportTypeBadge(r.reportType) + "</td>";
  });
  html += "</tr>";

  // 行 2：评级（徽章 + diff 角标）
  html += '<tr class="rt-tr-field" data-field="评级"><th class="rt-rowlabel" data-col="0">评级</th>';
  shown.forEach(function (r, i) {
    var diff = computeDiff(_rtPrevById[r.id], r);
    html += '<td data-col="' + (i + 1) + '">' + rtRatingBadge(r.rating)
      + rtDiffArrow(diff.ratingDir, null, null, diff.ratingFrom, diff.ratingTo)
      + (r.confidence === "low" ? '<span class="rt-low-conf" title="低置信度：机构归属或字段解析较弱">?</span>' : "") + "</td>";
  });
  html += "</tr>";

  // 行 3：目标价（币种数字 + diff）；缺失时诚实标注「— 未披露」（K3）
  html += '<tr class="rt-tr-field" data-field="目标价"><th class="rt-rowlabel" data-col="0">目标价</th>';
  shown.forEach(function (r, i) {
    var diff = computeDiff(_rtPrevById[r.id], r);
    var tp = r.targetPrice;
    var tpCell;
    if (tp && tp.value != null) {
      tpCell = rtEsc(tp.currency || "¥") + Number(tp.value).toFixed(2);
    } else {
      // K3：缺失不编造，明确标注「未披露」并附 tooltip
      tpCell = '<span class="rt-tp-missing" title="券商原文未给数字目标价，以原研报为准">— 未披露</span>';
    }
    html += '<td data-col="' + (i + 1) + '">'
      + tpCell
      + rtDiffArrow(diff.tpDir, diff.tpDelta, tp && tp.currency ? tp.currency : "¥") + "</td>";
  });
  html += "</tr>";

  // 行 4：估值方法（长可换行，valChanged 加 Δ）
  html += '<tr class="rt-tr-field" data-field="估值方法"><th class="rt-rowlabel" data-col="0">估值方法</th>';
  shown.forEach(function (r, i) {
    var diff = computeDiff(_rtPrevById[r.id], r);
    html += '<td class="rt-td-vm" data-col="' + (i + 1) + '">'
      + (r.valuationMethod ? rtEsc(r.valuationMethod) : "—")
      + (diff.valChanged ? '<span class="rt-diff-flat" title="估值方法变化">Δ</span>' : "") + "</td>";
  });
  html += "</tr>";

  // 行 5：风险点（每条 chip [+1]/[-1]/[·]，总条数 chip 弹抽屉）
  html += '<tr class="rt-tr-field" data-field="风险点"><th class="rt-rowlabel" data-col="0">风险点</th>';
  shown.forEach(function (r, i) {
    var diff = computeDiff(_rtPrevById[r.id], r);
    var risks = r.riskPoints || [];
    var chips = "";
    risks.forEach(function (rk) {
      var k = rtStripRisk(rk);
      var added = diff.risksAdded && diff.risksAdded.indexOf(k) >= 0;
      var removed = diff.risksRemoved && diff.risksRemoved.indexOf(k) >= 0;
      var cls = added ? "up" : (removed ? "down" : "");
      var mark = added ? "+1" : (removed ? "-1" : "·");
      chips += '<span class="rt-risk-chip rt-risk-' + cls + '">[' + mark + "] " + rtEsc(rk) + "</span>";
    });
    html += '<td class="rt-td-risk" data-col="' + (i + 1) + '" onclick="openResearchDrawer(\''
      + rtEsc(r.id) + "','risk')\" title=\"点击查看风险点详情\">"
      + (chips || '<span class="rt-muted">无披露</span>')
      + '<div class="rt-risk-total" onclick="openResearchDrawer(\'' + rtEsc(r.id) + "','risk')\">[" + risks.length + " 项▾]</div>"
      + "</td>";
  });
  html += "</tr>";

  // 行 6：核心观点（概要 + 展开摘要链接 + 原文形态标注 T7）
  html += '<tr class="rt-tr-field" data-field="核心观点"><th class="rt-rowlabel" data-col="0">核心观点</th>';
  shown.forEach(function (r, i) {
    var cv = (r.coreView && r.coreView.text) ? r.coreView.text : "";
    var summ = cv ? cv.slice(0, 60) + (cv.length > 60 ? "…" : "") : "—";
    html += '<td class="rt-td-cv" data-col="' + (i + 1) + '">' + rtEsc(summ)
      + " " + rtTextKindLabel(r.textKind)
      + '<a class="rt-cv-expand" onclick="openResearchDrawer(\'' + rtEsc(r.id) + "','coreView')\">▾ 展开摘要</a>"
      + (typeof hxProvTag === "function" ? hxProvTag(rtReportSrc(r), { prefix: "来源：" }) : "") + "</td>";
  });
  html += "</tr>";

  html += "</tbody></table>";

  // 展开全部 N 篇（仅当 > 5 篇时显示）
  if (total > 5) {
    var label = expanded ? "▴ 收起（显示前 5 篇）" : ("▾ 展开全部 " + total + " 篇");
    html += '<button class="rt-table-expand" onclick="rtToggleExpand(\'' + rtEsc(sym) + "','" + rtEsc(inst) + '\')">' + label + "</button>";
  }
  html += "</div>";
  return html;
}

// 列高亮（hover 整列）
function rtTableHover(e) {
  var el = e.target;
  while (el && el !== e.currentTarget && !(el.getAttribute && el.getAttribute("data-col") != null)) el = el.parentNode;
  if (!el || !el.getAttribute) return;
  var col = el.getAttribute("data-col");
  var tbl = e.currentTarget;
  if (!tbl || col == null) return;
  var cells = tbl.querySelectorAll('[data-col="' + col + '"]');
  for (var i = 0; i < cells.length; i++) cells[i].classList.add("rt-table__col--hover");
}
function rtTableHoverOut(e) {
  var tbl = e.currentTarget;
  if (!tbl) return;
  var cells = tbl.querySelectorAll(".rt-table__col--hover");
  for (var i = 0; i < cells.length; i++) cells[i].classList.remove("rt-table__col--hover");
}

// 切换表格展开全部 / 收起前 5 篇，并持久化
function rtToggleExpand(sym, inst) {
  var key = sym + "_" + inst;
  var cur = _rtExpanded[key] === "1";
  _rtExpanded[key] = cur ? "0" : "1";
  try { localStorage.setItem("rtExpanded_" + sym + "_" + inst, _rtExpanded[key]); } catch (e) {}
  rtRerender(sym);
}

// 研报详情抽屉（J3）：右侧 380px，金色竖条；× / 遮罩 / ESC 关闭
function openResearchDrawer(reportOrId, field) {
  var r = (typeof reportOrId === "object") ? reportOrId
    : (_rtReportById && _rtReportById[reportOrId]) || null;
  if (!r) return;
  var prev = (_rtPrevById && _rtPrevById[r.id]) || null;
  var diff = computeDiff(prev, r);

  var cv = (r.coreView && r.coreView.text) ? r.coreView.text : "";
  var html = '<div class="rt-drawer-sec"><h4>核心观点 '
    + ((r.coreView && r.coreView.confidence === "low") ? '<span class="rt-cv-note">AI 抽取·仅供参考</span>' : "")
    + "</h4><div class=\"rt-drawer-cv\">" + rtEsc(cv || "暂无核心观点") + "</div>"
    + (typeof hxProvTag === "function" ? hxProvTag(rtReportSrc(r), { prefix: "来源：" }) : "") + "</div>";

  html += '<div class="rt-drawer-sec"><h4>估值方法</h4><div class="rt-drawer-vm">'
    + (r.valuationMethod ? rtEsc(r.valuationMethod) : "—")
    + (diff.valChanged ? ' <span class="rt-diff-flat" title="估值方法变化">Δ</span>' : "") + "</div></div>";

  var risks = r.riskPoints || [];
  html += '<div class="rt-drawer-sec"><h4>风险点' + (risks.length ? ("（" + risks.length + " 项）") : "") + "</h4>";
  if (risks.length) {
    html += '<ul class="rt-drawer-risk">';
    risks.forEach(function (rk) {
      var k = rtStripRisk(rk);
      var added = diff.risksAdded && diff.risksAdded.indexOf(k) >= 0;
      var removed = diff.risksRemoved && diff.risksRemoved.indexOf(k) >= 0;
      var cls = added ? "rt-risk-up" : (removed ? "rt-risk-down" : "");
      var mark = added ? "＋" : (removed ? "－" : "·");
      html += '<li class="' + cls + '">' + mark + " " + rtEsc(rk) + "</li>";
    });
    html += "</ul>";
  } else {
    html += '<div class="rt-muted">无披露</div>';
  }
  html += "</div>";

  var src = r.source || {};
  var hasRaw = !!src.rawText;
  html += '<div class="rt-drawer-sec rt-drawer-src"><h4>来源 ' + rtTextKindLabel(r.textKind) + '</h4>';
  if (src.url && src.url !== "#") {
    html += '<a href="' + rtEsc(src.url) + '" target="_blank" rel="noopener noreferrer">' + rtEsc(src.title || "未命名研报") + " ↗</a>";
  } else {
    html += "<span>" + rtEsc(src.title || "未命名研报") + "</span>";
  }
  if (r.textKind !== "fulltext") {
    html += '<div class="rt-drawer-note">原文摘要（NeoData 仅返回摘要），点击上方链接查看完整原文。</div>';
  }
  html += '<div class="rt-drawer-meta">docId: ' + rtEsc(src.docId || "—")
    + (src.publishTime ? (" · " + rtEsc(src.publishTime)) : "") + "</div>";
  // K1：下载研报原文（总有此按钮，即使有外链也允许备份）
  html += '<div class="rt-drawer-actions">'
    + '<button type="button" class="rt-dl-btn" onclick="rtDownloadDoc(\'' + rtEsc(r.id) + '\')">⬇ 下载研报原文</button>'
    + "</div></div>";
  // K3：原文已存档时加数据备注
  if (hasRaw) {
    html += '<div class="rt-drawer-sec rt-drawer-note">数据备注：原文已存档（docId: '
      + rtEsc(src.docId || "—") + '），目标价以原研报为准</div>';
  }

  var overlay = document.createElement("div");
  overlay.className = "rt-drawer-overlay";
  var panel = document.createElement("div");
  panel.className = "rt-drawer";
  panel.innerHTML = '<div class="rt-drawer-head"><span class="rt-drawer-title">研报详情 · '
    + rtEsc(r.institution || "") + " " + rtEsc(r.period || "") + '</span>'
    + '<span class="rt-drawer-close" title="关闭">×</span></div>'
    + '<div class="rt-drawer-body">' + html + "</div>";
  document.body.appendChild(overlay);
  document.body.appendChild(panel);

  requestAnimationFrame(function () { overlay.classList.add("rt-open"); panel.classList.add("rt-open"); });

  function closeDrawer() {
    overlay.classList.remove("rt-open");
    panel.classList.remove("rt-open");
    setTimeout(function () {
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      if (panel.parentNode) panel.parentNode.removeChild(panel);
    }, 260);
    document.removeEventListener("keydown", onKey);
  }
  function onKey(e) { if (e.key === "Escape") closeDrawer(); }
  overlay.addEventListener("click", closeDrawer);
  panel.querySelector(".rt-drawer-close").addEventListener("click", closeDrawer);
  document.addEventListener("keydown", onKey);
  _rtDrawerEl = panel;
}

// K1：下载研报原文为 Markdown（元数据头 + 原文 rawText）。总是可用（有外链也允许备份）。
// 入参可为 report 对象或 report.id（按 _rtReportById 解析）。绝不编造：缺字段以「—」占位。
function rtDownloadDoc(arg) {
  var r = (typeof arg === "object") ? arg : (_rtReportById && _rtReportById[arg]) || null;
  if (!r) return;
  var src = r.source || {};
  var tp = r.targetPrice || {};
  var lines = [];
  lines.push("# 研报原文备份");
  lines.push("");
  lines.push("**标题**：" + (src.title || "未命名研报"));
  lines.push("**机构**：" + (r.institution || "—"));
  lines.push("**docId**：" + (src.docId || "—"));
  lines.push("**发布时间**：" + (src.publishTime || "—"));
  lines.push("**评级**：" + (r.rating || "—"));
  var tpStr = (tp.value != null) ? (tp.currency || "") + Number(tp.value).toFixed(2) : "— 未披露";
  lines.push("**目标价**：" + tpStr);
  lines.push("**核心观点**：" + ((r.coreView && r.coreView.text) ? r.coreView.text : "—"));
  lines.push("**风险点**：");
  var risks = r.riskPoints || [];
  if (risks.length) {
    risks.forEach(function (rk) { lines.push("- " + rk); });
  } else {
    lines.push("- 无披露");
  }
  lines.push("");
  lines.push("---");
  lines.push("");
  lines.push("## 原文");
  lines.push("");
  lines.push(src.rawText || "（原文未存档）");
  var md = lines.join("\n");
  var blob = new Blob([md], { type: "text/markdown" });
  var url = URL.createObjectURL(blob);
  var shortId = (src.docId || "").replace(/[^A-Za-z0-9]/g, "").slice(-8);
  var fname = "研报_" + (r.institution || "未知机构") + "_" + (shortId || "nodoc") + ".md";
  var a = document.createElement("a");
  a.href = url;
  a.download = fname;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
}
