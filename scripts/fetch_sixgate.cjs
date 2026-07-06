#!/usr/bin/env node
/**
 * 补全 real_data.js 的六关 Checklist 财务字段
 * 数据源：新浪财经财报三表（资产负债表 fzb / 利润表 lrb / 现金流量表 llb），免费 HTTP，无需 key
 * 仅使用比率类指标（单位安全），直接喂六关打分：
 *   roe, gross_margin, net_margin, debt_ratio, revenue_growth, profit_growth,
 *   ocf_to_profit(经营现金流/净利润), capex_to_revenue(资本开支/营收)
 * 港股(.HK)新浪无覆盖，字段置 null（六关显示"暂无数据"）。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DATA_FILE = path.join(ROOT, 'real_data.js');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

function sinaReport(code6, type) {
  const prefix = code6.startsWith('6') ? 'sh' : 'sz';
  const url = `https://quotes.sina.cn/cn/api/openapi.php/CompanyFinanceService.getFinanceReport2022` +
    `?paperCode=${prefix}${code6}&source=${type}&type=0&page=1&num=8`;
  return fetch(url, { headers: { 'User-Agent': UA, 'Referer': 'https://quotes.sina.cn/' } })
    .then(r => r.json())
    .then(d => {
      const list = d?.result?.data?.report_list || {};
      const periods = Object.keys(list).sort().reverse(); // 最新在前
      return periods.map(p => {
        const rec = { period: p };
        for (const it of (list[p].data || [])) {
          if (it.item_title && it.item_value != null) rec[it.item_title] = it.item_value;
        }
        return rec;
      });
    });
}

function find(rec, keys) {
  for (const k of keys) {
    for (const t of Object.keys(rec)) {
      if (t.includes(k) && rec[t] !== '' && rec[t] != null) {
        const v = parseFloat(String(rec[t]).replace(/,/g, ''));
        if (!isNaN(v)) return v;
      }
    }
  }
  return null;
}

function annual(records) {
  return records
    .filter(r => /^(\d{4})1231$/.test(r.period))
    .sort((a, b) => a.period.localeCompare(b.period));
}

function compute(code6) {
  return Promise.all([sinaReport(code6, 'lrb'), sinaReport(code6, 'fzb'), sinaReport(code6, 'llb')])
    .then(([lrb, fzb, llb]) => {
      const al = annual(lrb), af = annual(fzb), ac = annual(llb);
      if (!al.length || !af.length) return null;
      const l = al[al.length - 1], prev = al.length > 1 ? al[al.length - 2] : {};
      const f = af[af.length - 1];
      const cf = ac.length ? ac[ac.length - 1] : {};

      const revenue = find(l, ['营业收入']);
      const cost = find(l, ['营业成本', '营业总成本']);
      const profit = find(l, ['归属于母公司股东的净利润', '净利润']);
      const prevRev = find(prev, ['营业收入']);
      const prevProf = find(prev, ['归属于母公司股东的净利润', '净利润']);

      const assets = find(f, ['资产总计']);
      const liab = find(f, ['负债合计']);
      const equity = find(f, ['归属于母公司股东权益合计', '股东权益合计', '所有者权益合计']);

      const ocf = find(cf, ['经营活动产生的现金流量净额']);
      const capex = find(cf, ['购建固定资产、无形资产和其他长期资产支付的现金']);

      const out = {};
      if (revenue && cost) out.gross_margin = +(((revenue - cost) / revenue) * 100).toFixed(1);
      if (revenue && profit) out.net_margin = +((profit / revenue) * 100).toFixed(1);
      if (prevRev && revenue) out.revenue_growth = +((revenue / prevRev - 1) * 100).toFixed(1);
      if (prevProf && profit) out.profit_growth = +((profit / prevProf - 1) * 100).toFixed(1);
      if (assets && liab) out.debt_ratio = +((liab / assets) * 100).toFixed(1);
      if (equity && profit) out.roe = +((profit / equity) * 100).toFixed(1);
      if (profit && ocf) out.ocf_to_profit = +(ocf / profit).toFixed(2);
      if (revenue && capex) out.capex_to_revenue = +((capex / revenue) * 100).toFixed(1);
      out.fetched_period = l.period;
      return out;
    });
}

(async () => {
  const src = fs.readFileSync(DATA_FILE, 'utf8');
  const arr = new Function(src + '\n; return REAL_STOCK_DATA;')();
  let ok = 0, skip = 0, fail = 0;
  for (const s of arr) {
    const sym = s.symbol || s.code || '';
    const m = sym.match(/^(\d{6})\.(SH|SZ)$/i);
    if (!m) { s.sixgate = null; skip++; console.log(`⏭  跳过(非A股) ${sym}`); continue; }
    try {
      const f = await compute(m[1]);
      if (f) { s.sixgate = f; ok++; console.log(`✅ ${sym} ROE=${f.roe ?? '-'} 毛利率=${f.gross_margin ?? '-'} 负债率=${f.debt_ratio ?? '-'} 净利增速=${f.profit_growth ?? '-'} (${f.fetched_period})`); }
      else { s.sixgate = null; fail++; console.log(`❌ ${sym} 新浪无数据`); }
    } catch (e) {
      s.sixgate = null; fail++; console.log(`❌ ${sym} 抓取失败: ${e.message}`);
    }
  }
  fs.writeFileSync(DATA_FILE, 'const REAL_STOCK_DATA = ' + JSON.stringify(arr, null, 2) + ';\n', 'utf8');
  console.log(`\n完成: 成功${ok} 跳过${skip} 失败${fail}，已写回 real_data.js`);
})();
