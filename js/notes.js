// ============= 笔记模块 (Notes) =============
// 笔记可归类为：具体股票 / 大势判断 / 投资感想。
// 选「具体股票」时可附加 买 / 卖 标签用于记录买卖点。
// 持久化：localStorage 键 stockinsight_notes → 笔记对象数组。
// 导出/导入：随数据备份文件一起迁移（见 data.js buildExportPayload）。

const NOTE_TYPE_STOCK = 'stock';
const NOTE_TYPE_MARKET = 'market';   // 大势判断
const NOTE_TYPE_THOUGHT = 'thought'; // 投资感想
const NOTE_TAG_BUY = 'buy';
const NOTE_TAG_SELL = 'sell';
const NOTE_STORE_KEY = 'stockinsight_notes';

// 编辑器/筛选运行时状态（单脚本闭包内持久）
let noteEditor = { id: null, type: NOTE_TYPE_STOCK, symbol: null, tag: null, tags: [], _content: '' };
let currentNotesFilter = '__all__'; // __all__ | market | thought | <symbol>
let notesReturnTo = null;           // 从个股详情进入时，返回目标股 id

// ---------- 持久化 ----------
function loadNotes() {
  try {
    const raw = localStorage.getItem(NOTE_STORE_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch (e) { return []; }
}

function saveNotes(notes) {
  try {
    localStorage.setItem(NOTE_STORE_KEY, JSON.stringify(notes || []));
    return true;
  } catch (e) { return false; }
}

function getNoteCountForStock(symbol) {
  if (!symbol) return 0;
  return loadNotes().filter(n => n.type === NOTE_TYPE_STOCK && n.symbol === symbol).length;
}

// ---------- 工具 ----------
function pad2(n) { return (n < 10 ? '0' : '') + n; }

function noteEscape(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function noteGenId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function noteTypeLabel(n) {
  if (n.type === NOTE_TYPE_STOCK) return '📈 ' + (n.stockName || n.symbol || '个股');
  if (n.type === NOTE_TYPE_MARKET) return '🌐 大势判断';
  return '💡 投资感想';
}

// ---------- 主视图 ----------
function showNotes(filterSymbol) {
  homeView = 'notes';
  notesReturnTo = (filterSymbol && typeof currentStockId !== 'undefined' && currentStockId) ? currentStockId : null;
  renderSidebar();
  const el = document.getElementById('mainContent');

  const stocks = (typeof allStocks !== 'undefined' && Array.isArray(allStocks)) ? allStocks : [];
  const stockOpts = stocks.map(s =>
    '<option value="' + s.symbol + '">' + noteEscape(s.name) + '（' + s.symbol + '）</option>'
  ).join('');

  el.innerHTML =
    '<div class="list-header">' +
      '<h1>📝 投资笔记</h1>' +
      '<p>记录个股买卖点、大势判断与投资感想 · 默认显示全部，可按股票 / 类型筛选</p>' +
      '<button class="back-btn" onclick="noteGoBack()">← 返回</button>' +
      '<button class="refresh-btn" style="background:#27ae60;margin-left:8px" onclick="noteShowEditor(null, null)">✍️ 写笔记</button>' +
    '</div>' +
    '<div class="note-toolbar">' +
      '<span class="note-filter-label">筛选：</span>' +
      '<select class="note-filter-sel" id="noteFilterSel" onchange="notesApplyFilter(this.value)">' +
        '<option value="__all__">全部笔记</option>' +
        '<option value="market">大势判断</option>' +
        '<option value="thought">投资感想</option>' +
        '<optgroup label="具体股票">' + stockOpts + '</optgroup>' +
      '</select>' +
      '<span id="noteCountLabel" class="note-count"></span>' +
    '</div>' +
    '<div id="notesEditorSlot"></div>' +
    '<div id="notesList"></div>';

  currentNotesFilter = filterSymbol || '__all__';
  const sel = document.getElementById('noteFilterSel');
  if (sel) sel.value = currentNotesFilter;
  renderNotesList();
}

function noteGoBack() {
  if (notesReturnTo) {
    showDetail(notesReturnTo);
  } else {
    homeView = 'list';
    renderStockList();
  }
}

function notesApplyFilter(val) {
  currentNotesFilter = val;
  renderNotesList();
}

function renderNotesList() {
  const box = document.getElementById('notesList');
  if (!box) return;

  const all = loadNotes();
  const f = currentNotesFilter;
  let filtered = all;
  if (f && f !== '__all__') {
    if (f === NOTE_TYPE_MARKET) filtered = all.filter(n => n.type === NOTE_TYPE_MARKET);
    else if (f === NOTE_TYPE_THOUGHT) filtered = all.filter(n => n.type === NOTE_TYPE_THOUGHT);
    else filtered = all.filter(n => n.type === NOTE_TYPE_STOCK && n.symbol === f);
  }
  filtered = filtered.slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  const cl = document.getElementById('noteCountLabel');
  if (cl) cl.textContent = '共 ' + filtered.length + ' 条';

  if (filtered.length === 0) {
    box.innerHTML = '<div class="note-empty">暂无笔记。点击右上角「✍️ 写笔记」开始记录你的判断。</div>';
    return;
  }
  box.innerHTML = filtered.map(noteCardHTML).join('');
}

function noteCardHTML(n) {
  const tagHTML = (n.type === NOTE_TYPE_STOCK && n.tag)
    ? '<span class="note-tag ' + n.tag + '">' + (n.tag === NOTE_TAG_BUY ? '买' : '卖') + '</span>'
    : '';
  const ts = n.updatedAt || n.createdAt || 0;
  const d = new Date(ts);
  const dateStr = isNaN(d.getTime()) ? '' :
    (d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()));

  return '<div class="note-card">' +
    '<div class="note-card-head">' +
      '<span class="note-type-badge ' + n.type + '">' + noteEscape(noteTypeLabel(n)) + '</span>' +
      tagHTML +
      (dateStr ? '<span class="note-date">' + dateStr + '</span>' : '') +
    '</div>' +
    ((n.tags && n.tags.length) ? '<div class="note-tags">' + n.tags.map(function (t) { return '<span class="note-tag-pill">' + noteEscape(t) + '</span>'; }).join('') + '</div>' : '') +
    '<div class="note-body">' + noteEscape(n.content || '').replace(/\n/g, '<br>') + '</div>' +
    '<div class="note-actions">' +
      '<span class="note-link" onclick="noteShowEditor(\'' + n.id + '\', null)">编辑</span>' +
      '<span class="note-link del" onclick="deleteNote(\'' + n.id + '\')">删除</span>' +
    '</div>' +
  '</div>';
}

// ---------- 编辑器 ----------
function noteShowEditor(editId, presetSymbol) {
  const notes = loadNotes();
  const editing = editId ? notes.find(n => n.id === editId) : null;
  noteEditor = {
    id: editing ? editing.id : null,
    type: editing ? editing.type : NOTE_TYPE_STOCK,
    symbol: editing ? editing.symbol : (presetSymbol || ((typeof allStocks !== 'undefined' && allStocks[0]) ? allStocks[0].symbol : null)),
    tag: editing ? editing.tag : null,
    tags: editing ? (editing.tags || []) : [],
    _content: editing ? (editing.content || '') : ''
  };

  const slot = document.getElementById('notesEditorSlot');
  if (!slot) return;
  slot.innerHTML = noteEditorHTML(editing);
}

function noteEditorHTML(editing) {
  const stocks = (typeof allStocks !== 'undefined' && Array.isArray(allStocks)) ? allStocks : [];
  const stockOpts = stocks.map(s =>
    '<option value="' + s.symbol + '"' + (noteEditor.symbol === s.symbol ? ' selected' : '') + '>' +
      noteEscape(s.name) + '（' + s.symbol + '）</option>'
  ).join('');

  const contentVal = editing ? noteEscape(editing.content || '') : noteEscape(noteEditor._content || '');

  return '<div class="note-editor">' +
    '<div class="note-editor-title">' + (editing ? '编辑笔记' : '写笔记') + '</div>' +
    '<div class="note-type-tabs">' +
      '<span class="nt-tab ' + (noteEditor.type === NOTE_TYPE_STOCK ? 'active' : '') + '" onclick="noteSetType(\'' + NOTE_TYPE_STOCK + '\')">具体股票</span>' +
      '<span class="nt-tab ' + (noteEditor.type === NOTE_TYPE_MARKET ? 'active' : '') + '" onclick="noteSetType(\'' + NOTE_TYPE_MARKET + '\')">大势判断</span>' +
      '<span class="nt-tab ' + (noteEditor.type === NOTE_TYPE_THOUGHT ? 'active' : '') + '" onclick="noteSetType(\'' + NOTE_TYPE_THOUGHT + '\')">投资感想</span>' +
    '</div>' +
    '<div id="noteStockArea" class="note-stock-area" style="' + (noteEditor.type === NOTE_TYPE_STOCK ? '' : 'display:none') + '">' +
      '<label>关联股票</label>' +
      '<select id="noteStockSel" onchange="noteEditor.symbol=this.value">' + stockOpts + '</select>' +
      '<div class="note-tag-row">' +
        '<span class="note-tag-btn ' + (noteEditor.tag === NOTE_TAG_BUY ? 'active buy' : '') + '" onclick="noteSetTag(\'' + NOTE_TAG_BUY + '\')">买</span>' +
        '<span class="note-tag-btn ' + (noteEditor.tag === NOTE_TAG_SELL ? 'active sell' : '') + '" onclick="noteSetTag(\'' + NOTE_TAG_SELL + '\')">卖</span>' +
        '<span class="note-tag-btn ' + (!noteEditor.tag ? 'active' : '') + '" onclick="noteSetTag(null)">无</span>' +
      '</div>' +
      noteTagsAreaHTML() +
    '</div>' +
    '<div class="note-field">' +
      '<label>内容</label>' +
      '<textarea id="noteContentInput" rows="5" placeholder="记录你的判断、逻辑、触发条件与后续观察点...">' + contentVal + '</textarea>' +
    '</div>' +
    '<div class="note-editor-actions">' +
      '<button class="refresh-btn" style="background:#27ae60" onclick="noteFormSave()">保存</button>' +
      '<button class="back-btn" onclick="noteCloseEditor()">取消</button>' +
    '</div>' +
  '</div>';
}

function noteCaptureInputs() {
  const c = document.getElementById('noteContentInput');
  if (c) noteEditor._content = c.value;
}

function noteSetType(type) {
  noteCaptureInputs();
  noteEditor.type = type;
  if (type !== NOTE_TYPE_STOCK) noteEditor.tags = [];
  noteShowEditor(noteEditor.id, null);
}

function noteSetTag(tag) {
  noteCaptureInputs();
  noteEditor.tag = (noteEditor.tag === tag) ? null : tag;
  noteShowEditor(noteEditor.id, null);
}

// ---------- 自由多标签（标签功能） ----------
// 标签是任意文本，可在写笔记时从已有标签里选择，或输入新建；一个股票可带多个标签。
function getAllNoteTags() {
  const notes = loadNotes();
  const seen = {};
  notes.forEach(n => (n.tags || []).forEach(t => { if (t) seen[t] = 1; }));
  return Object.keys(seen).sort((a, b) => a.localeCompare(b, 'zh'));
}

function getTagsForStock(symbol) {
  if (!symbol) return [];
  const notes = loadNotes().filter(n => n.type === NOTE_TYPE_STOCK && n.symbol === symbol);
  const seen = {};
  notes.forEach(n => (n.tags || []).forEach(t => { if (t) seen[t] = 1; }));
  const direct = (typeof getStockDirectTags === 'function') ? getStockDirectTags(symbol) : [];
  direct.forEach(t => { if (t) seen[t] = 1; });
  return Object.keys(seen).sort((a, b) => a.localeCompare(b, 'zh'));
}

// 笔记标签 + 个股直接标签 的并集（用于自选股列表的标签筛选条）
function getAllTagsCombined() {
  const a = getAllNoteTags();
  const b = (typeof getAllStockTags === 'function') ? getAllStockTags() : [];
  const seen = {}; const out = [];
  a.concat(b).forEach(t => { if (t && !seen[t]) { seen[t] = 1; out.push(t); } });
  return out.sort((a, b) => a.localeCompare(b, 'zh'));
}

function noteTagsAreaHTML() {
  const allTags = getAllNoteTags();
  const cur = noteEditor.tags || [];
  const tagChips = cur.map(t =>
    '<span class="note-tag-chip" role="button" tabindex="0" data-tag="' + noteEscape(t) + '" title="点击移除" ' +
    'onclick="noteRemoveTag(this.getAttribute(\'data-tag\'))" ' +
    'onkeydown="if(event.key===\'Enter\')this.click()">' +
    noteEscape(t) + ' <span class="x">✕</span></span>'
  ).join('');
  const suggest = allTags.filter(t => cur.indexOf(t) < 0).map(t =>
    '<span class="note-tag-chip suggest" role="button" tabindex="0" data-tag="' + noteEscape(t) + '" title="点击添加" ' +
    'onclick="noteAddTag(this.getAttribute(\'data-tag\'))" ' +
    'onkeydown="if(event.key===\'Enter\')this.click()">+ ' + noteEscape(t) + '</span>'
  ).join('');
  const opts = allTags.map(t => '<option value="' + noteEscape(t) + '">').join('');
  return '<div class="note-tags-area" id="noteTagsArea">' +
    '<label>标签（可多选，输入后回车新建，或点选已有；一个股票可带多个标签）</label>' +
    '<div class="note-tag-input-row">' +
      '<input type="text" id="noteTagInput" list="noteTagList" placeholder="输入标签后回车添加" ' +
      'onkeydown="if(event.key===\'Enter\'){event.preventDefault();noteAddTagFromInput();}">' +
      '<datalist id="noteTagList">' + opts + '</datalist>' +
      '<button type="button" class="note-tag-add-btn" onclick="noteAddTagFromInput()">添加</button>' +
    '</div>' +
    '<div class="note-tags-chips" id="noteTagsChips">' + tagChips + '</div>' +
    (suggest ? '<div class="note-tags-suggest">已有标签：' + suggest + '</div>' : '') +
  '</div>';
}

function noteAddTagFromInput() {
  const inp = document.getElementById('noteTagInput');
  if (inp) { const v = inp.value.trim(); if (v) noteAddTag(v); inp.value = ''; }
}

function noteAddTag(t) {
  noteCaptureInputs();
  t = String(t == null ? '' : t).trim();
  if (!t) return;
  if ((noteEditor.tags || []).indexOf(t) < 0) noteEditor.tags = (noteEditor.tags || []).concat([t]);
  noteRenderTagEditor();
}

function noteRemoveTag(t) {
  noteCaptureInputs();
  noteEditor.tags = (noteEditor.tags || []).filter(x => x !== t);
  noteRenderTagEditor();
}

function noteRenderTagEditor() {
  const area = document.getElementById('noteTagsArea');
  if (!area) { noteShowEditor(noteEditor.id, null); return; }
  area.outerHTML = noteTagsAreaHTML();
  const inp = document.getElementById('noteTagInput');
  if (inp) inp.focus();
}

function noteFormSave() {
  const contentEl = document.getElementById('noteContentInput');
  const content = contentEl ? contentEl.value.trim() : '';
  if (!content) { alert('请填写内容'); return; }

  let symbol = null, stockName = null, tag = null;
  if (noteEditor.type === NOTE_TYPE_STOCK) {
    symbol = noteEditor.symbol;
    const st = (typeof allStocks !== 'undefined' && Array.isArray(allStocks))
      ? allStocks.find(s => s.symbol === symbol) : null;
    stockName = st ? st.name : (symbol || '');
    tag = noteEditor.tag;
  }

  const existing = noteEditor.id ? loadNotes().find(n => n.id === noteEditor.id) : null;
  const note = {
    id: noteEditor.id || noteGenId(),
    type: noteEditor.type,
    symbol: symbol,
    stockName: stockName,
    tag: tag,
    tags: (noteEditor.type === NOTE_TYPE_STOCK ? (noteEditor.tags || []).slice() : []),
    content: content,
    createdAt: existing ? (existing.createdAt || Date.now()) : Date.now(),
    updatedAt: Date.now()
  };
  createNote(note);
  noteCloseEditor();
}

function noteCloseEditor() {
  const slot = document.getElementById('notesEditorSlot');
  if (slot) slot.innerHTML = '';
  noteEditor = { id: null, type: NOTE_TYPE_STOCK, symbol: null, tag: null, tags: [], _content: '' };
}

// ---------- 数据操作（QA 直接调用） ----------
function createNote(note) {
  if (!note || !note.content) return false;
  const notes = loadNotes();
  const idx = notes.findIndex(n => n.id === note.id);
  if (idx >= 0) notes[idx] = note; else notes.push(note);
  saveNotes(notes);
  renderNotesList();
  return true;
}

function deleteNote(id) {
  if (typeof confirm === 'function' && !confirm('确认删除这条笔记？')) return;
  const notes = loadNotes().filter(n => n.id !== id);
  saveNotes(notes);
  renderNotesList();
}
