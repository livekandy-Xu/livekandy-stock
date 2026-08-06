"""universe.py — 全量股票宇宙加载器（默认持仓 + 自选股 + 自定义股）。

历史问题：各 fetch_* 脚本只扫描 real_data.js + extra_stocks.js（默认 16 只），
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


def load_watchlist_from_user_data():
    """从 user_data.json 解析自选股 + 自定义股（同花顺导入 / 手动添加）。"""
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
    candidates = []
    for key in ("stockinsight_watchlist", "stockinsight_custom_stocks"):
        v = state.get(key)
        if isinstance(v, str):
            try:
                v = json.loads(v)
            except Exception:
                v = None
        if isinstance(v, list):
            candidates.extend(v)
    for it in candidates:
        if not isinstance(it, dict):
            continue
        sym = it.get("symbol")
        if not sym or sym in seen:
            continue
        seen.add(sym)
        out.append({
            "symbol": sym,
            "name": it.get("name", sym),
            "market": it.get("market") or ("hk" if sym.endswith(".HK") else "a"),
            "code": it.get("code") or sym.split(".")[0],
        })
    return out


def load_full_universe():
    """返回全量股票列表（默认持仓 + 自选股 + 自定义股），按出现顺序去重。"""
    out = []
    seen = set()
    for fname in ("real_data.js", "extra_stocks.js"):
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
