// ============= 财报&研报点评模块 (report_notes.js) =============
// 基本面 Tab 段⑧：用户自填的「财报&研报点评」。
// 每条点评 = 链接(可选) + 核心观点总结(必填) + 关联财报(可选) + 作者(可选) + 发布时间(可选) + 记录时间(自动)。
//
// 持久化：localStorage 键 stockinsight_reportnotes → { [symbol]: ReportNote[] }。
//   data.js 已拦截 localStorage.setItem，凡 `stockinsight_` 前缀键会自动防抖推送
//   /api/save_user_data 落盘 user_data.json，故本模块无需任何服务端改动。
//
// ReportNote 结构：
//   { id: string, link: string, view: string, report: string, author: string, publishDate: string, ts: number }
//     id          —— 唯一标识（Date.now() 基 + 随机后缀）
//     link        —— 研报/财报原文链接（可空；仅 http(s) 才渲染为可点击 <a>）
//     view        —— 核心观点总结（必填）
//     report      —— 关联财报报告期（如 26Q1；可选自 QUARTERLY_FINANCIALS，亦可自由输入）
//     author      —— 研报作者 / 券商分析师（可选，自由文本）
//     publishDate —— 研报/财报发布日期 YYYY-MM-DD（可选，date 输入；与记录时间 ts 区分）
//     ts          —— 记录时间点（提交时 Date.now()，即「何时写下这条点评」）
//
// 数据按 symbol 隔离：切换股票只显示该股点评。
// 展示规则：按 ts 降序，默认最近 4 条；总数 > 4 时显示「查看全部 N 条」可展开/收起。

const RN_STORE_KEY = 'stockinsight_reportnotes';
// 折叠态下默认展示条数
const RN_PREVIEW_COUNT = 4;

// 展开态（按 symbol 记忆，面板重建后沿用本次会话的展开选择）
let _rnExpanded = {};

// ---------- 工具 ----------

// HTML 转义（与 notes.js noteEscape 同口径）
function rnEsc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function rnPad2(n) { return (n < 10 ? '0' : '') + n; }

// 时间格式化：YYYY-MM-DD HH:mm（非法时间戳返回空串）
function rnFormatTime(ts) {
  const d = new Date(Number(ts) || 0);
  if (isNaN(d.getTime()) || !ts) return '';
  return d.getFullYear() + '-' + rnPad2(d.getMonth() + 1) + '-' + rnPad2(d.getDate()) +
    ' ' + rnPad2(d.getHours()) + ':' + rnPad2(d.getMinutes());
}

function rnGenId() {
  return 'rn' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// 仅允许 http/https 链接渲染为可点击锚点，其余（含 javascript:）降级为纯文本
function rnIsSafeUrl(url) {
  const u = String(url == null ? '' : url).trim();
  return /^https?:\/\//i.test(u);
}

// 链接展示文案：过长时截断中部，避免撑破卡片
function rnLinkLabel(url) {
  const u = String(url == null ? '' : url).trim();
  if (u.length <= 60) return u;
  return u.slice(0, 40) + '…' + u.slice(-16);
}

// ---------- 持久化 ----------

// 读取全量存储（symbol → 点评数组）。解析失败/结构异常一律返回 {}。
// 兼容：若历史上被写成扁平数组，按元素 symbol 字段归组。
function rnLoadStore() {
  try {
    const raw = localStorage.getItem(RN_STORE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    if (Array.isArray(parsed)) {
      const map = {};
      parsed.forEach(function (it) {
        if (!it || !it.symbol) return;
        if (!Array.isArray(map[it.symbol])) map[it.symbol] = [];
        map[it.symbol].push(it);
      });
      return map;
    }
    return parsed;
  } catch (e) {
    return {};
  }
}

// 读取某只股票的点评数组（永远返回数组）
function loadReportNotes(symbol) {
  if (!symbol) return [];
  const arr = rnLoadStore()[symbol];
  return Array.isArray(arr) ? arr : [];
}

// 写回某只股票的点评数组（其他股票数据原样保留）
function saveReportNotes(symbol, arr) {
  if (!symbol) return false;
  try {
    const store = rnLoadStore();
    store[symbol] = Array.isArray(arr) ? arr : [];
    localStorage.setItem(RN_STORE_KEY, JSON.stringify(store));
    return true;
  } catch (e) {
    return false;
  }
}

// ---------- 关联财报下拉源 ----------

// 由 QUARTERLY_FINANCIALS.bySymbol[symbol]（降序单季列表）生成 datalist option。
// 每行字段：period(20260331) / label(26Q1) / report_date(2026-03-31)。
// option value 取 label（与全站财报跟踪卡展示口径一致），说明文案取 report_date。
function rnBuildPeriodOptions(symbol) {
  let rows = [];
  if (typeof QUARTERLY_FINANCIALS !== 'undefined' && QUARTERLY_FINANCIALS &&
      QUARTERLY_FINANCIALS.bySymbol && Array.isArray(QUARTERLY_FINANCIALS.bySymbol[symbol])) {
    rows = QUARTERLY_FINANCIALS.bySymbol[symbol];
  }
  const seen = {};
  const opts = [];
  rows.forEach(function (r) {
    if (!r) return;
    const val = r.label || r.period || '';
    if (!val || seen[val]) return;
    seen[val] = 1;
    const desc = r.report_date || r.period || '';
    opts.push('<option value="' + rnEsc(val) + '">' + rnEsc(desc) + '</option>');
  });
  return opts.join('');
}

// ---------- 渲染 ----------

// 段⑧ 主入口：在 #reportNotesBox 内渲染「表单 + 列表」并绑定事件。
// 由 panels_fund.js renderFundamentalPanel(s) 在 el.innerHTML=... 之后调用；
// 面板每次重建都会重新调用（事件随之重绑，无残留监听）。
function renderReportNotes(s) {
  const box = document.getElementById('reportNotesBox');
  if (!box) return;
  const symbol = (s && s.symbol) ? s.symbol : '';
  const periodOpts = rnBuildPeriodOptions(symbol);

  box.innerHTML =
    '<div class="rn-card">' +
      '<div class="panel-card-title">财报&amp;研报点评' +
        '<span class="src-tag">用户自填</span></div>' +
      '<div class="rn-intro">记录你对某期财报 / 某篇研报的核心判断：贴上原文链接、写下观点、标注关联报告期、作者与发布时间。' +
        '数据按股票隔离保存，自动同步到本地备份。</div>' +
      '<div class="rn-form">' +
        '<div class="rn-field">' +
          '<label class="rn-label" for="rnLink">链接</label>' +
          '<input type="url" id="rnLink" class="rn-input" placeholder="https://... 研报 / 财报原文地址（可选）" autocomplete="off">' +
        '</div>' +
        '<div class="rn-field">' +
          '<label class="rn-label" for="rnReport">关联财报</label>' +
          '<input type="text" id="rnReport" class="rn-input" list="rnReportPeriods" ' +
            'placeholder="选择报告期或自由输入，如 26Q1 / 2025年报" autocomplete="off">' +
          '<datalist id="rnReportPeriods">' + periodOpts + '</datalist>' +
        '</div>' +
        '<div class="rn-field">' +
          '<label class="rn-label" for="rnAuthor">作者</label>' +
          '<input type="text" id="rnAuthor" class="rn-input" placeholder="研报作者 / 券商分析师（可选）" autocomplete="off">' +
        '</div>' +
        '<div class="rn-field">' +
          '<label class="rn-label" for="rnPubDate">发布时间</label>' +
          '<input type="date" id="rnPubDate" class="rn-input rn-input-date" autocomplete="off">' +
        '</div>' +
        '<div class="rn-field rn-field-full">' +
          '<label class="rn-label" for="rnView">核心观点总结 <em class="rn-req">*</em></label>' +
          '<textarea id="rnView" class="rn-textarea" rows="3" ' +
            'placeholder="这份财报 / 研报最关键的结论是什么？对估值与买卖决策的影响？（必填，Ctrl+Enter 快速提交）"></textarea>' +
        '</div>' +
      '</div>' +
      '<div class="rn-form-actions">' +
        '<span class="rn-tip" id="rnTip"></span>' +
        '<button type="button" class="rn-submit" id="rnSubmit">＋ 添加点评</button>' +
      '</div>' +
      '<div class="rn-list" id="rnList"></div>' +
    '</div>';

  renderReportNotesList(symbol);

  // —— 事件绑定（box.innerHTML 已重建，以下元素均为全新节点，不会重复叠加监听） ——
  const submitBtn = document.getElementById('rnSubmit');
  if (submitBtn) {
    submitBtn.addEventListener('click', function () { rnHandleSubmit(symbol); });
  }
  const viewEl = document.getElementById('rnView');
  if (viewEl) {
    viewEl.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        rnHandleSubmit(symbol);
      }
    });
  }
  // 列表内「删除 / 查看全部」用事件委托，列表刷新（innerHTML 替换）后依旧有效
  const listEl = document.getElementById('rnList');
  if (listEl) {
    listEl.addEventListener('click', function (e) {
      const t = e.target;
      if (!t || typeof t.closest !== 'function') return;
      const delBtn = t.closest('.rn-del');
      if (delBtn) {
        rnHandleDelete(symbol, delBtn.getAttribute('data-id'));
        return;
      }
      const moreBtn = t.closest('.rn-more-btn');
      if (moreBtn) {
        _rnExpanded[symbol] = !(_rnExpanded[symbol] === true);
        renderReportNotesList(symbol);
      }
    });
  }
}

// 渲染点评列表（只替换 #rnList 内容，表单输入与外层事件不受影响）
function renderReportNotesList(symbol) {
  const listEl = document.getElementById('rnList');
  if (!listEl) return;

  // 按 ts 降序；ts 相同（同一毫秒内连续提交）时以入库顺序倒序兜底，
  // 保证「后提交的一定排在前面」，避免最新条目被折叠视图挡在 4 条之外。
  const all = loadReportNotes(symbol)
    .map(function (n, i) { return { n: n, i: i }; })
    .sort(function (a, b) {
      const diff = (Number(b.n && b.n.ts) || 0) - (Number(a.n && a.n.ts) || 0);
      return diff !== 0 ? diff : (b.i - a.i);
    })
    .map(function (x) { return x.n; });

  if (!all.length) {
    listEl.innerHTML = '<div class="rn-empty">还没有点评。读完财报或研报后，在上方写下你的第一条核心观点 ✍️</div>';
    return;
  }

  const expanded = (_rnExpanded[symbol] === true);
  const shown = expanded ? all : all.slice(0, RN_PREVIEW_COUNT);
  const itemsHTML = shown.map(rnItemHTML).join('');

  let moreHTML = '';
  if (all.length > RN_PREVIEW_COUNT) {
    const label = expanded
      ? ('收起（仅显示最近 ' + RN_PREVIEW_COUNT + ' 条）')
      : ('查看全部 ' + all.length + ' 条');
    moreHTML = '<div class="rn-more-row">' +
      '<button type="button" class="rn-more-btn">' + rnEsc(label) + '</button>' +
      '</div>';
  }

  listEl.innerHTML =
    '<div class="rn-list-head">点评记录 <span class="rn-list-cnt">' + all.length + '</span></div>' +
    itemsHTML + moreHTML;
}

// 单条点评卡片：三段式结构 —— 头部(报告期+操作) / 元数据网格(作者/发布/记录/链接) / 正文区(核心观点)
// 元数据行始终渲染（缺值显示 —），保证每条卡片结构一致
function rnItemHTML(n) {
  if (!n) return '';
  // ---- 头部：报告期 chip + 删除按钮 ----
  const chip = n.report
    ? '<span class="rn-chip">' + rnEsc(n.report) + '</span>'
    : '<span class="rn-chip rn-chip-none">未关联财报</span>';

  // ---- 元数据网格：每项带标签，始终渲染（缺值显示 —） ----
  const metaRows = [];
  // 作者
  metaRows.push('<div class="rn-meta-row"><span class="rn-meta-k">作者</span><span class="rn-meta-v' +
    (n.author ? '' : ' rn-meta-v-empty') + '">' + rnEsc(n.author || '—') + '</span></div>');
  // 发布时间（研报/财报本身的发布日期）
  metaRows.push('<div class="rn-meta-row"><span class="rn-meta-k">发布</span><span class="rn-meta-v rn-meta-v-mono' +
    (n.publishDate ? '' : ' rn-meta-v-empty') + '">' + rnEsc(n.publishDate || '—') + '</span></div>');
  // 记录时间（用户何时写下这条点评）
  const timeStr = rnFormatTime(n.ts);
  metaRows.push('<div class="rn-meta-row"><span class="rn-meta-k">记录于</span><span class="rn-meta-v rn-meta-v-mono">' +
    rnEsc(timeStr || '—') + '</span></div>');
  // 链接（独立一行，带图标；无链接则显示 —）
  if (n.link) {
    const linkContent = rnIsSafeUrl(n.link)
      ? '<a class="rn-link" href="' + rnEsc(String(n.link).trim()) + '" target="_blank" rel="noopener" title="' + rnEsc(n.link) + '">' + rnEsc(rnLinkLabel(n.link)) + '</a>'
      : '<span class="rn-link rn-link-plain" title="非 http(s) 链接，已按纯文本展示">' + rnEsc(rnLinkLabel(n.link)) + '</span>';
    metaRows.push('<div class="rn-meta-row"><span class="rn-meta-k">原文</span><span class="rn-meta-v">' + linkContent + '</span></div>');
  } else {
    metaRows.push('<div class="rn-meta-row"><span class="rn-meta-k">原文</span><span class="rn-meta-v rn-meta-v-empty">—</span></div>');
  }
  const metaGrid = '<div class="rn-item-meta">' + metaRows.join('') + '</div>';

  return '<div class="rn-item">' +
    '<div class="rn-item-head">' +
      chip +
      '<button type="button" class="rn-del" data-id="' + rnEsc(n.id) + '" title="删除这条点评">✕</button>' +
    '</div>' +
    metaGrid +
    '<div class="rn-item-body"><div class="rn-body-label">核心观点</div>' +
    '<div class="rn-item-view">' + rnEsc(n.view || '').replace(/\n/g, '<br>') + '</div></div>' +
  '</div>';
}

// ---------- 交互处理 ----------

// 提交：核心观点非空校验 → 落库 → 清空表单 → 重渲染列表。返回是否成功。
function rnHandleSubmit(symbol) {
  const viewEl = document.getElementById('rnView');
  const linkEl = document.getElementById('rnLink');
  const reportEl = document.getElementById('rnReport');
  const authorEl = document.getElementById('rnAuthor');
  const pubEl = document.getElementById('rnPubDate');
  const tipEl = document.getElementById('rnTip');

  const view = viewEl ? String(viewEl.value || '').trim() : '';
  if (!view) {
    if (tipEl) {
      tipEl.textContent = '请先填写「核心观点总结」再提交';
      tipEl.classList.add('show');
    }
    if (viewEl) viewEl.focus();
    return false;
  }
  if (tipEl) { tipEl.textContent = ''; tipEl.classList.remove('show'); }

  const item = {
    id: rnGenId(),
    link: linkEl ? String(linkEl.value || '').trim() : '',
    view: view,
    report: reportEl ? String(reportEl.value || '').trim() : '',
    author: authorEl ? String(authorEl.value || '').trim() : '',
    publishDate: pubEl ? String(pubEl.value || '').trim() : '',
    ts: Date.now()
  };

  const arr = loadReportNotes(symbol);
  arr.push(item);
  saveReportNotes(symbol, arr);

  if (viewEl) viewEl.value = '';
  if (linkEl) linkEl.value = '';
  if (reportEl) reportEl.value = '';
  if (authorEl) authorEl.value = '';
  if (pubEl) pubEl.value = '';

  renderReportNotesList(symbol);
  return true;
}

// 删除：按 id 过滤 → 落库 → 重渲染列表。返回是否成功。
function rnHandleDelete(symbol, id) {
  if (!id) return false;
  if (typeof confirm === 'function' && !confirm('确认删除这条点评？')) return false;
  const arr = loadReportNotes(symbol).filter(function (n) { return n && n.id !== id; });
  saveReportNotes(symbol, arr);
  // 删除后若剩余条数已不超过预览上限，收起展开态，回到默认视图
  if (arr.length <= RN_PREVIEW_COUNT) _rnExpanded[symbol] = false;
  renderReportNotesList(symbol);
  return true;
}
