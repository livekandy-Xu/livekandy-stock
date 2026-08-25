"""universe.py — 全量股票宇宙加载器（合并 real_data.js、extra_stocks.js 与 user_data 中的全部股票，一视同仁）。

历史问题：各 fetch_* 脚本只扫描 real_data.js + extra_stocks.js（当前全部 16 只），
导致从同花顺导入 / 手动添加的自选股（存在 user_data.json）永远不在离线数据文件里，
FCF / 近四季 / 研报 / 新闻量 / 融资融券 / 行业 等卡对这些股票恒为空。

本模块提供统一入口 load_full_universe()，返回去重后的全量股票列表，
供所有抓取脚本复用，确保离线文件覆盖每一只股票、更新全量数据时不再漏抓。
"""
import json
import re
import os

HERE = os.path.dirname(os.path.abspath(__file__))


def _read(path):
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            return f.read()
    except Exception:
        return ""


def _parse_js_symbols(text):
    """从 JS 数据文件文本中解析 {symbol, name} 列表（正则，兼容 REAL_STOCK_DATA / EXTRA_STOCKS）。"""
    out = []
    seen = set()
    for m in re.finditer(r'"symbol"\s*:\s*"([^"]+)"', text):
        sym = m.group(1)
        if sym in seen:
            continue
        seen.add(sym)
        after = text[m.end(): m.end() + 240]
        nm = re.search(r'"name"\s*:\s*"([^"]+)"', after)
        name = nm.group(1) if nm else sym
        market = "hk" if sym.endswith(".HK") else "a"
        out.append({"symbol": sym, "name": name, "market": market, "code": sym.split(".")[0]})
    return out


_SYMBOL_RE = re.compile(r"^\d{4,6}\.(?:SH|SZ|HK)$")


def _parse_json_deep(value, max_depth=4):
    """健壮解析：localStorage 快照可能被多重 JSON.stringify（历史上出现过双重序列化）。

    连续 json.loads 直到得到 list/dict 或达到深度上限；解析不出结构则返回 None。
    """
    depth = 0
    while isinstance(value, str) and depth < max_depth:
        try:
            value = json.loads(value)
        except Exception:
            return None
        depth += 1
    if isinstance(value, (list, dict)):
        return value
    return None


def _valid_name(name):
    """名称有效性校验：过滤源侧脏值（如 margin_data.js 里 688981.SH 的 name="x"）。"""
    if not name:
        return False
    n = str(name).strip()
    if len(n) < 2:
        return False
    if _SYMBOL_RE.match(n) or re.fullmatch(r"\d{4,6}", n):
        return False
    return True


def _offline_name_map():
    """从既有离线数据文件解析 symbol -> name（均为历次真实抓取写入的名称，非编造）。"""
    out = {}
    files = (
        os.path.join("js", "live_financials.js"),
        os.path.join("js", "margin_data.js"),
        "real_data.js",
        "extra_stocks.js",
        os.path.join("js", "user_watchlist.js"),
        os.path.join("js", "user_watchlist_runtime.js"),
    )
    pat_key = re.compile(r'"(\d{4,6}\.(?:SH|SZ|HK))"\s*:\s*\{\s*"name"\s*:\s*"([^"]+)"')
    pat_pair = re.compile(r'"symbol"\s*:\s*"(\d{4,6}\.(?:SH|SZ|HK))"\s*,\s*"name"\s*:\s*"([^"]+)"')
    for fname in files:
        text = _read(os.path.join(HERE, fname))
        if not text:
            continue
        for pat in (pat_key, pat_pair):
            for sym, name in pat.findall(text):
                if _valid_name(name) and sym not in out:
                    out[sym] = name
    return out


def _ths_name_map():
    """同花顺导入清单（import_ths_watchlist.THS_IMPORT）中的 symbol -> name。

    该清单是用户导入自选股时的原始名单，属于用户自有真实数据，可作为名称兜底。
    """
    out = {}
    try:
        import import_ths_watchlist as ths  # noqa: WPS433 (脚本内 main 有 __main__ 保护，导入安全)
    except Exception:
        return out
    skip = getattr(ths, "SKIP_CODES", set())
    for group in getattr(ths, "THS_IMPORT", {}).values():
        for item in group:
            try:
                code, name = item[0], item[1]
            except Exception:
                continue
            digits = "".join(c for c in str(code) if c.isdigit())
            if digits in skip:
                continue
            canon, market, _is_hk = ths.normalize_code(str(code))
            if not canon:
                continue
            sym = ths.make_symbol(market, canon)
            if sym and _valid_name(name) and sym not in out:
                out[sym] = name
    return out


_NAME_CACHE = None


def resolve_name(symbol, fallback=None):
    """按「离线抓取文件 -> 同花顺导入清单」顺序解析个股名称；查不到返回 fallback/symbol。

    绝不编造名称：解析不到时原样回落到 symbol，由下游如实标注。
    """
    global _NAME_CACHE
    if _NAME_CACHE is None:
        merged = {}
        merged.update(_ths_name_map())
        merged.update(_offline_name_map())  # 离线抓取文件优先级更高（来自数据源本身）
        _NAME_CACHE = merged
    if _valid_name(fallback):
        return fallback
    return _NAME_CACHE.get(symbol) or symbol


def load_watchlist_from_user_data():
    """从 user_data.json 解析自选股 + 自定义股（同花顺导入 / 手动添加）。

    兼容两种持久化形态：
      · stockinsight_watchlist —— list[ {symbol,name,market,code,...} ]
      · stockinsight_custom_stocks —— dict{ symbol: {行情快照字段} }（无 name 字段，需要名称兜底解析）
    历史上这两个键都可能被双重 JSON.stringify，这里统一走 _parse_json_deep 健壮解析。
    """
    out = []
    seen = set()
    raw = _read(os.path.join(HERE, "user_data.json"))
    if not raw:
        return out
    try:
        obj = json.loads(raw)
    except Exception:
        return out
    state = obj.get("state", obj) if isinstance(obj, dict) else {}

    def _push(sym, name=None, market=None, code=None):
        if not sym or not _SYMBOL_RE.match(str(sym)) or sym in seen:
            return
        seen.add(sym)
        out.append({
            "symbol": sym,
            "name": resolve_name(sym, name),
            "market": market or ("hk" if sym.endswith(".HK") else "a"),
            "code": code or sym.split(".")[0],
        })

    for key in ("stockinsight_watchlist", "stockinsight_custom_stocks", "stockinsight_full_data"):
        v = _parse_json_deep(state.get(key))
        if isinstance(v, list):
            for it in v:
                if isinstance(it, dict):
                    _push(it.get("symbol"), it.get("name"), it.get("market"), it.get("code"))
        elif isinstance(v, dict):
            # dict 形态：键即 symbol，值为行情/完整数据快照
            for sym, detail in v.items():
                name = detail.get("name") if isinstance(detail, dict) else None
                _push(sym, name)
    return out


def load_full_universe():
    """返回全量股票列表（合并全部股票，一视同仁），按出现顺序去重。"""
    out = []
    seen = set()
    # js/user_watchlist_runtime.js：运行时 UI 新增、由 data_server.py 固化的自选股，
    # 与种子文件一视同仁地纳入离线抓取宇宙，确保它们的 FCF / 财报 / 研报等离线数据不漏抓。
    for fname in ("real_data.js", "extra_stocks.js",
                  "js/user_watchlist.js", "js/user_watchlist_runtime.js"):
        for s in _parse_js_symbols(_read(os.path.join(HERE, fname))):
            if s["symbol"] in seen:
                continue
            seen.add(s["symbol"])
            out.append(s)
    for s in load_watchlist_from_user_data():
        if s["symbol"] in seen:
            continue
        seen.add(s["symbol"])
        out.append(s)
    return out


if __name__ == "__main__":
    uni = load_full_universe()
    print("全量宇宙股票数:", len(uni))
    from collections import Counter
    c = Counter(u["market"] for u in uni)
    print("市场分布:", dict(c))
    for u in uni:
        print("  ", u["symbol"], u["name"], u["market"])
