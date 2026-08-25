#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""抓取单只/全部股票的关键人物（法定代表人/董事长/公司秘书），公开免费源。

数据源（唯一允许的「数据源区分」）：
  - A股 (.SZ/.SH)  → akshare.stock_profile_cninfo  （巨潮，给「法人代表」，high）
  - 港股 (.HK)     → akshare.stock_hk_company_profile_em （给「董事长」+「公司秘书」，high）
创始人/总经理/董秘等无免费结构化源，由前端静态种子（公开认知·low）补充，本脚本不臆造。

铁律：只用公开免费源；抓不到就返回 ok:false + error，绝不编造。
根因修正：本机 akshare 东财/巨潮不可达 = 系统代理环境变量所致，故先去代理。
"""
import os
import re
import sys
import json

# 去代理：实测本机 HTTP_PROXY/HTTPS_PROXY=127.0.0.1:7897 会让 akshare 全部失败
os.environ.pop("HTTP_PROXY", None)
os.environ.pop("HTTPS_PROXY", None)
os.environ.pop("http_proxy", None)
os.environ.pop("https_proxy", None)


def _find_col(row_dict, *keys):
    """在不区分大小写的情况下，按候选关键字匹配列名，返回首个命中的值。"""
    keys = [k.lower() for k in keys]
    for k, v in row_dict.items():
        kl = str(k).lower()
        for cand in keys:
            if cand in kl:
                return v
    return None


def fetch_one(symbol):
    import akshare as ak
    if symbol.endswith(".HK"):
        df = ak.stock_hk_company_profile_em(symbol=symbol.split(".")[0])
        rec = df.iloc[0].to_dict() if (df is not None and len(df)) else {}
        out = []
        chair = _find_col(rec, "董事长")
        if chair:
            out.extend(_persons(chair, "董事长", "董事长", "high", "港交所公司资料"))
        sec = _find_col(rec, "公司秘书", "秘書")
        if sec:
            out.extend(_persons(sec, "公司秘书", "董秘/公司秘书", "high", "港交所公司资料"))
        return _dedupe(out)
    else:
        df = ak.stock_profile_cninfo(symbol=symbol.split(".")[0])
        rec = df.iloc[0].to_dict() if (df is not None and len(df)) else {}
        out = []
        legal = _find_col(rec, "法人代表", "法定代表人")
        if legal:
            out.extend(_persons(legal, "法定代表人", "法定代表人", "high", "巨潮公司资料"))
        chair = _find_col(rec, "董事长")
        if chair and chair != legal:
            out.extend(_persons(chair, "董事长", "董事长", "high", "巨潮公司资料"))
        return _dedupe(out)


# 分隔符：港交所「公司秘书」等字段常把多人塞进一格（实测 01810.HK = "苏嘉敏,刘灏"），
# 必须拆成多条，否则前端按人名去新闻检索时必然 0 命中。
_SPLIT_RE = re.compile(r"[,，、;；/]|\s{2,}")


def _persons(raw, role, role_type, confidence, ref):
    """把可能含多人的单字段拆成多条 person。拆不出就原样一条，不丢数据。"""
    raw = (raw or "").strip()
    if not raw:
        return []
    names = [n.strip() for n in _SPLIT_RE.split(raw) if n and n.strip()]
    if not names:
        names = [raw]
    return [_person(n, role, role_type, confidence, ref) for n in names]


def _dedupe(persons):
    """同名去重，保留首次出现的角色（法定代表人优先于董事长，与追加顺序一致）。"""
    seen = set()
    out = []
    for p in persons:
        if not p.get("name") or p["name"] in seen:
            continue
        seen.add(p["name"])
        out.append(p)
    return out


def _person(name, role, role_type, confidence, ref):
    name = (name or "").strip()
    return {
        "name": name,
        "role": role,
        "roleType": role_type,
        "provenance": {"type": "company_profile", "ref": ref, "confidence": confidence},
    }


def main():
    args = sys.argv[1:]
    if not args or args[0] == "--all":
        # 全量模式：遍历 universe，逐只抓取，聚合输出（供人工检视，不覆盖前端静态种子）
        try:
            import importlib.util
            spec = importlib.util.spec_from_file_location("universe", "universe.py")
            u = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(u)
            symbols = [x["symbol"] for x in u.load_full_universe()] if hasattr(u, "load_full_universe") else []
        except Exception as e:
            print(json.dumps({"ok": False, "error": "universe 加载失败: %s" % e}, ensure_ascii=False))
            return
        import akshare as ak
        result = {}
        for sym in symbols:
            try:
                result[sym] = fetch_one(sym)
            except Exception as e:
                result[sym] = []
        print(json.dumps({"ok": True, "all": True, "data": result}, ensure_ascii=False))
        return

    symbol = args[0].strip()
    try:
        import akshare as ak
        persons = fetch_one(symbol)
        print(json.dumps({"ok": True, "symbol": symbol, "persons": persons}, ensure_ascii=False))
    except Exception as e:
        print(json.dumps({"ok": False, "symbol": symbol, "error": str(e)}, ensure_ascii=False))


if __name__ == "__main__":
    main()
