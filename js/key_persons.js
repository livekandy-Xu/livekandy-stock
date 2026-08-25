// ============= 关键人物登记表 (key_persons.js) =============
// 情绪面「关联名人言论」卡的数据地基（段④ sentCeleb 第一部分：关键人物名单）。
//
// 设计铁律（见 arch-sentiment-realdata-2026-08-09.md）：
//   - 所有股票一视同仁，唯一允许的区分仅在于**数据源**（港股走 stock_hk_company_profile_em，
//     A股走 stock_profile_cninfo）。本文件仅为「兜底静态种子」，对任何股票一律平等对待；
//     种子未覆盖的股票同样有运行时抓取通道，全部股票一视同仁。
//   - 创始人/董事长/总经理/董秘等**无免费结构化源**的字段，此处为「静态策展」，
//     一律标 confidence:'low' + 来源「公开认知（可修正）」，绝不臆造。
//   - 运行时 fetch_key_persons.py 抓回的「法定代表人（巨潮 high）」会经 user_data 缓存覆盖同名低置信条目。
//   - 用户手动增补（stockinsight_keypersons_override）恒优先，渲染标「手动录入」。
//
// 最终名单 = 静态种子 ∪ 抓取缓存 ∪ 手动增补，由 getMergedKeyPersons(symbol) 统一合并。

(function () {
  // roleType 枚举：创始人 | 董事长 | 总经理/CEO | 法定代表人 | 董秘/公司秘书 | 核心高管
  // confidence 枚举：high（巨潮/东财结构化）| medium（公开报道整理）| low（公开认知·可修正）
  var SEED = {
    "002594.SZ": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "王传福", role: "创始人 / 董事长 / 总裁", roleType: "创始人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "601318.SH": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "马明哲", role: "创始人 / 董事长", roleType: "创始人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "600887.SH": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "潘刚", role: "董事长 / 总裁", roleType: "董事长", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "002027.SZ": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "江南春", role: "创始人 / 董事长", roleType: "创始人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "09988.HK": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "马云", role: "创始人", roleType: "创始人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } },
      { name: "蔡崇信", role: "董事会主席", roleType: "董事长", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } },
      { name: "吴泳铭", role: "集团 CEO", roleType: "总经理/CEO", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "603259.SH": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "李革", role: "创始人 / 董事长 / CEO", roleType: "创始人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "600276.SH": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "孙飘扬", role: "董事长（创始人之一）", roleType: "董事长", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "300033.SZ": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "易峥", role: "创始人 / 董事长", roleType: "创始人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "002327.SZ": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "林国芳", role: "创始人 / 董事长", roleType: "创始人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "01810.HK": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "雷军", role: "创始人 / 董事长 / CEO", roleType: "创始人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "002555.SZ": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "李逸飞", role: "创始人 / 董事长", roleType: "创始人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "300274.SZ": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "曹仁贤", role: "创始人 / 董事长 / 总裁", roleType: "创始人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "600585.SH": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "杨军", role: "董事长 / 法定代表人", roleType: "法定代表人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "600036.SH": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "缪建民", role: "董事长", roleType: "董事长", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "000333.SZ": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "何享健", role: "创始人", roleType: "创始人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } },
      { name: "方洪波", role: "董事长 / 总裁", roleType: "董事长", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "000895.SZ": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "万隆", role: "创始人 / 董事长", roleType: "创始人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "002352.SZ": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "王卫", role: "创始人 / 董事长", roleType: "创始人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "002415.SZ": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "陈宗年", role: "董事长", roleType: "董事长", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } },
      { name: "胡扬忠", role: "董事 / 总经理 / 总裁", roleType: "总经理/CEO", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "002475.SZ": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "王来春", role: "创始人 / 董事长 / 总经理", roleType: "创始人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "002714.SZ": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "秦英林", role: "创始人 / 董事长", roleType: "创始人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "00700.HK": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "马化腾", role: "创始人 / 董事会主席 / CEO", roleType: "创始人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "02097.HK": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "张红超", role: "创始人 / 董事长", roleType: "创始人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "03690.HK": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "王兴", role: "创始人 / 董事长 / CEO", roleType: "创始人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "09633.HK": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "钟睒睒", role: "创始人 / 董事长", roleType: "创始人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "09863.HK": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "朱江明", role: "创始人 / 董事长 / CEO", roleType: "创始人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "09880.HK": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "周剑", role: "创始人 / 董事长 / CEO", roleType: "创始人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "09961.HK": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "梁建章", role: "创始人 / 董事局主席", roleType: "创始人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "09992.HK": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "王宁", role: "创始人 / 董事长 / CEO", roleType: "创始人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "300750.SZ": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "曾毓群", role: "创始人 / 董事长", roleType: "创始人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "300760.SZ": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "李西廷", role: "创始人 / 董事长", roleType: "创始人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]},
    "600028.SH": { updatedAt: "2026-08-09", source: "public_knowledge", persons: [
      { name: "马永生", role: "董事长 / 法定代表人", roleType: "法定代表人", provenance: { type: "public_knowledge", ref: "公开认知（可修正）", confidence: "low" } }
    ]}
  };

  window.KEY_PERSONS = SEED;

  // ---------------- 合并逻辑 ----------------

  var KP_CACHE_KEY = 'stockinsight_keypersons_cache';
  var KP_OVERRIDE_KEY = 'stockinsight_keypersons_override';

  function _loadJSON(key) {
    try {
      var raw = stateGet(key);
      if (!raw) return {};
      var p = JSON.parse(raw);
      return (p && typeof p === 'object' && !Array.isArray(p)) ? p : {};
    } catch (e) { return {}; }
  }

  function _personsOf(obj, symbol) {
    var e = obj[symbol];
    if (e && e.persons && Array.isArray(e.persons)) return e.persons;
    return [];
  }

  // 合并优先级：静态种子 → 抓取缓存（高置信覆盖同名低置信）→ 手动增补（恒优先 + 标 manual）
  // 返回数组，每条含 manual:bool。同名以 name 去重。
  function getMergedKeyPersons(symbol) {
    if (!symbol) return [];
    var seed = (window.KEY_PERSONS && window.KEY_PERSONS[symbol] && window.KEY_PERSONS[symbol].persons)
      ? window.KEY_PERSONS[symbol].persons.slice() : [];
    var cache = _personsOf(_loadJSON(KP_CACHE_KEY), symbol);
    var override = _personsOf(_loadJSON(KP_OVERRIDE_KEY), symbol);

    var byName = {};
    var out = [];

    function add(p, manual) {
      if (!p || !p.name) return;
      var key = String(p.name).trim();
      if (!key) return;
      if (byName[key]) {
        if (manual) {
          byName[key].manual = true;
          if (p.role) byName[key].role = p.role;
          if (p.roleType) byName[key].roleType = p.roleType;
          if (p.provenance) byName[key].provenance = p.provenance;
        } else if ((p.provenance && p.provenance.confidence) === 'high' &&
                   (byName[key].provenance && byName[key].provenance.confidence) !== 'high') {
          byName[key].provenance = p.provenance;
        }
        return;
      }
      var np = {};
      for (var k in p) if (Object.prototype.hasOwnProperty.call(p, k)) np[k] = p[k];
      np.manual = !!manual;
      byName[key] = np;
      out.push(np);
    }

    seed.forEach(function (p) { add(p, false); });
    cache.forEach(function (p) { add(p, false); });
    override.forEach(function (p) { add(p, true); });
    return out;
  }

  // 手动增补 / 删除（写入覆盖层，经 setItem 劫持自动同步服务端）
  function addKeyPersonOverride(symbol, person) {
    if (!symbol || !person || !person.name) return false;
    var store = _loadJSON(KP_OVERRIDE_KEY);
    if (!store[symbol]) store[symbol] = { persons: [], updatedAt: '' };
    store[symbol].persons.push({
      name: person.name,
      role: person.role || '',
      roleType: person.roleType || '核心高管',
      provenance: { type: 'user', ref: '手动录入', confidence: 'low' }
    });
    store[symbol].updatedAt = new Date().toISOString().slice(0, 10);
    try {
      stateSet(KP_OVERRIDE_KEY, JSON.stringify(store));
      return true;
    } catch (e) { return false; }
  }

  function removeKeyPersonOverride(symbol, name) {
    if (!symbol || !name) return false;
    var store = _loadJSON(KP_OVERRIDE_KEY);
    if (!store[symbol]) return false;
    store[symbol].persons = (store[symbol].persons || []).filter(function (p) {
      return String(p.name) !== String(name);
    });
    try {
      stateSet(KP_OVERRIDE_KEY, JSON.stringify(store));
      return true;
    } catch (e) { return false; }
  }

  window.getKeyPersonsSeed = function () { return window.KEY_PERSONS; };
  window.getMergedKeyPersons = getMergedKeyPersons;
  window.addKeyPersonOverride = addKeyPersonOverride;
  window.removeKeyPersonOverride = removeKeyPersonOverride;
})();
