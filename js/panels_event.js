// 事件追踪面板（个股详情页新增 Tab）—— 三栏结构
//   ① 关键事件时间线（历史真实）：消费 EVENT_DATA.bySymbol，覆盖 8 类事件
//      （分红送配含拆股送转 / 回购 / 解禁 / 业绩预告 / 业绩报表 / 增减持 / 股东大会 / 港股分红）。
//      之前版本只展示分红 + 临时公告占位，被判定「太粗糙」；本版以真实数据全量填充。
//   ② 未来预告 & 待办（新增，本轮重点）：筛选「真实未来事件」，带「还有 N 天」倒计时。
//      拆分规则在渲染层实时计算（今天 vs 事件日期），不盲信数据层 future 标志，
//      避免陈旧数据把「已完成回购」误判为未来。
//   ③ 我的跟踪清单（用户自建，复用 Notes 的 type=tracking 存储）。
// 数据红线：所有事件来自公开免费源（akshare），缺失诚实降级，不伪造。

// ---- 导航 ----
const EVENT_NAV_ITEMS = [
  ['event-history', '关键事件'],
  ['event-future', '未来预告'],
  ['event-track', '我的跟踪']
];

// 事件类型 → CSS 颜色类（与 app-theme.css 中 .event-tag.* 对应）
const EVENT_TYPE_CLASS = {
  '分红送配': 'green',
  '港股分红': 'green',
  '除权': 'teal',
  '回购': 'amber',
  '解禁': 'blue',
  '预告': 'coral',
  '股东大会': 'purple',
  '业绩报表': 'gray',
  '增减持': 'gray'
};
function evtTypeClass(t) { return EVENT_TYPE_CLASS[t] || 'gray'; }

// ---- 日期工具 ----
function evtParseDate(s) {
  if (!s) return null;
  if (s instanceof Date) return isNaN(s.getTime()) ? null : s;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s));
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return isNaN(d.getTime()) ? null : d;
}
// 距离今天的天数（事件日期 - 今天）；null 表示无日期
function evtDaysLeft(s) {
  const d = evtParseDate(s);
  if (!d) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((d - today) / 86400000);
}

// 取某股票的事件数组（防御性，脚本未加载时回退空）
function evtConsume(symbol) {
  if (typeof EVENT_DATA === 'undefined' || !EVENT_DATA || !EVENT_DATA.bySymbol) return [];
  return EVENT_DATA.bySymbol[symbol] || [];
}

// 回购是否真正「实施中」（数据层偶有把「完成实施」误标 future 的口径偏差，渲染层再兜底）
function evtRepurchaseOngoing(e) {
  const p = (e.extra && e.extra.progress) ? String(e.extra.progress) : '';
  if (/完成|停止|终止|结束/.test(p)) return false;
  return !!(e.extra && e.extra.inProgress);
}

// 是否「未来事件」（渲染层实时判定，稳健不盲信数据层 future 标志）
function evtIsFuture(e) {
  if (!e) return false;
  const dl = evtDaysLeft(e.date);
  if (dl !== null && dl >= 0) return true;                 // 真实未来日期（即将除权/解禁/股东大会）
  // 业绩预告：内容具有前瞻意义，即便公告日在过往也归入待办
  if (e.type === '预告' && e.future) return true;
  // 回购仅当确实实施中才算未来（兜底数据层「完成实施」误标）
  if (e.type === '回购' && e.future && evtRepurchaseOngoing(e)) return true;
  return false;
}
// 未来栏排序键：有真实日期的（最快到期在前）→ 回购/预告（按公告日倒序）
function evtFutureSortKey(e) {
  const dl = evtDaysLeft(e.date);
  if (dl !== null && dl >= 0) return [0, dl];
  const t = evtParseDate(e.date);
  return [1, t ? -t.getTime() : 0];
}
// 倒计时文案
function evtCountdownLabel(e) {
  const dl = evtDaysLeft(e.date);
  if (dl !== null && dl >= 0) {
    if (dl === 0) return '今天';
    return '还有 ' + dl + ' 天';
  }
  if (e.type === '回购') return (e.extra && e.extra.inProgress) ? '回购实施中' : '回购跟踪';
  if (e.type === '预告') return '业绩预告';
  return '跟踪中';
}

// ---- ① 历史时间线单行 ----
function evtRowHTML(e) {
  const cls = evtTypeClass(e.type);
  const src = e.source ? '<span class="event-src">' + noteEscape(e.source) + '</span>' : '';
  return '<div class="event-row">' +
    '<span class="event-date">' + noteEscape(e.date || '') + '</span>' +
    '<span class="event-tag ' + cls + '">' + noteEscape(e.type) + '</span>' +
    '<span class="event-title">' + noteEscape(e.title || '') + '</span>' +
    (e.detail ? '<span class="event-detail">' + noteEscape(e.detail) + '</span>' : '') +
    src +
  '</div>';
}

// ---- ② 未来预告卡 ----
function evtFutureCardHTML(e) {
  const cls = evtTypeClass(e.type);
  const cd = evtCountdownLabel(e);
  const cdCls = (cd === '今天') ? 'today' : (evtDaysLeft(e.date) !== null && evtDaysLeft(e.date) >= 0 ? 'soon' : 'track');
  let sub = '';
  const ex = e.extra || {};
  if (e.type === '解禁' && ex.lockType) {
    sub = noteEscape(ex.lockType);
  } else if (e.type === '预告' && ex.gtype) {
    sub = noteEscape(ex.gtype) + (ex.change != null ? ' · 变动 ' + ex.change + '%' : '');
  } else if (e.type === '回购' && ex.progress) {
    sub = '进度：' + noteEscape(ex.progress);
  } else if (e.type === '除权' && ex.recordDate) {
    sub = '股权登记日 ' + noteEscape(ex.recordDate);
  }
  return '<div class="fut-card fut-' + cls + '">' +
    '<div class="fut-top">' +
      '<span class="event-tag ' + cls + '">' + noteEscape(e.type) + '</span>' +
      '<span class="fut-countdown ' + cdCls + '">' + noteEscape(cd) + '</span>' +
    '</div>' +
    '<div class="fut-title">' + noteEscape(e.title || '') + '</div>' +
    (e.detail ? '<div class="fut-detail">' + noteEscape(e.detail) + '</div>' : '') +
    (sub ? '<div class="fut-sub">' + sub + '</div>' : '') +
    '<div class="fut-foot">' + noteEscape(e.date || '') + (e.source ? ' · ' + noteEscape(e.source) : '') + '</div>' +
  '</div>';
}

// 渲染 ① 关键事件时间线（历史）
function eventRenderHistory(symbol) {
  const box = document.getElementById('eventHistoryList');
  if (!box) return;
  const events = evtConsume(symbol).filter(function (e) { return !evtIsFuture(e); })
    .slice().sort(function (a, b) {
      const da = evtParseDate(a.date), db = evtParseDate(b.date);
      if (da && db) return db - da;
      if (da) return -1;
      if (db) return 1;
      return 0;
    });
  if (!events.length) {
    box.innerHTML = (typeof hxRenderGap === 'function')
      ? hxRenderGap(['历史事件数据'], { note: '运行 fetch_events.py --all 生成 js/events_data.js 后即可展示定期报告/分红等事件' })
      : '<div class="note-empty">暂无历史事件数据。</div>';
    return;
  }
  box.innerHTML = events.map(evtRowHTML).join('');
}

// 渲染 ② 未来预告 & 待办
function eventRenderFuture(symbol) {
  const box = document.getElementById('eventFutureList');
  if (!box) return;
  const events = evtConsume(symbol).filter(evtIsFuture)
    .slice().sort(function (a, b) {
      const ka = evtFutureSortKey(a), kb = evtFutureSortKey(b);
      if (ka[0] !== kb[0]) return ka[0] - kb[0];
      return ka[1] - kb[1];
    });
  const cnt = document.getElementById('eventFutureCount');
  if (cnt) cnt.textContent = String(events.length);
  if (!events.length) {
    box.innerHTML = (typeof hxRenderGap === 'function')
      ? hxRenderGap(['未来事件/预告'], { note: '临近事件（除权、解禁、股东大会）及进行中的回购、业绩预告会显示在此' })
      : '<div class="note-empty">暂无未来待办 / 预告。临近的事件（除权、解禁、股东大会）' +
        '及进行中的回购、业绩预告会显示在此。</div>';
    return;
  }
  box.innerHTML = events.map(evtFutureCardHTML).join('');
}

// ---- ③ 我的跟踪清单（复用 Notes，type=tracking） ----
function eventTrackRowHTML(n) {
  const status = n.status || '待验证';
  const color = (status === '达成') ? 'green' : (status === '未达成') ? 'red' : 'blue';
  return '<div class="track-row" data-id="' + n.id + '">' +
    '<span class="track-dot ' + color + '"></span>' +
    '<div class="track-main">' +
      '<div class="track-content">' + noteEscape(n.content || '') + '</div>' +
      (n.source ? '<div class="track-sub">来源：' + noteEscape(n.source) + '</div>' : '') +
    '</div>' +
    '<div class="track-meta">' +
      (n.target ? '<span class="track-chip">目标 ' + noteEscape(n.target) + '</span>' : '') +
      (n.dueQuarter ? '<span class="track-chip">' + noteEscape(n.dueQuarter) + '</span>' : '') +
      '<span class="track-status ' + color + '" onclick="cycleTrackStatus(\'' + n.id + '\')">' + status + '</span>' +
      '<span class="note-link" onclick="openTrackingEditor(\'' + n.id + '\')">编辑</span>' +
      '<span class="note-link del" onclick="deleteNote(\'' + n.id + '\')">删除</span>' +
    '</div>' +
  '</div>';
}

function eventRenderTrack(symbol) {
  const box = document.getElementById('eventTrackList');
  if (!box) return;
  const items = (typeof loadNotes === 'function' ? loadNotes() : [])
    .filter(function (n) { return n.type === NOTE_TYPE_TRACKING && (n.symbol || '') === symbol; })
    .sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
  if (!items.length) {
    box.innerHTML = '<div class="note-empty">暂无跟踪项。点击「+ 新增跟踪项」记录你从财报/研报提炼的待验证命题，' +
      '例如「海外业务下季度能否保持 ≥5% 增长」。</div>';
    return;
  }
  box.innerHTML = items.map(eventTrackRowHTML).join('');
}

// 主渲染
function renderEventPanel(s) {
  const el = document.getElementById('tab-event');
  if (!el) return;
  const hasData = (typeof EVENT_DATA !== 'undefined' && EVENT_DATA && EVENT_DATA.bySymbol);
  const asOf = (hasData && EVENT_DATA.meta && EVENT_DATA.meta.as_of) ? EVENT_DATA.meta.as_of : '';
  el.innerHTML = renderSectionNav('eventNav', EVENT_NAV_ITEMS) +
    '<div class="section-title">事件追踪</div>' +
    '<div id="event-history" class="detail-group">' +
      '<div class="detail-group-h">关键事件时间线 <span class="gh-sub">历史真实 · 8 类事件' +
        (asOf ? ' · 数据截至 ' + noteEscape(asOf) : '') + '</span></div>' +
      '<div class="event-list" id="eventHistoryList"></div>' +
    '</div>' +
    '<div id="event-future" class="detail-group">' +
      '<div class="detail-group-h">未来预告 &amp; 待办 <span class="gh-sub">真实未来事件 · 倒计时 · 共 <b id="eventFutureCount">0</b> 项</span></div>' +
      '<div class="fut-list" id="eventFutureList"></div>' +
    '</div>' +
    '<div id="event-track" class="detail-group">' +
      '<div class="detail-group-h">我的跟踪清单 <span class="gh-sub">用户自建 · 自动落盘</span></div>' +
      '<div class="track-list" id="eventTrackList"></div>' +
      '<div class="event-add">' +
        '<button class="refresh-btn" style="background:#27ae60" ' +
          'onclick="openTrackingEditor(null, \'' + noteEscape(s.symbol) + '\')">+ 新增跟踪项</button>' +
      '</div>' +
    '</div>';
  initDetailNavSpy('eventNav', EVENT_NAV_ITEMS);
  eventRenderTrack(s.symbol);
  eventRenderHistory(s.symbol);
  eventRenderFuture(s.symbol);
}

// ---------- 跟踪项编辑（复用 Notes 存储，type=tracking） ----------
const EVENT_TRACK_STATUS = ['待验证', '达成', '未达成'];

function openTrackingEditor(idOrNull, presetSymbol) {
  const notes = (typeof loadNotes === 'function') ? loadNotes() : [];
  const editing = idOrNull ? notes.find(function (n) { return n.id === idOrNull; }) : null;
  const symbol = editing ? editing.symbol
    : (presetSymbol || (typeof noteCurrentSymbol === 'function' ? noteCurrentSymbol() : '') || '');
  const st = (typeof allStocks !== 'undefined' && Array.isArray(allStocks))
    ? allStocks.find(function (x) { return x.symbol === symbol; }) : null;
  const stockName = st ? st.name : (symbol || '');

  const mask = document.createElement('div');
  mask.id = 'trackEditorOverlay';
  mask.className = 'note-editor-mask';
  mask.innerHTML = '<div class="note-editor-floating" onclick="event.stopPropagation()">' +
    '<div class="note-editor">' +
      '<div class="note-editor-title">🎯 ' + (editing ? '编辑' : '新增') + '跟踪项 · ' + noteEscape(stockName) + '</div>' +
      '<div class="note-field"><label>跟踪命题（从财报/研报提炼的待验证命题）</label>' +
        '<textarea id="trackContent" rows="3">' + noteEscape(editing ? editing.content : '') + '</textarea></div>' +
      '<div class="note-field"><label>目标值（如 ≥5% / 2万/月）</label>' +
        '<input id="trackTarget" value="' + noteEscape(editing ? editing.target : '') + '"></div>' +
      '<div class="note-field"><label>到期季度（如 2026Q3）</label>' +
        '<input id="trackQuarter" value="' + noteEscape(editing ? editing.dueQuarter : '') + '"></div>' +
      '<div class="note-field"><label>来源（如 2026Q1 财报 / 某研报）</label>' +
        '<input id="trackSource" value="' + noteEscape(editing ? editing.source : '') + '"></div>' +
      '<div class="note-field"><label>状态</label>' +
        '<select id="trackStatus">' +
          EVENT_TRACK_STATUS.map(function (st2) {
            return '<option' + (editing && editing.status === st2 ? ' selected' : '') + '>' + st2 + '</option>';
          }).join('') +
        '</select></div>' +
      '<div class="note-editor-actions">' +
        '<button class="refresh-btn" style="background:#27ae60" onclick="trackEditorSave(\'' + (idOrNull || '') + '\', \'' + noteEscape(symbol) + '\')">保存</button>' +
        '<button class="refresh-btn" onclick="closeTrackEditor()">取消</button>' +
      '</div>' +
    '</div></div>';
  mask.addEventListener('click', function (e) { if (e.target === mask) closeTrackEditor(); });
  document.body.appendChild(mask);
}

function trackEditorSave(id, symbol) {
  const content = document.getElementById('trackContent').value.trim();
  if (!content) { alert('请填写跟踪命题'); return; }
  const target = document.getElementById('trackTarget').value.trim();
  const dueQuarter = document.getElementById('trackQuarter').value.trim();
  const source = document.getElementById('trackSource').value.trim();
  const status = document.getElementById('trackStatus').value;
  const st = (typeof allStocks !== 'undefined' && Array.isArray(allStocks))
    ? allStocks.find(function (x) { return x.symbol === symbol; }) : null;
  const existing = id ? loadNotes().find(function (n) { return n.id === id; }) : null;
  const note = {
    id: id || noteGenId(),
    type: NOTE_TYPE_TRACKING,
    module: '',
    symbol: symbol,
    stockName: st ? st.name : (symbol || ''),
    tag: null,
    tags: [],
    content: content,
    target: target,
    dueQuarter: dueQuarter,
    source: source,
    status: status,
    createdAt: existing ? (existing.createdAt || Date.now()) : Date.now(),
    updatedAt: Date.now()
  };
  createNote(note);
  closeTrackEditor();
  if (document.getElementById('eventTrackList')) eventRenderTrack(symbol);
  if (document.getElementById('notesList')) renderNotesList();
}

function closeTrackEditor() {
  const ov = document.getElementById('trackEditorOverlay');
  if (ov) ov.remove();
}

// 状态循环：待验证 → 达成 → 未达成 → 待验证
function cycleTrackStatus(id) {
  const notes = (typeof loadNotes === 'function') ? loadNotes() : [];
  const n = notes.find(function (x) { return x.id === id; });
  if (!n) return;
  const i = EVENT_TRACK_STATUS.indexOf(n.status || '待验证');
  n.status = EVENT_TRACK_STATUS[(i + 1) % EVENT_TRACK_STATUS.length];
  n.updatedAt = Date.now();
  saveNotes(notes);
  if (document.getElementById('eventTrackList')) eventRenderTrack(n.symbol);
  if (document.getElementById('notesList')) renderNotesList();
}

// 注册详情页 Tab（纯加法，零侵入现有面板）
registerDetailTab('event', '事件追踪', renderEventPanel);
