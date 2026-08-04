// ============= 国内 / 海外 营收&利润 占比（演示 / 示意拆分） =============
// 说明：样本未接入「年报分部披露」真实数据（akshare 无可靠单股逐年国内外拆分源，沙箱亦无外网）。
// 此处为「示意性拆分」：以各公司公开年报中大致的海外收入敞口为基准比例，
// 对 real_data.js 中的真实年度营收 / 利润总额按比例拆分，得到国内 / 海外绝对额与占比。
// 卡片中标注为「演示·示意拆分」，真实分部口径以公司年报披露为准。
// 加载顺序：与数据文件同批、panels_fund.js 之前即可（运行时才调用，不依赖加载次序）。
(function () {
  'use strict';

  // 各样本股「大致海外敞口」（rev=海外收入占比, prof=海外利润占比），参考公开年报量级，非精确值。
  var OVERSEAS = {
    '002594.SZ': { rev: 0.25, prof: 0.20 }, // 比亚迪：出海加速
    '601318.SH': { rev: 0.05, prof: 0.05 }, // 中国平安：以境内为主
    '600887.SH': { rev: 0.05, prof: 0.05 }, // 伊利股份：境内主导
    '002027.SZ': { rev: 0.03, prof: 0.03 }, // 分众传媒：境内广告
    '09988.HK': { rev: 0.10, prof: 0.10 }, // 阿里巴巴：中国为主，国际商业占小
    '603259.SH': { rev: 0.75, prof: 0.78 }, // 药明康德：海外（美欧）客户为主
    '600276.SH': { rev: 0.10, prof: 0.10 }, // 恒瑞医药：境内为主，出海爬坡
    '300033.SZ': { rev: 0.01, prof: 0.01 }, // 同花顺：境内金融科技
    '002416.SZ': { rev: 0.05, prof: 0.05 }, // 爱施德：境内分销
    '600133.SH': { rev: 0.02, prof: 0.02 }, // 东湖高新：境内基建 / 园区
    '002327.SZ': { rev: 0.03, prof: 0.03 }, // 富安娜：境内家纺
    '01810.HK': { rev: 0.48, prof: 0.42 }, // 小米集团：全球手机 / IoT
    '002555.SZ': { rev: 0.15, prof: 0.15 }, // 三七互娱：游戏出海增长
    '300274.SZ': { rev: 0.52, prof: 0.50 }  // 阳光电源：全球逆变器
  };
  var DEFAULT = { rev: 0.15, prof: 0.15 };

  function clampPct(v) {
    if (v == null || isNaN(v)) return 0;
    if (v < 0) v = 0;
    if (v > 1) v = 1;
    return v;
  }

  // 确定性逐年微调（让结构不僵硬）：基于年份的微小漂移（约 -0.018 ~ +0.018）
  function yearDrift(y) {
    var n = parseInt(y, 10) || 0;
    return ((n % 7) - 3) * 0.006;
  }

  // 取近 maxYears 年（默认 5）的国内 / 海外拆分；返回 { rows, overseas, isDefault }
  // 每行: { year, revD, revO, revDPct, revOPct, profD, profO, profDPct, profOPct }
  function getRegionSplit(stock, maxYears) {
    if (!stock) return null;
    var af = stock.annual_financials;
    if (!af || !Object.keys(af).length) return null;
    var cap = (maxYears && maxYears > 0) ? maxYears : 5;
    var years = Object.keys(af).sort().slice(-cap); // 近 N 年（升序）
    var o = OVERSEAS[stock.symbol] || DEFAULT;
    var rows = [];
    years.forEach(function (y) {
      var f = af[y];
      if (!f) return;
      var rev = (f.revenue != null) ? f.revenue : 0;
      var prof = (f.profit != null) ? f.profit : 0;
      var d = yearDrift(y);
      var rRevO = clampPct(o.rev + d);
      var rProfO = clampPct(o.prof + d);
      var revO = rev * rRevO, revD = rev - revO;
      var profO = prof * rProfO, profD = prof - profO;
      rows.push({
        year: y,
        revD: revD, revO: revO,
        revDPct: rev > 0 ? revD / rev * 100 : 0,
        revOPct: rRevO * 100,
        profD: profD, profO: profO,
        profDPct: prof > 0 ? profD / prof * 100 : 0,
        profOPct: rProfO * 100
      });
    });
    return { rows: rows, overseas: o, isDefault: !OVERSEAS[stock.symbol] };
  }

  window.RegionSplit = {
    OVERSEAS: OVERSEAS,
    DEFAULT: DEFAULT,
    getRegionSplit: getRegionSplit
  };
})();
