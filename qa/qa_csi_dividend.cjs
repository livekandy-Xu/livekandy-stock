/* QA：中证红利观察指标(000922) 月线 K 线图 + 悬停数值
 * 验证点：
 * 1. csi_dividend_data.js 存在且含 2015 起月线数据
 * 2. renderCSIDividendCard 能正确渲染（含蜡烛图、三根辅助线、说明文字）
 * 3. 数据源与更新时间不编造
 * 4. 悬停数值 payload（data-pts）覆盖该月全部 K 线数值 + 三根辅助线数值
 * 5. 悬停交互（全局委托 mousemove）真实生效：十字线/高亮点/多行 tooltip，且旧三图向后兼容
 */
(function () {
  'use strict';
  const vm = require('vm');
  const fs = require('fs');

  let passed = 0, failed = 0;
  function suite(name) { console.log('\n# ' + name); }
  function check(desc, cond, detail) {
    if (cond) { passed++; console.log('  PASS  ' + desc); }
    else { failed++; console.log('  FAIL  ' + desc + (detail ? ' | ' + detail : '')); }
  }

  const observe = fs.readFileSync('js/observe.js', 'utf8');
  const buffett = fs.readFileSync('js/buffett.js', 'utf8');
  const csiData = fs.readFileSync('csi_dividend_data.js', 'utf8');

  // ---- mini DOM：仅够驱动 buffett.js 的全局 hover 委托 ----
  const listeners = {};
  let qsaCalls = 0;
  function makeEl(tag) {
    return {
      tagName: tag, style: {}, className: '', innerHTML: '', attrs: {}, children: [],
      offsetWidth: 160, offsetHeight: 190,
      setAttribute: function (k, v) { this.attrs[k] = v; },
      getAttribute: function (k) { return this.attrs[k]; },
      appendChild: function (c) { this.children.push(c); return c; }
    };
  }
  const crossEl = makeEl('line');
  crossEl.style.display = 'none';
  const dotEl = makeEl('circle');
  dotEl.style.display = 'none';
  let createdTip = null;

  const documentStub = {
    addEventListener: function (type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    createElement: function (tag) { return makeEl(tag); },
    querySelectorAll: function (sel) {
      qsaCalls++;
      if (sel === '.buffett-crosshair') return [crossEl];
      if (sel === '.buffett-hover-dot') return [dotEl];
      if (sel === '.buffett-tip') return createdTip ? [createdTip] : [];
      return [];
    }
  };

  const ctx = vm.createContext({
    window: {}, document: documentStub, console, Math, Date, JSON, RegExp, String, Number, Array, Object,
    parseFloat, parseInt, isNaN, isFinite,
    escapeHTML: function (s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); },
    panelCard: function (t, i) { return '<div class="panel-card"><div class="panel-card-title">' + t + '</div>' + (i || '') + '</div>'; }
  });
  ctx.window.addEventListener = function (type, fn) { (listeners[type] = listeners[type] || []).push(fn); };

  vm.runInContext(csiData, ctx, { filename: 'csi_dividend_data.js' });
  vm.runInContext(buffett, ctx, { filename: 'buffett.js' });
  vm.runInContext(observe, ctx, { filename: 'observe.js' });

  const D = ctx.window.CSI_DIVIDEND_DATA;

  suite('A. 数据文件结构');
  check('CSI_DIVIDEND_DATA 存在', !!D);
  check('meta 含名称与代码', !!D && D.meta && D.meta.name && D.meta.symbol);
  check('candles 长度 >= 100（2015 起约 140 根月线）', D && D.candles && D.candles.length >= 100, '实际=' + (D && D.candles ? D.candles.length : 0));
  check('首根蜡烛在 2015 年', D && D.candles && D.candles[0].date && D.candles[0].date.indexOf('2015') === 0);
  check('每根蜡烛含 OHLC + line1/line2/line3', D && D.candles && D.candles.every(function (c) {
    return c.date != null && c.open != null && c.close != null && c.high != null && c.low != null &&
           c.line1 != null && c.line2 != null && c.line3 != null;
  }));
  check('line2 == line1 * 1.10（允许四舍五入误差）', D && D.candles && D.candles.every(function (c) {
    return Math.abs(c.line2 - c.line1 * 1.10) < 0.5;
  }));
  check('line3 == line2 * 1.10（允许四舍五入误差）', D && D.candles && D.candles.every(function (c) {
    return Math.abs(c.line3 - c.line2 * 1.10) < 0.5;
  }));
  check('meta 标注数据来源与更新时间', D && D.meta && D.meta.source && D.meta.updated);

  suite('B. 前端渲染');
  const html = ctx.renderCSIDividendCard();
  check('渲染输出非空且含 中证红利', !!html && html.includes('中证红利'));
  check('含 SVG 蜡烛图（<rect 数量 == candles 数量）', (html.match(/<rect/g) || []).length === D.candles.length, 'rect=' + (html.match(/<rect/g) || []).length + ' candles=' + D.candles.length);
  check('含三根辅助线标签', html.includes('4% 成长线') && html.includes('+10% 线') && html.includes('再 +10% 线'));
  check('含「历史波动约」说明文字', html.includes('历史波动约'));
  check('最新收盘价正确渲染', html.includes(D.latest.close.toFixed(2)));

  suite('C. 红线：不编造');
  check('未出现「模拟数据」「虚构」等字样', !/模拟数据|虚构|伪造|占位/.test(html + JSON.stringify(D.meta)));
  check('meta.note 明确说明数据性质', D && D.meta && D.meta.note && D.meta.note.includes('仅供'));

  suite('D. 悬停数值 payload（data-pts）');
  check('SVG 含隐藏十字线元素', html.includes('buffett-crosshair'));
  check('SVG 含隐藏高亮点元素', html.includes('buffett-hover-dot'));
  const ptsMatch = html.match(/data-pts="([^"]*)"/);
  check('SVG 含 data-pts 属性', !!ptsMatch);
  let pts = null;
  if (ptsMatch) {
    const decoded = ptsMatch[1]
      .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    try { pts = JSON.parse(decoded); } catch (e) { pts = null; }
  }
  check('data-pts 可解析为 JSON', !!pts);
  check('悬停点数量 == 月线根数', !!pts && pts.length === D.candles.length, 'pts=' + (pts ? pts.length : 0) + ' candles=' + D.candles.length);
  check('每点含坐标(xb/yb)与标题(label/val)', !!pts && pts.every(function (p) {
    return typeof p.xb === 'number' && typeof p.yb === 'number' && !!p.label && !!p.val;
  }));
  const REQUIRED_ROWS = ['开盘', '最高', '最低', '月涨跌', '成交量', '4% 成长线', '+10% 线', '再 +10% 线', '距成长线'];
  check('每点 rows 覆盖 K 线全部数值 + 三根辅助线（9 项）', !!pts && pts.every(function (p) {
    if (!p.rows || p.rows.length !== REQUIRED_ROWS.length) return false;
    const keys = p.rows.map(function (r) { return r[0]; });
    return REQUIRED_ROWS.every(function (k) { return keys.indexOf(k) >= 0; });
  }));
  if (pts) {
    const lastPt = pts[pts.length - 1];
    const lastC = D.candles[D.candles.length - 1];
    const rowOf = function (k) {
      const hit = lastPt.rows.filter(function (r) { return r[0] === k; })[0];
      return hit ? hit[1] : null;
    };
    check('末月 val == 收盘价', lastPt.val === lastC.close.toFixed(2), lastPt.val + ' vs ' + lastC.close.toFixed(2));
    check('末月开/高/低取自数据源', rowOf('开盘') === lastC.open.toFixed(2) &&
      rowOf('最高') === lastC.high.toFixed(2) && rowOf('最低') === lastC.low.toFixed(2),
      [rowOf('开盘'), rowOf('最高'), rowOf('最低')].join('/'));
    check('末月三根辅助线数值取自数据源', rowOf('4% 成长线') === lastC.line1.toFixed(2) &&
      rowOf('+10% 线') === lastC.line2.toFixed(2) && rowOf('再 +10% 线') === lastC.line3.toFixed(2),
      [rowOf('4% 成长线'), rowOf('+10% 线'), rowOf('再 +10% 线')].join('/'));
    const expMPct = (lastC.close - lastC.open) / lastC.open * 100;
    check('月涨跌与 OHLC 自洽（算得非编造）',
      rowOf('月涨跌') === ((expMPct > 0 ? '+' : '') + expMPct.toFixed(2) + '%'),
      rowOf('月涨跌') + ' vs ' + expMPct.toFixed(2) + '%');
    const expDev = (lastC.close - lastC.line1) / lastC.line1 * 100;
    check('距成长线偏离与 line1 自洽',
      rowOf('距成长线') === ((expDev > 0 ? '+' : '') + expDev.toFixed(2) + '%'),
      rowOf('距成长线') + ' vs ' + expDev.toFixed(2) + '%');
    check('涨跌方向样式类为红涨绿跌语义(up/down)', pts.every(function (p) {
      const r = p.rows.filter(function (x) { return x[0] === '月涨跌'; })[0];
      if (!r) return false;
      const pct = parseFloat(r[1]);
      if (isNaN(pct)) return r[2] === '' || r[2] == null;
      return (pct >= 0) ? r[2] === 'up' : r[2] === 'down';
    }));
  }

  suite('E. tooltip 渲染与向后兼容');
  check('buffettTipHTML 已导出为全局函数', typeof ctx.buffettTipHTML === 'function');
  if (typeof ctx.buffettTipHTML === 'function' && pts) {
    const richHtml = ctx.buffettTipHTML(pts[pts.length - 1]);
    check('多行 tooltip 含 rows 容器', richHtml.includes('buffett-tip-rows'));
    check('多行 tooltip 含全部 9 项标签', REQUIRED_ROWS.every(function (k) { return richHtml.includes(k); }));
    check('多行 tooltip 含涨跌方向样式类', /buffett-tip-row-(up|down)/.test(richHtml));
    const legacy = ctx.buffettTipHTML({ label: '2025', val: '1.23', sub: '总市值/GDP' });
    check('旧三图（无 rows）向后兼容：仍出 label/val/sub', legacy.includes('buffett-tip-label') &&
      legacy.includes('buffett-tip-val') && legacy.includes('buffett-tip-sub'));
    check('旧三图（无 rows）不渲染 rows 容器', !legacy.includes('buffett-tip-rows'));
    const evil = ctx.buffettTipHTML({ label: 'x', val: 'y', rows: [['k', 'v', 'evil" onload=alert(1)']] });
    check('样式类白名单化（非法 class 被丢弃）', !evil.includes('onload') && !evil.includes('evil'));
  }

  suite('F. 悬停交互（全局委托 mousemove 真实生效）');
  check('已注册 mousemove 全局委托', !!(listeners.mousemove && listeners.mousemove.length));
  check('已注册 mouseleave 兜底隐藏', !!(listeners.mouseleave && listeners.mouseleave.length));
  if (listeners.mousemove && ptsMatch) {
    const onMove = listeners.mousemove[0];
    const hideAll = listeners.mouseleave[0];
    const wrapEl = {
      clientWidth: 680, children: [],
      querySelector: function () { return createdTip; },
      appendChild: function (c) { this.children.push(c); createdTip = c; return c; }
    };
    let getAttrCalls = 0;
    const decodedAttr = ptsMatch[1]
      .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    const svgEl = {
      nodeType: 1, offsetLeft: 0, offsetTop: 0, parentNode: wrapEl,
      classList: { contains: function (c) { return c === 'buffett-chart-svg'; } },
      getAttribute: function (k) { getAttrCalls++; return (k === 'data-pts') ? decodedAttr : null; },
      getBoundingClientRect: function () { return { left: 0, top: 0, width: 680, height: 320 }; },
      querySelector: function (sel) {
        if (sel.indexOf('crosshair') >= 0) return crossEl;
        if (sel.indexOf('hover-dot') >= 0) return dotEl;
        return null;
      }
    };

    onMove({ target: svgEl, clientX: 340, clientY: 120 });
    check('悬停后十字线显示', crossEl.style.display === '');
    check('悬停后高亮点显示', dotEl.style.display === '');
    check('悬停后 tooltip 已创建并显示', !!createdTip && createdTip.style.display === '');
    check('tooltip 内容含该月数值与三根辅助线', !!createdTip &&
      createdTip.innerHTML.includes('开盘') && createdTip.innerHTML.includes('4% 成长线') &&
      createdTip.innerHTML.includes('再 +10% 线'));
    check('tooltip 使用富样式类(buffett-tip-rich)', !!createdTip && /buffett-tip-rich/.test(createdTip.className));
    check('十字线 x 坐标对齐最近月线', crossEl.attrs.x1 != null);
    check('tooltip 已定位(left/top 均已设置)', !!createdTip &&
      createdTip.style.left != null && createdTip.style.top != null);

    // 性能：mousemove 高频触发时 data-pts 不应被反复解析
    const before = getAttrCalls;
    for (let i = 0; i < 20; i++) onMove({ target: svgEl, clientX: 100 + i * 20, clientY: 120 });
    check('data-pts 解析结果被缓存（20 次移动不重复读取属性）', getAttrCalls === before,
      'getAttribute 调用 ' + before + ' → ' + getAttrCalls);

    // 移出图表后清场
    qsaCalls = 0;
    onMove({ target: { nodeType: 1, classList: { contains: function () { return false; } }, parentNode: null }, clientX: 5, clientY: 5 });
    check('移出图表后十字线隐藏', crossEl.style.display === 'none');
    check('移出图表后 tooltip 隐藏', !!createdTip && createdTip.style.display === 'none');
    const afterFirstHide = qsaCalls;
    hideAll();
    check('已隐藏状态下不再重复全局查询（省开销）', qsaCalls === afterFirstHide,
      'querySelectorAll ' + afterFirstHide + ' → ' + qsaCalls);
  }

  console.log('\n' + '='.repeat(60));
  console.log('结果：' + passed + ' PASS / ' + failed + ' FAIL  （共 ' + (passed + failed) + ' 项）');
  console.log('='.repeat(60) + '\n');
  process.exit(failed === 0 ? 0 : 1);
})();
