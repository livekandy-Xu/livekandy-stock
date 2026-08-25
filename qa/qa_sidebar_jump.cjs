const fs = require('fs');
const vm = require('vm');
const code = fs.readFileSync('D:/WorkBuddy/StockInsight/js/sidebar.js', 'utf8');

let captured = '';
const documentMock = {
  getElementById: (id) => id === 'sidebarStocks' ? ({ set innerHTML(v){captured=v;}, get innerHTML(){return captured;} }) : null,
  body: { appendChild() {} }, removeEventListener() {}, addEventListener() {}
};
const sandbox = {
  document: documentMock, console, window: {}, setTimeout: () => {},
  allStocks: [{ id:'SH600519', symbol:'600519.SH', name:'贵州茅台', current_price:1700, buy_price:1500, sell_price:2000, currency:'¥', code:'600519', market:'SH', prev_close:1700 }],
  currentStockId: 'SH600519',
  showDetail: () => {}, switchDetailTab: () => {}, openStockNoteDrawer: () => {}
};
vm.createContext(sandbox);
vm.runInContext(code, sandbox);

sandbox.renderSidebar();
const out = captured;
const hasTrigger = out.includes('openSidebarJumpMenu') && out.includes('☰') && out.includes('sidebar-jump-trigger');
const noTagEditor = out.indexOf('openStockTagEditor') === -1 && out.indexOf('管理个股标签') === -1 && out.indexOf('🏷') === -1;

function probe(key){
  const called = { showDetail:null, switchTab:null, drawer:null };
  sandbox.showDetail = (id)=>{ called.showDetail = id; };
  sandbox.switchDetailTab = (k)=>{ called.switchTab = k; };
  sandbox.openStockNoteDrawer = (sym)=>{ called.drawer = sym; };
  sandbox.jumpToSection('SH600519', key);
  return called;
}
const t = probe('trade');
const i = probe('intrinsic');
const c = probe('tech');
const n = probe('notes');
const tradeOk = t.showDetail==='SH600519' && t.switchTab==='trade' && t.drawer===null;
const intrOk  = i.showDetail==='SH600519' && i.switchTab==='intrinsic';
const techOk  = c.showDetail==='SH600519' && c.switchTab==='tech';
const notesOk = n.showDetail==='SH600519' && n.drawer==='600519.SH' && n.switchTab===null;

console.log('TRIGGER_PRESENT   :', hasTrigger);
console.log('TAG_EDITOR_REMOVED:', noTagEditor);
console.log('JUMP_trade        :', tradeOk);
console.log('JUMP_intrinsic    :', intrOk);
console.log('JUMP_tech         :', techOk);
console.log('JUMP_notes(drawer):', notesOk);
console.log('RESULT            :', (hasTrigger && noTagEditor && tradeOk && intrOk && techOk && notesOk) ? 'PASS' : 'FAIL');
