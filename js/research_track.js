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

// T6/R1：NeoData 研报全文安全清洗。
// 风险：rawText 含 <footer> 免责声明 / markdown 表格 / 可能的 script/style 残留。
// 策略：① 去 <footer>/<script>/<style> 噪声 → ② 整体 hxEsc 转义（任何残留标签不执行）→
//        ③ 转义文本上做 markdown-lite（标题/表格/段落）→ ④ 超 8000 字截断 + 「展开全部」。
// 绝不编造；XSS 防护优先。
var RT_FULLTEXT_LIMIT = 8000;
function rtSanitizeFullText(raw, noTruncate, rid) {
  if (!raw) return '<span class="rt-muted">原文未存档</span>';
  var s = String(raw);
  // ① 去噪
  s = s.replace(/<footer[\s\S]*?<\/footer>/gi, '')
       .replace(/<script[\s\S]*?<\/script>/gi, '')
       .replace(/<style[\s\S]*?<\/style>/gi, '');
  // ② 整体转义（与 provenance_ui.hxEsc 同口径，缺则内联兜底）
  if (typeof hxEsc === 'function') s = hxEsc(s);
  else s = s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  // ③ markdown-lite（在已转义文本上）
  var lines = s.split(/\r?\n/);
  var out = [];
  var tableBuf = [];
  function flushTable() {
    if (tableBuf.length) {
      out.push('<pre class="rt-ft-table">' + tableBuf.join('\n') + '</pre>');
      tableBuf = [];
    }
  }
  lines.forEach(function (ln) {
    var t = ln.trim();
    if (/^\|.*\|$/.test(t)) { tableBuf.push(t); return; }   // 表格行缓冲（保留对齐感，不解析单元格）
    flushTable();
    if (/^#{1,6}\s+/.test(t)) {
      var lvl = (t.match(/^#+/) || ['#'])[0].length;
      var htag = (lvl >= 2) ? 'h5' : 'h4';
      out.push('<' + htag + '>' + t.replace(/^#+\s+/, '') + '</' + htag + '>');
    } else if (t === '') {
      out.push('<br>');
    } else {
      out.push('<p class="rt-ft-p">' + t + '</p>');
    }
  });
  flushTable();
  var fullHtml = out.join('');
  // ④ 长度上限（默认 8000 字，文件级截断 + 展开全部）
  if (!noTruncate && raw.length > RT_FULLTEXT_LIMIT) {
    var headHtml = rtSanitizeFullText(raw.slice(0, RT_FULLTEXT_LIMIT), true, rid);
    return headHtml
      + '<div class="rt-ft-more">…（已截断，原文共 ' + raw.length + ' 字）</div>'
      + '<button type="button" class="rt-ft-expand" onclick="rtExpandFullText(\'' + rtEsc(rid || '') + '\', this)">展开全部 ' + raw.length + ' 字</button>';
  }
  return fullHtml;
}

// T6/R1：点击「展开全部」后，从已加载的研报对象取回原文全量重渲染（仍走 rtSanitizeFullText 转义路径，无 XSS）。
function rtExpandFullText(rid, btn) {
  var r = (_rtReportById && _rtReportById[rid]) || null;
  if (!r || !btn || !btn.parentNode) return;
  var src = r.source || {};
  btn.parentNode.innerHTML = rtSanitizeFullText(src.rawText, true);
}

// 规范化外链：抓取源（东方财富/腾讯自选股）的 source.url 有时只给裸主机名（无协议头），
// 直接当 href 会被浏览器当作相对路径解析成 http://localhost:xxxx/xxx（本地地址）而打不开。
// 缺 http(s):// 协议头时自动补 https://，使其指向外站原文。
function rtNormUrl(u) {
  if (u == null) return "";
  u = String(u).trim();
  if (u === "" || u === "#") return "";
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) return u;        // 已有协议头
  if (u.indexOf("//") === 0) return "https:" + u;          // //host 形式
  return "https://" + u.replace(/^\/+/, "");                // 裸主机名 / 路径
}

// 币种符号映射（新数据 currency 字段为 CNY/HKD/USD，需转符号显示）
function rtCurSym(c) {
  if (c === "HKD") return "HK$";
  if (c === "USD") return "$";
  if (c === "CNY") return "¥";
  return c || "¥";
}

// 归一化单篇研报到前端兼容字段（新数据源：publishDate / pdfUrl / eps / observationPoints，无 period/source.publishTime/valuationMethod）
// 仅做字段补全，绝不编造；缺失字段保持 null/—。
function rtNormReport(r) {
  if (!r || r.__norm) return r;
  r.__norm = true;
  if (!r.period && r.publishDate) r.period = toPeriod(r.publishDate);
  if (!r.source) r.source = {};
  if (!r.source.publishTime) r.source.publishTime = r.publishDate || "";
  if (!r.confidence) {
    if (r.coreView && r.coreView.confidence) r.confidence = r.coreView.confidence;
    else if (r.pdfUrl) r.confidence = "high";
    else if (r.textKind === "dehydrated") r.confidence = "mid";
    else r.confidence = "mid";
  }
  return r;
}

// 来源标签（按 provider 动态：eastmoney → 东方财富；tencent → 腾讯自选股）
function rtProviderLabel(entry) {
  var reps = (entry && entry.reports) || [];
  var em = false, tx = false;
  reps.forEach(function (r) { var p = r.source && r.source.provider; if (p === "eastmoney") em = true; if (p === "tencent") tx = true; });
  if (em && tx) return "真实研报·东财/腾讯";
  if (em) return "真实研报·东方财富";
  if (tx) return "真实研报·腾讯自选股";
  return "真实研报";
}

function rtStripRisk(s) {
  return String(s == null ? "" : s)
    .replace(/^[\d]+[.、)）\s]*/, "")
    .replace(/[。.\s]+$/g, "")
    .trim();
}

// 「重点机构」识别规则：免费源（东财A股 / 腾讯港股）里头部券商真实机构名多为全名，
// 用子串+别名映射匹配（如「中信证券股份有限公司」含「中信」；「摩根士丹利」=大摩；「高盛高华/Goldman」=高盛）。
// 注：A股免费档基本不含中信/中金/招商等头部（见 MEMORY 红线条款），本规则在港股腾讯源中能命中，A股为空属诚实降级，绝不编造。
var KEY_INST_RULES = [
  { key: "中信",     test: function (n) { return n.indexOf("中信") >= 0; } },
  { key: "中金",     test: function (n) { return n.indexOf("中金") >= 0 || n.indexOf("国际金融") >= 0; } },
  { key: "招商",     test: function (n) { return n.indexOf("招商") >= 0; } },
  { key: "华泰",     test: function (n) { return n.indexOf("华泰") >= 0; } },
  { key: "国泰君安", test: function (n) { return n.indexOf("国泰君安") >= 0; } },
  { key: "国盛",     test: function (n) { return n.indexOf("国盛") >= 0; } },
  { key: "天风",     test: function (n) { return n.indexOf("天风") >= 0; } },
  { key: "高盛",     test: function (n) { return n.indexOf("高盛") >= 0 || /goldman/i.test(n); } },
  { key: "大摩",     test: function (n) { return n.indexOf("摩根士丹利") >= 0; } },
  { key: "小摩",     test: function (n) { return n.indexOf("摩根大通") >= 0; } },
  { key: "瑞银",     test: function (n) { return n.indexOf("瑞银") >= 0 || /ubs/i.test(n); } }
];
function rtInstIsKey(inst) {
  if (!inst) return false;
  var n = String(inst);
  for (var i = 0; i < KEY_INST_RULES.length; i++) if (KEY_INST_RULES[i].test(n)) return true;
  return false;
}
function rtInstOrder(inst) {
  if (!inst) return 999;
  var n = String(inst);
  for (var i = 0; i < KEY_INST_RULES.length; i++) if (KEY_INST_RULES[i].test(n)) return i;
  return 999;
}
// 运行时并入 NeoData 头部机构 enrichment（fetch_research_neodata.py 生成）。
// 仅执行一次；按 id 去重，绝不覆盖东财/腾讯已有数据。
var _rtNeodataMerged = false;
function rtMergeNeodata(entry) {
  if (_rtNeodataMerged || typeof RESEARCH_REPORTS_NEODATA === "undefined") return;
  _rtNeodataMerged = true;
  var neo = (RESEARCH_REPORTS_NEODATA.bySymbol) || {};
  for (var sym in neo) {
    var reps = (neo[sym].reports) || [];
    if (!RESEARCH_REPORTS.bySymbol[sym]) RESEARCH_REPORTS.bySymbol[sym] = { reports: [] };
    var gexist = {};
    RESEARCH_REPORTS.bySymbol[sym].reports.forEach(function (r) { if (r && r.id) gexist[r.id] = 1; });
    reps.forEach(function (r) { if (r && r.id && !gexist[r.id]) RESEARCH_REPORTS.bySymbol[sym].reports.push(r); });
    if (entry && entry.reports && entry !== RESEARCH_REPORTS.bySymbol[sym]) {
      var eexist = {};
      entry.reports.forEach(function (r) { if (r && r.id) eexist[r.id] = 1; });
      reps.forEach(function (r) { if (r && r.id && !eexist[r.id]) entry.reports.push(r); });
    }
  }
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

// T7：原文形态标注（fulltext=已下全文；abstract=东方财富摘要；dehydrated=腾讯脱水）
function rtTextKindLabel(kind) {
  if (kind === "fulltext") return '<span class="rt-kind-full" title="已下载并解析东方财富 PDF 全文">全文PDF</span>';
  if (kind === "dehydrated") return '<span class="rt-kind-dehyd" title="腾讯自选股脱水研报（免费接口不提供单篇原文深链）">脱水</span>';
  return '<span class="rt-kind-sum" title="东方财富原文摘要；可点「查看原文」跳转真实 PDF">摘要</span>';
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
var _rtFetching = {};              // symbol -> true：该股票研报正在抓取中（loading 态）
var _rtSortMode = "time";          // 研报排列：'time'=按时间次序(默认) / 'inst'=按机构(公司)分组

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
  html += '<div class="panel-card-title">研报跟踪 <span class="src-tag">' + rtProviderLabel(entry) + '</span>' +
    (typeof noteCardContextHTML === 'function' ? noteCardContextHTML('sent', sym, 'sent:research') : '') +
    (typeof getSectionExplainBtnHTML === 'function' ? getSectionExplainBtnHTML('sentiment') : '') +
    (typeof getSectionDataRigorBtnHTML === 'function' ? getSectionDataRigorBtnHTML('sentiment', sym) : '') + '</div>';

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

  // 全局操作行：一键为所有未抓取股票补齐研报（全部股票一视同仁）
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
      + '<div class="rt-empty-sub">该股票尚未抓取券商研报。点击初始化将从东方财富/腾讯自选股拉取真实研报（不编造）。</div>'
      + btn + "</div>";
  }
  return '<div class="placeholder-empty rt-empty-body">'
    + '<div class="rt-empty-icon">📭</div>'
    + '<div class="rt-empty-title">已初始化 · 暂无研报</div>'
    + '<div class="rt-empty-sub">已为「' + rtEsc(name) + '」建立研报位，但暂未抓到真实研报。请运行 '
    + '<code>python fetch_research_reports_em.py --symbol ' + rtEsc(code) + " " + rtEsc(name) + "</code> 后刷新，或点击重新抓取。</div>"
    + btn + "</div>";
}

// 有数据态
function rtDataHTML(sym, entry) {
  rtMergeNeodata(entry);   // 并入 NeoData 头部机构研报（仅一次，按 id 去重）
  var reports = entry.reports || [];
  reports.forEach(rtNormReport);   // 补全 period/publishTime/confidence（绝不编造，仅派生）
  var html = "";
  // 构建 report 索引，供抽屉/对比按 id 取数
  _rtReportById = _rtReportById || {};
  reports.forEach(function (r) { if (r && r.id) _rtReportById[r.id] = r; });
  var consensus = entry.consensus || { lastUpdated: (typeof RESEARCH_REPORTS !== "undefined" && RESEARCH_REPORTS.meta ? RESEARCH_REPORTS.meta.generatedAt : null) };
  html += rtConsensusHTML(sym, consensus, reports);
  html += rtSortToggleHTML(sym);
  var filtered = rtFilterReportsByInst(reports);
  if (_rtSortMode === "time") {
    html += rtTimeViewHTML(sym, filtered);
  } else {
    html += rtFilterHTML(sym, reports);
    var groups = rtGroupByInstitution(filtered);
    var _counts = {};
    filtered.forEach(function (r) { if (r.institution) _counts[r.institution] = (_counts[r.institution] || 0) + 1; });
    var showInsts = (_rtInstFilter === "ALL") ? Object.keys(groups)
      : (_rtInstFilter === "__KEY__") ? Object.keys(groups).filter(function (inst) { return rtInstIsKey(inst); })
      : [_rtInstFilter];
    showInsts.sort(function (a, b) { return (_counts[b] || 0) - (_counts[a] || 0) || (a < b ? -1 : a > b ? 1 : 0); });
    if (!showInsts.length) {
      html += '<div class="placeholder-empty sm">该机构暂无研报数据</div>';
    }
    showInsts.forEach(function (inst) {
      var list = groups[inst];
      if (!list || !list.length) return;
      html += rtInstitutionGroupHTML(sym, inst, list);
    });
  }
  html += '<div class="rt-foot">低置信度（<span class="rt-low-conf-inline">?</span>）表示机构归属或字段解析较弱'
    + '（解析较弱的字段以「?」标注）。所有数据均来自东方财富（A股）/腾讯自选股（港股）真实研报，未编造。</div>';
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
    + '<span class="rt-cv3-cell">东财/腾讯</span>'
    + '<span class="rt-cv3-sep">·</span>'
    + '<span class="rt-cv3-cell">更新 ' + rtEsc(upd) + "</span>"
    + "</div>"
    + provHtml;
  return html;
}

// 由单篇研报构造 provenance 信封（真实字段：institution / publishDate）
function rtReportSrc(r) {
  if (!r) return null;
  var s = r.source || {};
  var ref = (r.institution || "研报") + (r.publishDate ? " " + r.publishDate : "");
  return { type: "research_report", ref: ref.trim() || "研报", date: r.publishDate || null, url: s.url || r.pdfUrl || null, confidence: r.confidence || "medium" };
}

// 机构筛选器（v3：按真实机构全名统计；默认显示篇数 Top8 + 「全部」，展开显示全部机构）
function rtFilterHTML(sym, reports) {
  var counts = {};
  (reports || []).forEach(function (r) {
    if (r.institution) counts[r.institution] = (counts[r.institution] || 0) + 1;
  });
  var allInsts = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; });
  var expanded = (_rtFilterExpanded[sym] === "1")
    || (function () { try { return stateGet("rtFilterExpand_" + sym) === "1"; } catch (e) { return false; } })();
  _rtFilterExpanded[sym] = expanded ? "1" : "0";
  var TOP = 8;
  var shown = expanded ? allInsts : allInsts.slice(0, TOP);

  var html = '<div class="rt-filter">';
  html += rtFilterChip("ALL", "全部", sym, (reports || []).length);
  // 「重点机构」快捷筛选：仅显示命中 KEY_INST_RULES 的机构组（与 rtInstIsKey 对应）
  var keyCount = (reports || []).filter(function (r) { return rtInstIsKey(r.institution); }).length;
  if (keyCount > 0) {
    html += rtFilterChip("__KEY__", "★ 重点机构", sym, keyCount, "中信/中金/招商/华泰/国泰君安/国盛/天风/高盛/大摩/小摩/瑞银：" + keyCount + " 篇");
  }
  shown.forEach(function (inst) {
    var cnt = counts[inst] || 0;
    html += rtFilterChip(inst, inst, sym, cnt, inst + "：" + cnt + " 篇研报");
  });
  if (allInsts.length > TOP) {
    html += '<button class="rt-filter-toggle" onclick="rtToggleFilterExpand(\'' + rtEsc(sym) + '\')">'
      + (expanded ? "▴ 收起" : "▾ 展开全部 " + allInsts.length + " 家") + "</button>";
  }
  html += "</div>";
  return html;
}

// 切换机构筛选「展开 11 家」状态并持久化
function rtToggleFilterExpand(sym) {
  var cur = _rtFilterExpanded[sym] === "1";
  _rtFilterExpanded[sym] = cur ? "0" : "1";
  try { stateSet("rtFilterExpand_" + sym, _rtFilterExpanded[sym]); } catch (e) {}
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
  var star = rtInstIsKey(inst) ? '<span class="rt-pill-star" title="重点机构（中信/中金/招商/华泰/国泰君安/国盛/天风/高盛/大摩/小摩/瑞银）">★</span>' : "";
  var html = '<div class="rt-group">';
  html += '<div class="rt-group-head">'
    + star
    + '<span class="rt-pill rt-pill-inst">' + rtEsc(inst) + "</span>"
    + '<span class="rt-pill rt-pill-cnt">' + list.length + " 篇</span>";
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
          : "请运行 python fetch_research_reports_em.py --symbol " + (symbol || "").split(".")[0] + " " + (name || "") + " 后刷新");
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
        var err = (j && j.tokenExpired) ? "抓取服务令牌已过期，请重新授权后重试" : (j && j.error ? j.error : "no-data");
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
// 对全部股票一视同仁地补齐（与窗口 load 时的自动补齐逻辑一致）。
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
// 2026-08-04 重构：取消股票分层差别对待。
// 统一入口 ensureResearchForStock 对全部股票一视同仁：
//   - 已有真实研报 -> 跳过（不重复抓）
//   - 缺失 / 曾失败残留 empty:true -> 本会话 best-effort 抓取一次（_rtAutoAttempted 节流防循环）
// 这样打开任意股票详情都会自动尝试补齐研报，不再出现部分股票缺研报的情况。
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

// 对全部持仓统一补抓研报，消除差别对待。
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

// 应用启动后对所有持仓统一补抓一次（全部股票一视同仁）。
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

// 表行开标签辅助（字段名 + 整列 hover 用 data-col=0）
function rtRowOpen(label) {
  return '<tr class="rt-tr-field" data-field="' + rtEsc(label) + '"><th class="rt-rowlabel" data-col="0">' + rtEsc(label) + "</th>";
}

// 季度标签：'26Q2' -> '2026 Q2'；其它/无法解析原样返回
function rtPeriodLabel(p) {
  var m = /^(\d{2})Q(\d)$/.exec(p || "");
  if (!m) return p || "—";
  return "20" + m[1] + " Q" + m[2];
}

// 字段行（评级/目标价/3年EPS/研报标题/风险点/观察点/作者/原文）——从 rtTableHTML 抽出，
// 供「按公司」与「按时间（季度分组）」两视图复用，保证字段口径完全一致。
// 入参 shown：已排序、已切片、已设置 _rtPrevById 的研报列表；依赖模块全局 _rtPrevById/computeDiff。
function rtFieldRowsHTML(shown) {
  var html = "";
  // 行 1：评级（徽章 + diff 角标）
  html += rtRowOpen("评级");
  shown.forEach(function (r, i) {
    var diff = computeDiff(_rtPrevById[r.id], r);
    html += '<td data-col="' + (i + 1) + '">' + rtRatingBadge(r.rating)
      + rtDiffArrow(diff.ratingDir, null, null, diff.ratingFrom, diff.ratingTo)
      + (r.confidence === "low" ? '<span class="rt-low-conf" title="低置信度：机构归属或字段解析较弱">?</span>' : "") + "</td>";
  });
  html += "</tr>";
  // 行 2：目标价（币种符号 + diff）；缺失时诚实标注「— 未披露」（K3）
  html += rtRowOpen("目标价");
  shown.forEach(function (r, i) {
    var diff = computeDiff(_rtPrevById[r.id], r);
    var tp = r.targetPrice;
    var tpCell;
    if (tp && tp.value != null) {
      tpCell = rtCurSym(tp.currency) + Number(tp.value).toFixed(2);
    } else {
      tpCell = '<span class="rt-tp-missing" title="券商原文未给数字目标价，以原研报为准">— 未披露</span>';
    }
    html += '<td data-col="' + (i + 1) + '">'
      + tpCell
      + rtDiffArrow(diff.tpDir, diff.tpDelta, tp && tp.currency ? rtCurSym(tp.currency) : "¥") + "</td>";
  });
  html += "</tr>";
  // 行 3：3 年 EPS（当年/次年/后年；A股来自东方财富盈利预测，缺失诚实标 —）
  html += rtRowOpen("3年EPS");
  shown.forEach(function (r, i) {
    var eps = r.eps;
    if (!eps) { html += '<td data-col="' + (i + 1) + '"><span class="rt-muted">—</span></td>'; return; }
    var parts = [["当年", eps.thisYear], ["次年", eps.nextYear], ["后年", eps.nextTwoYear]]
      .map(function (p) { return p[0] + ":" + (p[1] != null ? Number(p[1]).toFixed(2) : "—"); });
    html += '<td class="rt-td-eps" data-col="' + (i + 1) + '">' + parts.join(" / ") + "</td>";
  });
  html += "</tr>";
  // 行 4：研报标题（真实原文标题 + 原文形态标注 + 来源 provenance）
  html += rtRowOpen("研报标题");
  shown.forEach(function (r, i) {
    var title = (r.source && r.source.title) ? r.source.title : "未命名研报";
    html += '<td class="rt-td-title" data-col="' + (i + 1) + '">' + rtEsc(title)
      + " " + rtTextKindLabel(r.textKind)
      + (typeof hxProvTag === "function" ? hxProvTag(rtReportSrc(r), { prefix: "来源：" }) : "") + "</td>";
  });
  html += "</tr>";
  // 行 5：风险点（每条 chip [+1]/[-1]/[·]；结构化列表已完整展现，不再弹抽屉）
  html += rtRowOpen("风险点");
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
    html += '<td class="rt-td-risk" data-col="' + (i + 1) + '">'
      + (chips || '<span class="rt-muted">无披露</span>')
      + (risks.length ? '<div class="rt-risk-total">[' + risks.length + " 项]</div>" : "")
      + "</td>";
  });
  html += "</tr>";
  // 行 6：观察点（honest — 当缺失；真实抓取极少）
  html += rtRowOpen("观察点");
  shown.forEach(function (r, i) {
    var obs = r.observationPoints || [];
    html += '<td class="rt-td-obs" data-col="' + (i + 1) + '">'
      + (obs.length ? rtEsc(obs.join("；")) : '<span class="rt-muted">—</span>') + "</td>";
  });
  html += "</tr>";
  // 行 7：作者（A股有；港股脱水为空 → —）
  html += rtRowOpen("作者");
  shown.forEach(function (r, i) {
    html += '<td class="rt-td-author" data-col="' + (i + 1) + '">'
      + (r.author ? rtEsc(r.author) : '<span class="rt-muted">—</span>') + "</td>";
  });
  html += "</tr>";
  // 行 8：原文（A股东财 → 真实 PDF 深链；NeoData 头部机构 → 诚实标全文无深链；港股脱水 → 无原文链）
  html += rtRowOpen("原文");
  shown.forEach(function (r, i) {
    var prov = (r.source && r.source.provider) || "";
    var url = rtNormUrl(r.pdfUrl || (r.source && r.source.url));
    if (r.pdfUrl) {
      html += '<td data-col="' + (i + 1) + '"><a class="rt-org-link" href="' + rtEsc(url)
        + '" target="_blank" rel="noopener noreferrer">查看研报原文 ↗</a></td>';
    } else if (prov === "neodata") {
      html += '<td data-col="' + (i + 1) + '"><span class="rt-muted" title="NeoData 头部机构全文（腾讯系免费聚合搜索；无独立 PDF 深链，评级/目标价/风险点为真实解析）">全文·无原文深链</span></td>';
    } else if (r.textKind === "dehydrated") {
      html += '<td data-col="' + (i + 1) + '"><span class="rt-muted" title="腾讯自选股脱水研报，免费接口不提供单篇原文深链">脱水·无原文链</span></td>';
    } else {
      html += '<td data-col="' + (i + 1) + '"><span class="rt-muted">—</span></td>';
    }
  });
  html += "</tr>";
  return html;
}

// 横向表格：默认 5 列（发布日期降序），结构化字段行。整列 hover 高亮。
// 真实字段（publishDate / pdfUrl / 评级 / 目标价 / eps / 核心观点 / 风险点 / 观察点 / 作者）。
function rtTableHTML(sym, inst, list) {
  if (!list || !list.length) return "";
  // 降序排序（最近在前），并构建「上一期」映射（供 diff 与抽屉）
  var sorted = list.slice().sort(function (a, b) {
    // 重点机构优先（与「之前逻辑重点获取7家机构」意图一致）
    var ka = rtInstIsKey(a.institution) ? 0 : 1, kb = rtInstIsKey(b.institution) ? 0 : 1;
    if (ka !== kb) return ka - kb;
    var oa = rtInstOrder(a.institution), ob = rtInstOrder(b.institution);
    if (oa !== ob) return oa - ob;
    var pa = a.publishDate || (a.source && a.source.publishTime) || "", pb = b.publishDate || (b.source && b.source.publishTime) || "";
    if (pa !== pb) return pb < pa ? -1 : pb > pa ? 1 : 0;
    var p = rtPeriodNum(b.period) - rtPeriodNum(a.period);
    return p;
  });
  _rtPrevById = _rtPrevById || {};
  sorted.forEach(function (r, i) {
    rtNormReport(r);   // 防御：确保 period/publishTime 派生到位
    _rtPrevById[r.id] = (i + 1 < sorted.length) ? sorted[i + 1] : null;
  });
  var key = sym + "_" + inst;
  var expanded = (_rtExpanded[key] === "1")
    || (function () { try { return stateGet("rtExpanded_" + sym + "_" + inst) === "1"; } catch (e) { return false; } })();
  _rtExpanded[key] = expanded ? "1" : "0";
  var shown = expanded ? sorted : sorted.slice(0, 5);
  var total = sorted.length;
  if (!shown.length) return "";

  var html = '<div class="rt-table-wrap">';
  html += '<table class="rt-table" onmouseover="rtTableHover(event)" onmouseout="rtTableHoverOut(event)">';

  // 表头双行：上行 period，下行 MM-DD（取自真实 publishDate）
  html += '<thead><tr class="rt-table-head1">';
  html += '<th class="rt-table-corner" data-col="0">字段 \\ 期</th>';
  shown.forEach(function (r, i) {
    html += '<th data-col="' + (i + 1) + '">' + rtEsc(r.period || "—") + "</th>";
  });
  html += '</tr><tr class="rt-table-head2">';
  html += '<th class="rt-table-corner2" data-col="0"></th>';
  shown.forEach(function (r, i) {
    var d = r.publishDate || (r.source && r.source.publishTime) || "";
    html += '<th class="rt-table-date" data-col="' + (i + 1) + '">' + rtEsc(rtMmDd(d)) + "</th>";
  });
  html += "</tr></thead><tbody>";

  // 字段行（评级/目标价/3年EPS/研报标题/风险点/观察点/作者/原文）——抽出到 rtFieldRowsHTML，
  // 与「按时间（季度分组）」视图复用，保证两视图字段口径完全一致。
  html += rtFieldRowsHTML(shown);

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
  try { stateSet("rtExpanded_" + sym + "_" + inst, _rtExpanded[key]); } catch (e) {}
  rtRerender(sym);
}

// ---------- 排序切换：按时间 / 按机构(公司) ----------
function rtSortToggleHTML(sym) {
  var t = (_rtSortMode === "time") ? " active" : "";
  var i = (_rtSortMode === "inst") ? " active" : "";
  return '<div class="rt-sort-toggle">'
    + '<span class="rt-sort-label">排序</span>'
    + '<button class="rt-sort-btn' + t + '" onclick="rtSetSortMode(\'time\',\'' + rtEsc(sym) + '\')">按时间</button>'
    + '<button class="rt-sort-btn' + i + '" onclick="rtSetSortMode(\'inst\',\'' + rtEsc(sym) + '\')" title="按券商机构分组">按公司</button>'
    + '</div>';
}
function rtSetSortMode(mode, sym) {
  _rtSortMode = (mode === "inst") ? "inst" : "time";
  rtRerender(sym);
}
// 机构筛选（与按机构模式共用）：ALL / 重点机构 / 单机构
function rtFilterReportsByInst(reports) {
  if (_rtInstFilter === "ALL") return reports;
  if (_rtInstFilter === "__KEY__") return (reports || []).filter(function (r) { return rtInstIsKey(r.institution); });
  return (reports || []).filter(function (r) { return r.institution === _rtInstFilter; });
}

// ---------- 按时间次序视图（默认）：按季度归类 + 每季一个横向表格（结构同「按公司」，便于横向对比） ----------
// 与「按公司」视图的差异仅在分组维度：此处按 period（季度）分组，表头双行 = 机构名 + MM-DD 发布日期。
// diff 语义：同机构跨季度上一期（与本季本期对比），跨机构不对比（无意义）。
function rtTimeViewHTML(sym, reports) {
  if (!reports || !reports.length) return '<div class="placeholder-empty sm">该筛选条件下暂无研报数据</div>';
  reports.forEach(rtNormReport);
  // 1) 建同机构跨季度 prev 映射（供 diff：本期 vs 同机构上一期）
  _rtPrevById = _rtPrevById || {};
  var byInst = {};
  reports.forEach(function (r) {
    if (!r.institution || !r.id) return;
    (byInst[r.institution] = byInst[r.institution] || []).push(r);
  });
  Object.keys(byInst).forEach(function (inst) {
    byInst[inst].sort(function (a, b) { return rtPeriodNum(a.period) - rtPeriodNum(b.period); });
    for (var i = 0; i < byInst[inst].length; i++) {
      _rtPrevById[byInst[inst][i].id] = (i > 0) ? byInst[inst][i - 1] : null;
    }
  });
  // 2) 按 period 分组（降序：最新季度在前；无 period 归「其它」置末）
  var byPeriod = {};
  reports.forEach(function (r) {
    var p = r.period || "其它";
    (byPeriod[p] = byPeriod[p] || []).push(r);
  });
  var periods = Object.keys(byPeriod).sort(function (a, b) {
    if (a === "其它") return 1;
    if (b === "其它") return -1;
    return rtPeriodNum(b) - rtPeriodNum(a);
  });
  // 3) 每个季度一个横向表格（复用 .rt-table 结构 + rtFieldRowsHTML 字段行，与「按公司」视图口径一致）
  var html = '<div class="rt-timeview">';
  periods.forEach(function (p) {
    var list = byPeriod[p];
    // 组内排序：重点机构优先 → 机构序 → 发布日期降序
    var sorted = list.slice().sort(function (a, b) {
      var ka = rtInstIsKey(a.institution) ? 0 : 1, kb = rtInstIsKey(b.institution) ? 0 : 1;
      if (ka !== kb) return ka - kb;
      var oa = rtInstOrder(a.institution), ob = rtInstOrder(b.institution);
      if (oa !== ob) return oa - ob;
      var pa = (a.source && a.source.publishTime) || a.publishDate || "";
      var pb = (b.source && b.source.publishTime) || b.publishDate || "";
      return pb < pa ? -1 : pb > pa ? 1 : 0;
    });
    html += '<div class="rt-group">';
    html += '<div class="rt-group-head">'
      + '<span class="rt-pill rt-pill-period">' + rtEsc(rtPeriodLabel(p)) + '</span>'
      + '<span class="rt-pill rt-pill-cnt">' + sorted.length + ' 篇</span>';
    html += '</div>';
    html += '<div class="rt-table-wrap">';
    html += '<table class="rt-table" onmouseover="rtTableHover(event)" onmouseout="rtTableHoverOut(event)">';
    // 表头双行：上行机构名，下行 MM-DD（真实发布日期）
    html += '<thead><tr class="rt-table-head1"><th class="rt-table-corner" data-col="0">字段 \\ 期</th>';
    sorted.forEach(function (r, i) {
      html += '<th data-col="' + (i + 1) + '">' + rtEsc(r.institution || "—") + '</th>';
    });
    html += '</tr><tr class="rt-table-head2"><th class="rt-table-corner2" data-col="0"></th>';
    sorted.forEach(function (r, i) {
      var d = r.publishDate || (r.source && r.source.publishTime) || "";
      html += '<th class="rt-table-date" data-col="' + (i + 1) + '">' + rtEsc(rtMmDd(d)) + '</th>';
    });
    html += '</tr></thead><tbody>';
    html += rtFieldRowsHTML(sorted);
    html += '</tbody></table>';
    html += '</div>'; // rt-table-wrap
    html += '</div>'; // rt-group
  });
  html += '</div>';
  return html;
}

// K1：下载研报摘要备份为 Markdown（元数据头 + 原文 rawText）。总是可用（有外链也允许备份）。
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
  lines.push("**发布时间**：" + (r.publishDate || "—"));
  lines.push("**评级**：" + (r.rating || "—"));
  var tpStr = (tp.value != null) ? rtCurSym(tp.currency) + Number(tp.value).toFixed(2) : "— 未披露";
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
