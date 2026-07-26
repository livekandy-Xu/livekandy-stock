// ============= 键盘快捷键（效率向微交互） =============
// 纯加法：仅绑定 document 级 keydown，不改动任何现有逻辑。
// 映射： ? 打开/关闭快捷键说明 · 1-4 切换详情 Tab · R 刷新 · Esc 关闭浮层。
// 在输入框 / 文本域 / contentEditable 中不触发，避免干扰输入。
(function () {
  if (typeof document === 'undefined') return; // node（vm/qa）下不初始化

  var SHORTCUTS = [
    { k: '?', d: '打开 / 关闭本快捷键说明' },
    { k: '1', d: '详情页：切换到「买卖测算」' },
    { k: '2', d: '详情页：切换到「技术面」' },
    { k: '3', d: '详情页：切换到「基本面」' },
    { k: '4', d: '详情页：切换到「情绪面」' },
    { k: 'R', d: '刷新当前页行情数据' },
    { k: 'Esc', d: '关闭浮层 / 说明' }
  ];
  var TAB_KEYS = { '1': 'trade', '2': 'tech', '3': 'fund', '4': 'sent' };

  function isTyping() {
    var el = document.activeElement;
    if (!el) return false;
    var tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
  }
  function el(id) { return document.getElementById(id); }

  // 快捷键说明浮层（克制纸感，复用主题 token）
  var overlay = null;
  function closeHelp() { if (overlay) { overlay.remove(); overlay = null; } }
  function toggleHelp() {
    if (overlay) { closeHelp(); return; }
    overlay = document.createElement('div');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', '键盘快捷键说明');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;background:rgba(35,32,26,.42);padding:16px';
    var rows = SHORTCUTS.map(function (s) {
      return '<div style="display:flex;justify-content:space-between;gap:24px;padding:6px 0;border-bottom:1px solid var(--border,#ECE6DA);font-size:13px">' +
        '<span style="font-family:var(--mono,JetBrains Mono,monospace);font-weight:700;color:var(--ink,#23201A)">' + s.k + '</span>' +
        '<span style="color:var(--ink-soft,#4A453C)">' + s.d + '</span></div>';
    }).join('');
    overlay.innerHTML = '<div style="background:#fff;border:1px solid var(--border-strong,#DBD3C4);border-radius:12px;max-width:420px;width:100%;padding:18px 20px;box-shadow:0 12px 40px rgba(0,0,0,.24)">' +
      '<div style="font-family:var(--display,Georgia,serif);font-weight:700;font-size:17px;color:var(--ink,#23201A);margin-bottom:10px">键盘快捷键</div>' +
      rows +
      '<div style="margin-top:12px;font-size:11px;color:var(--muted,#7A7368)">按 <b>Esc</b> 或点击空白处关闭</div></div>';
    overlay.addEventListener('click', function (e) { if (e.target === overlay) closeHelp(); });
    document.body.appendChild(overlay);
  }

  document.addEventListener('keydown', function (e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (isTyping()) return;
    var key = e.key;
    if (key === 'Escape') {
      closeHelp();
      var tip = document.querySelector('.svg-tip'); if (tip) tip.style.display = 'none';
      return;
    }
    if (key === '?') { e.preventDefault(); toggleHelp(); return; }
    if (key === 'r' || key === 'R') {
      var rb = document.querySelector('.refresh-btn'); // 当前可见的首个刷新按钮（首页行情 / 详情刷新）
      if (rb) { e.preventDefault(); rb.click(); }
      return;
    }
    if (TAB_KEYS[key] && el('detailTabBar')) {
      if (typeof switchDetailTab === 'function') {
        e.preventDefault();
        switchDetailTab(TAB_KEYS[key]);
        var pane = el('tab-' + TAB_KEYS[key]);
        if (pane && pane.scrollIntoView) pane.scrollIntoView({ block: 'start' });
      }
      return;
    }
  });

  // 供外部（如切换页面时）关闭说明浮层
  window.closeShortcutHelp = closeHelp;
})();
