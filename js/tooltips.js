// ============= 图表 Hover 提示（全局） =============
// 纯原生实现：监听 document 上的 [data-tip] 元素，悬浮时显示带「对应指标」的浮层。
// 各 SVG 图表在绘制时给数据点（折线点 / 柱 / 雷达顶点 / 资金流柱）写入 data-tip 属性，
// 本文件只负责把悬浮行为统一接管，零外部依赖。
// 注意：data-tip 内容已由各图表的 tipAttr() 做 HTML 转义，此处直接 innerHTML 渲染（仅转换行）。

(function () {
  if (typeof document === 'undefined') return; // node（vm/qa）下不初始化

  // 注入样式
  var css = [
    '.svg-tip{position:fixed;z-index:99999;display:none;max-width:280px;padding:7px 10px;',
    'background:rgba(35,32,26,.94);color:#FBFAF7;border-radius:8px;box-shadow:0 6px 22px rgba(0,0,0,.28);',
    'font:12px/1.5 "Manrope",-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;',
    'pointer-events:none;white-space:normal;letter-spacing:.2px;}',
    '.svg-tip b{color:#F6C453;font-weight:700;}',
    '.svg-tip .tip-k{color:#C9C2B4;margin-right:4px;}',
    // 让带 data-tip 的元素在悬浮时给出轻微反馈（光标）
    '[data-tip]{cursor:help;}',
    // 全高列命中矩形（各图表按横轴逐点平铺的悬停读数列）：悬浮高亮整列
    '.svg-colhit{transition:fill .1s;}',
    '.svg-colhit:hover{fill:rgba(246,196,83,.16);}'
  ].join('');
  var style = document.createElement('style');
  style.setAttribute('data-tooltips', '1');
  style.textContent = css;
  document.head.appendChild(style);

  var tip = null;
  function ensure() {
    if (!tip) {
      tip = document.createElement('div');
      tip.className = 'svg-tip';
      tip.setAttribute('role', 'tooltip');
      document.body.appendChild(tip);
    }
    return tip;
  }
  function show(html, x, y) {
    var t = ensure();
    t.innerHTML = html;
    t.style.display = 'block';
    var r = t.getBoundingClientRect();
    var left = x + 14, top = y + 14;
    if (left + r.width > window.innerWidth - 8) left = x - r.width - 14;
    if (top + r.height > window.innerHeight - 8) top = y - r.height - 14;
    if (left < 8) left = 8;
    if (top < 8) top = 8;
    t.style.left = left + 'px';
    t.style.top = top + 'px';
  }
  function hide() { if (tip) tip.style.display = 'none'; }

  // 把 data-tip 文本（可能含换行）转成带 <b> 标签的 HTML：每行首部 "指标：" 加重
  function renderTip(raw) {
    return String(raw == null ? '' : raw)
      .split('\n')
      .map(function (line) {
        var idx = line.indexOf('：');
        if (idx > 0 && idx < 12) {
          return '<span class="tip-k">' + line.slice(0, idx + 1) + '</span>' + line.slice(idx + 1);
        }
        return line;
      })
      .join('<br>');
  }

  document.addEventListener('mouseover', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[data-tip]') : null;
    if (el) show(renderTip(el.getAttribute('data-tip')), e.clientX, e.clientY);
  });
  document.addEventListener('mousemove', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[data-tip]') : null;
    if (el) show(renderTip(el.getAttribute('data-tip')), e.clientX, e.clientY);
  });
  document.addEventListener('mouseout', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[data-tip]') : null;
    if (el) hide();
  });
  // 触摸设备上点击切换显示
  document.addEventListener('click', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[data-tip]') : null;
    if (el) show(renderTip(el.getAttribute('data-tip')), e.clientX, e.clientY);
  }, true);
  // 键盘可达：可聚焦的 [data-tip] 元素获得焦点时显示提示（读屏 / 键盘用户）
  document.addEventListener('focusin', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[data-tip]') : null;
    if (!el) return;
    var r = el.getBoundingClientRect();
    show(renderTip(el.getAttribute('data-tip')), r.left + Math.min(r.width, 24) / 2, r.top + r.height / 2);
  });
  document.addEventListener('focusout', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[data-tip]') : null;
    if (el) hide();
  });
})();
