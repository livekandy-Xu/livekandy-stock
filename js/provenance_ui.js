// ============= L1 · 来源标注渲染层 (provenance_ui.js) =============
// 职责：把 L0/L2/L3 携带的 provenance（source / basedOn[]）画成 UI；统一「数据待补充」空态。
// 本层**不取数、不推导**，只做转义 + 拼 HTML。
//
// 设计要点（方案 10.3 · 缓解 UI 密度）：
//   ① 默认折叠：只显首个来源 + 「等 N 份 ▾」计数；
//   ② 完整来源放 title（hover 即见日期 / URL），并提供点击展开的浮层；
//   ③ 低置信来源用弱化色；
//   ④ 全局开关 hxSetProvEnabled(bool)，默认开，持久化到 localStorage['stockinsight_provenance']。

// ---------- 常量 ----------

const HX_PROV_STORE_KEY = 'stockinsight_provenance';
// 折叠前最多直显几个来源
const HX_PROV_MAX_VISIBLE = 1;
// 来源类型 → 中文标签
const HX_PROV_TYPE_LABEL = {
  financial_report: '财报',
  research: '研报',
  news: '新闻',
  market: '行情',
  derived: '本地推导',
  user: '我的笔记'
};
// 置信度 → 中文标签
const HX_PROV_CONF_LABEL = { high: '高置信', medium: '中置信', low: '低置信' };

// 开关内存态：null 表示尚未从 localStorage 读取
let _hxProvEnabled = null;
// 浮层 id 自增，保证同页多个 chip 的 aria 关联唯一
let _hxProvSeq = 0;

// ---------- 转义（与 bsgEsc / rnEsc 同口径，收口复用） ----------

/** HTML 转义（含单引号，可安全用于属性值） */
function hxEsc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 仅允许 http/https 链接进入 href，其它一律降级为纯文本 */
function hxIsSafeUrl(url) {
  const u = String(url == null ? '' : url).trim();
  if (!u) return false;
  return /^https?:\/\//i.test(u);
}

// ---------- 全局开关 ----------

/** 读取来源标注全局开关（默认开） */
function hxIsProvEnabled() {
  if (_hxProvEnabled !== null) return _hxProvEnabled;
  let v = true;
  try {
    const raw = localStorage.getItem(HX_PROV_STORE_KEY);
    if (raw === '0' || raw === 'false') v = false;
  } catch (e) { v = true; }
  _hxProvEnabled = v;
  return v;
}

/**
 * 设置来源标注全局开关并持久化。
 * 同时切换 body 上的 hx-prov-off 类，使**已渲染**的标签立即隐藏/显示（无需重绘整页）。
 * @param {boolean} on
 * @returns {boolean} 生效后的值
 */
function hxSetProvEnabled(on) {
  const v = !!on;
  _hxProvEnabled = v;
  try { localStorage.setItem(HX_PROV_STORE_KEY, v ? '1' : '0'); } catch (e) { /* 隐私模式忽略 */ }
  hxProvApplyBodyClass();
  try {
    if (typeof document !== 'undefined' && document.dispatchEvent) {
      document.dispatchEvent(new CustomEvent('hx-prov-changed', { detail: { enabled: v } }));
    }
  } catch (e) { /* 老浏览器忽略 */ }
  return v;
}

/** 把开关状态同步到 body class（供 CSS 兜底隐藏已渲染标签） */
function hxProvApplyBodyClass() {
  if (typeof document === 'undefined' || !document.body) return;
  if (hxIsProvEnabled()) document.body.classList.remove('hx-prov-off');
  else document.body.classList.add('hx-prov-off');
}

// 仅同步 body class，不做任何数据组装（惰性构建约束只针对 L0 取数）
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('DOMContentLoaded', hxProvApplyBodyClass);
}

// ---------- 来源文本 ----------

/** 置信度 → CSS 修饰类 */
function hxProvConfClass(confidence) {
  const c = String(confidence || 'medium');
  if (c === 'low') return 'hx-prov-low';
  if (c === 'high') return 'hx-prov-high';
  return 'hx-prov-mid';
}

/** 单条来源的短标签文本：优先 ref，回退「类型 + 日期」 */
function hxProvLabel(source) {
  if (!source || typeof source !== 'object') return '';
  const ref = String(source.ref || '').trim();
  if (ref) return ref;
  const t = HX_PROV_TYPE_LABEL[source.type] || String(source.type || '来源');
  return source.date ? (t + ' ' + source.date) : t;
}

/**
 * 折叠 chip 用的极短标签：研报/新闻取机构名（ref 首段），本地推导统一「本地推导」，其余截断。
 * 目的是把「高盛 2026-03-02 研报」压成「高盛」，得到方案 9.8 的 [高盛 等2份 ▾] 形态。
 */
function hxProvShort(source) {
  if (!source || typeof source !== 'object') return '';
  const ref = String(source.ref || '').trim();
  if (!ref) return HX_PROV_TYPE_LABEL[source.type] || '来源';
  if (source.type === 'derived') return '本地推导';
  if (source.type === 'research' || source.type === 'news') {
    const head = ref.split(/\s+/)[0];
    if (head) return head;
  }
  return ref.length > 14 ? (ref.slice(0, 14) + '…') : ref;
}

/** 单条来源的完整描述（含类型 / 日期 / URL / 置信度），用于 hover title 与展开浮层 */
function hxProvDetail(source) {
  if (!source || typeof source !== 'object') return '';
  const parts = [];
  const t = HX_PROV_TYPE_LABEL[source.type] || String(source.type || '');
  const label = hxProvLabel(source);
  if (t && label.indexOf(t) < 0) parts.push('[' + t + ']');
  parts.push(label);
  if (source.date && label.indexOf(source.date) < 0) parts.push(source.date);
  if (source.url) parts.push(source.url);
  const cf = HX_PROV_CONF_LABEL[source.confidence];
  if (cf) parts.push(cf);
  return parts.join(' · ');
}

/**
 * hover 提示全文（多行纯文本，供 title 属性使用）。
 * @param {object[]} basedOn
 * @returns {string} 未转义的纯文本（调用方负责转义）
 */
function hxProvTitle(basedOn) {
  const arr = Array.isArray(basedOn) ? basedOn.filter(Boolean) : (basedOn ? [basedOn] : []);
  if (!arr.length) return '';
  const lines = ['来源（' + arr.length + '）：'];
  for (let i = 0; i < arr.length; i++) lines.push((i + 1) + '. ' + hxProvDetail(arr[i]));
  return lines.join('\n');
}

// ---------- 标签渲染 ----------

/**
 * 单来源标签「来源：2025年报」。开关关闭或无来源时返回空串。
 * @param {object} source hxSrc 产物
 * @param {object} [opts] { prefix:'来源：', link:true }
 * @returns {string} HTML
 */
function hxProvTag(source, opts) {
  if (!hxIsProvEnabled()) return '';
  if (!source || typeof source !== 'object') return '';
  const o = opts || {};
  const prefix = (o.prefix == null) ? '来源：' : String(o.prefix);
  const label = hxProvLabel(source);
  if (!label) return '';
  const cls = 'hx-prov-tag ' + hxProvConfClass(source.confidence);
  const title = hxEsc(hxProvDetail(source));
  const inner = hxEsc(prefix + label);
  if (o.link !== false && hxIsSafeUrl(source.url)) {
    return '<a class="' + cls + '" href="' + hxEsc(source.url) + '" target="_blank" rel="noopener noreferrer" title="' + title + '">' + inner + '</a>';
  }
  return '<span class="' + cls + '" title="' + title + '">' + inner + '</span>';
}

/** 展开浮层内的单行 */
function hxProvPopRow(source) {
  const label = hxEsc(hxProvLabel(source));
  const type = hxEsc(HX_PROV_TYPE_LABEL[source.type] || source.type || '');
  const date = source.date ? '<span class="hx-prov-pop-date">' + hxEsc(source.date) + '</span>' : '';
  const conf = HX_PROV_CONF_LABEL[source.confidence]
    ? '<span class="hx-prov-pop-conf ' + hxProvConfClass(source.confidence) + '">' + hxEsc(HX_PROV_CONF_LABEL[source.confidence]) + '</span>'
    : '';
  const main = hxIsSafeUrl(source.url)
    ? '<a class="hx-prov-pop-link" href="' + hxEsc(source.url) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>'
    : '<span class="hx-prov-pop-name">' + label + '</span>';
  return '<li class="hx-prov-pop-row">' +
    '<span class="hx-prov-pop-type">' + type + '</span>' + main + date + conf +
    '</li>';
}

/**
 * 多来源 chip：默认折叠为「高盛 等2份 ▾」，hover 见完整清单，点击固定展开。
 * @param {object[]} basedOn 来源数组（结论的 basedOn）
 * @param {number} [maxVisible] 直显条数，默认 1
 * @returns {string} HTML；开关关闭 / 无来源时返回空串（无源结论本就不该展示）
 */
function hxProvTags(basedOn, maxVisible) {
  if (!hxIsProvEnabled()) return '';
  const arr = Array.isArray(basedOn) ? basedOn.filter(Boolean) : (basedOn ? [basedOn] : []);
  if (!arr.length) return '';
  const vis = Math.max(1, (maxVisible == null) ? HX_PROV_MAX_VISIBLE : Number(maxVisible));

  // 最低置信度决定整组 chip 的弱化程度
  let conf = 'high';
  for (let i = 0; i < arr.length; i++) {
    if (arr[i].confidence === 'low') { conf = 'low'; break; }
    if (arr[i].confidence === 'medium') conf = 'medium';
  }

  // 单来源（或不超过直显额度）时给完整 ref；需要折叠时压成机构短名 + 「等 N 份」
  let chipText;
  if (arr.length <= vis) {
    chipText = arr.map(hxProvLabel).filter(Boolean).join(' / ');
  } else {
    chipText = arr.slice(0, vis).map(hxProvShort).filter(Boolean).join('/') + ' 等' + arr.length + '份';
  }
  const title = hxEsc(hxProvTitle(arr));
  const popId = 'hxprov' + (++_hxProvSeq);
  const rows = arr.map(hxProvPopRow).join('');

  return '<span class="hx-prov ' + hxProvConfClass(conf) + '">' +
    '<button type="button" class="hx-prov-chip" title="' + title + '"' +
      ' aria-expanded="false" aria-controls="' + popId + '"' +
      ' onclick="hxProvToggle(this)">' +
      '<span class="hx-prov-chip-t">' + hxEsc(chipText) + '</span>' +
      '<span class="hx-prov-caret" aria-hidden="true">▾</span>' +
    '</button>' +
    '<span class="hx-prov-pop" id="' + popId + '" role="tooltip">' +
      '<ul class="hx-prov-pop-list">' + rows + '</ul>' +
    '</span>' +
  '</span>';
}

/**
 * chip 展开 / 收起（内联 onclick 调用）。同页只允许一个固定展开，避免浮层堆叠。
 * @param {HTMLElement} btn
 */
function hxProvToggle(btn) {
  if (!btn) return;
  const wrap = btn.parentNode;
  if (!wrap || !wrap.classList) return;
  const willOpen = !wrap.classList.contains('is-open');
  try {
    const opened = document.querySelectorAll('.hx-prov.is-open');
    for (let i = 0; i < opened.length; i++) {
      opened[i].classList.remove('is-open');
      const b = opened[i].querySelector('.hx-prov-chip');
      if (b) b.setAttribute('aria-expanded', 'false');
    }
  } catch (e) { /* 忽略 */ }
  if (willOpen) {
    wrap.classList.add('is-open');
    btn.setAttribute('aria-expanded', 'true');
  }
}

// ---------- 统一空态「数据待补充」 ----------

/** 缺失项 key / 文本 → 中文标签（key 走 L0 的 HX_KEY_LABEL，未知则原样输出） */
function hxGapLabel(k) {
  const key = String(k == null ? '' : k);
  if (typeof HX_KEY_LABEL !== 'undefined' && HX_KEY_LABEL && HX_KEY_LABEL[key]) return HX_KEY_LABEL[key];
  return key;
}

/**
 * 统一「数据待补充」块（方向 4）：明示缺什么，绝不静默消失。
 * @param {string[]|object} missing 缺失源 key 数组 / 中文名数组 / completeness 对象
 * @param {object} [opts] { note:'附加说明', inline:false }
 * @returns {string} HTML；无缺失返回空串
 */
function hxRenderGap(missing, opts) {
  const o = opts || {};
  let keys = [];
  if (Array.isArray(missing)) keys = missing.slice();
  else if (missing && typeof missing === 'object' && Array.isArray(missing.missing)) keys = missing.missing.slice();
  else if (missing) keys = [missing];
  const labels = keys.map(hxGapLabel).filter(function (x) { return !!x; });
  if (!labels.length) return '';
  const note = o.note ? '<span class="hx-gap-note">' + hxEsc(o.note) + '</span>' : '';
  const cls = 'hx-gap' + (o.inline ? ' hx-gap-inline' : '');
  return '<div class="' + cls + '">' +
    '<span class="hx-gap-ic" aria-hidden="true">◍</span>' +
    '<span class="hx-gap-t">数据待补充（缺：' + hxEsc(labels.join('、')) + '）</span>' +
    note +
    '</div>';
}

/**
 * hxStageGuard 的渲染封装（方向 1 四步骨架第①步）。
 * 只负责把 L0 的守卫结果画成 HTML，判定逻辑仍在 L0。
 * @param {object} facts hxFacts 产物
 * @param {string[]} requiredSources 需要的源类
 * @param {object} [opts] 透传给 hxRenderGap
 * @returns {{ok:boolean, missing:string[], missingLabels:string[], html:string}}
 */
function hxRenderStageGuard(facts, requiredSources, opts) {
  if (typeof hxStageGuard !== 'function') {
    return { ok: true, missing: [], missingLabels: [], html: '' };
  }
  const g = hxStageGuard(facts, requiredSources);
  return {
    ok: g.ok,
    missing: g.missing,
    missingLabels: g.missingLabels,
    html: g.ok ? '' : hxRenderGap(g.missing, opts)
  };
}

/**
 * 完整性徽标「数据完整性：部分 · 缺 ROE 历史」。
 * @param {object} completeness hxCompleteness 产物
 * @returns {string} HTML
 */
function hxRenderCompleteness(completeness) {
  const c = completeness;
  if (!c || typeof c !== 'object' || !c.level) return '';
  const miss = Array.isArray(c.missingLabels) && c.missingLabels.length
    ? ' · 缺 ' + c.missingLabels.join('、') : '';
  const title = '已覆盖：' + ((c.presentLabels || []).join('、') || '无') +
    '\n缺失：' + ((c.missingLabels || []).join('、') || '无');
  return '<span class="hx-complete hx-complete-' + hxEsc(c.level) + '" title="' + hxEsc(title) + '">' +
    hxEsc('数据完整性：' + (c.levelLabel || c.level) + miss) +
    '</span>';
}
