// =====================================================================
// holders_data.js — 股东结构离线演示数据（合成，非真实）
// ---------------------------------------------------------------------
// 仅用于原型离线展示，以及 akshare 实时数据缺失时的回落。
// 页面会明确标注「演示数据（合成，非真实）」，绝不冒充真实披露。
// 接入真实数据后（前端 fetchHoldersLive → 后端 /api/fetch_holders），
// 真实序列会覆盖此处演示序列，并标注真实来源。
//
// 数据接入契约（前端 renderHolderStructCard 读取结构）：
//   HOLDERS_DATA[symbol] = {
//     source: '演示数据（合成，非真实）',
//     isDemo: true,
//     holders:   [ { date:'2021Q1', count: 152000, qoq: -3.2 }, ... ],  // 股东户数(户)，qoq=环比%
//     instRatio: [ { date:'2021Q1', ratio: 76.5 }, ... ],             // 机构持仓比例(%)
//     northbound:{ shares: 125000000, pct: 4.8, asof:'2025Q4' } | null  // 北向/港股通持股(股·整数)+占流通股%
//   }
//   时间范围：近 5 年（2021Q1–2025Q4，共 20 季度）—— 股东结构 / 机构持仓 / 股价合并图共用
//
// 注：北向持股 shares 单位为「股」（与后端 akshare stock_hsgt_individual_em
// "持股数量" 字段一致），由前端 hsFmtShares 自适应展示为「亿股/万股/股」。
// 沪深港通标的才有北向（陆股通）持仓；港股(09988/01810)另有「港股通（南向）」
// 概念，留待真实 akshare 接入，演示态下为 null。
// =====================================================================

const HOLDERS_DATA = (function () {
  // 内置 14 样本股（与 real_data.js 严格一致，用裸代码为 key）。
  // 其余自选/新增股未覆盖时卡片诚实回落。
  const SYMBOLS = ['002594', '601318', '600887', '002027', '09988', '603259',
    '600276', '300033', '002416', '600133', '002327', '01810', '002555', '300274'];
  // 沪深港通标的（仅 A 股）才有北向（陆股通）持仓；HK 两只(09988/01810)走「港股通（南向）」
  // 真实接口（akshare stock_hsgt_individual_em）—— 演示态下为 null。
  const CONNECT = ['002594', '601318', '600887', '002027', '603259', '600276',
    '300033', '002416', '600133', '002327', '002555', '300274'];

  function seeded(sym) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < sym.length; i++) { h ^= sym.charCodeAt(i); h = (h * 16777619) >>> 0; }
    return h;
  }

  // 5 年 × 4 季度 = 20 个标签
  function buildLabels() {
    const a = [];
    for (let y = 2021; y <= 2025; y++) {
      for (let q = 1; q <= 4; q++) a.push(y + 'Q' + q);
    }
    return a;
  }
  const LABELS_5Y = buildLabels();

  function gen(sym) {
    const seed = seeded(sym);
    const labels = LABELS_5Y;
    const base = 40000 + (seed % 360000);          // 股东户数基数(户)
    let hc = base;
    let ir = 52 + (seed % 34);                       // 机构持仓比例起点(%)
    const holders = [], instRatio = [];
    let prev = null;
    for (let i = 0; i < labels.length; i++) {
      // 用 (i*5) 拓宽伪随机源，避免 20 周期循环看起来有规律
      const drift = ((seed >> ((i * 5) & 31)) & 7) - 3;     // -3..3 伪随机漂移
      hc = Math.max(8000, Math.round(hc * (1 + drift * 0.028)));
      const qoq = prev == null ? 0 : +(((hc - prev) / prev) * 100).toFixed(1);
      holders.push({ date: labels[i], count: hc, qoq: qoq });
      ir = Math.min(94, Math.max(18, ir + (((seed >> ((i * 3 + 7) & 31)) & 3) - 1)));
      instRatio.push({ date: labels[i], ratio: +ir.toFixed(1) });
      prev = hc;
    }
    // 北向（陆股通）持股数（股，整数）。档位 3 亿~22 亿股覆盖大小盘股，
    // 配合北向持仓占流通股 1%~10% 区间，量级与真实披露一致。
    const nb = CONNECT.indexOf(sym) >= 0
      ? { shares: 3e8 + ((seed % 190) * 1e7), pct: +((1.5 + (seed % 85) / 10)).toFixed(1), asof: '2025Q4' }
      : null;
    return { source: '演示数据（合成，非真实）', isDemo: true, holders: holders, instRatio: instRatio, northbound: nb };
  }

  const out = {};
  SYMBOLS.forEach(function (s) { out[s] = gen(s); });
  return out;
})();
