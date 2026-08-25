// 用真实服务器返回的 20 期股东数据，渲染 holders 卡，验证 x 轴无日历日期、无错位、不崩。
// 将 holders.js 与测试逻辑拼成同一段 eval，避免 var 作用域错位。
const http = require('http');
const fs = require('fs');
const path = require('path');

function req(url, opts) {
  opts = opts || {};
  return new Promise((res, rej) => {
    const u = new URL(url);
    const r = http.request({
      hostname: u.hostname, port: u.port, path: u.pathname + u.search,
      method: opts.method || 'GET', headers: opts.headers || {}
    }, resp => { let s = ''; resp.on('data', d => s += d); resp.on('end', () => res(s)); });
    r.on('error', rej);
    if (opts.body) r.write(opts.body);
    r.end();
  });
}

(async () => {
  const base = 'http://localhost:8091';
  const hJson = JSON.parse(await req(base + '/api/fetch_holders?symbol=002594.SZ'));
  const fJson = JSON.parse(await req(base + '/api/fetch', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: '002594', market: 'sz', name: '比亚迪' })
  }));

  const holders = hJson.holders;
  const ph = fJson.price_history;

  const testLogic = `
    var s = { symbol: '002594.SZ', market: 'sz', code: '002594', name: '比亚迪',
      price_history: ${JSON.stringify(ph)}, annual_financials: ${JSON.stringify(fJson.annual_financials)} };
    HOLDERS_LIVE = { '002594': { real: true, source: ${JSON.stringify(hJson.source)}, asof: ${JSON.stringify(hJson.asof)},
      market: 'a', holders: ${JSON.stringify(holders)}, instRatio: null, northbound: ${JSON.stringify(hJson.northbound || null)} } };
    HOLDERS_DATA = undefined;
    var html = renderHolderStructCard(s);
    var labels = (html.match(/hs-xl[^>]*>([^<]+)</g) || []).map(function(x){return x.replace(/.*>([^<]+)<.*/,'$1');});
    var calLeak = (html.match(/20\\\\d{2}-\\\\d{2}-\\\\d{2}/g) || []);
    var instLine = html.indexOf('机构持仓(%)') >= 0 || html.indexOf('hs-legend\">机构') >= 0;
    console.log('holders rendered length=', html.length);
    console.log('x-axis labels=', JSON.stringify(labels));
    console.log('calendar-date leak=', calLeak.length, calLeak.slice(0,3));
    console.log('inst line present=', instLine, '(expect false)');
    console.log('title=', (html.match(/hs-combo-h">([^<]+)</)||[])[1]);
    var ok = labels.length > 0 && calLeak.length === 0 && !instLine;
    console.log(ok ? 'PASS' : 'FAIL');
    if(!ok) process.exit(1);
  `;

  const code = fs.readFileSync(path.join(__dirname, '..', 'js', 'holders.js'), 'utf8');
  // holders.js 内 tipAttr/isHKStock 均用 typeof 守卫，未定义可优雅降级，无需注入桩
  const full = code + testLogic;
  eval(full);
})().catch(e => { console.error('CRASH', e); process.exit(2); });
