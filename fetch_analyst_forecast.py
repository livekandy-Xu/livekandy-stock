# -*- coding: utf-8 -*-
"""分析师一致预期净利润增速抓取（供前瞻市盈率 calcForwardPE 优先采用）。

一视同仁：全量宇宙里的每只股票都抓，唯一区别是**数据源**——
  - A 股（.SH/.SZ）：同花顺一致预期 ak.stock_profit_forecast_ths，取「均值」列（EPS，元），
    取年度**最近的两期**算同比增速。股本稳定时 EPS 增速即净利润增速（honest proxy），
    method 记为 'eps_consensus_yoy'，字段名如实标注推导口径。
  - 港股（.HK）：经济通综合盈利预测 ak.stock_hk_profit_forecast_et，取「纯利/亏损」列
    （百万元人民币），取财政年度**最近的两期**算同比增速，method 记为 'netprofit_consensus_yoy'。

取数口径（必须近端）：前端 calcForwardPE 以「最新年报净利 × (1+g)」推算未来 12 个月盈利，
基数是当期年报，故 g 只能取近端（下一财年）增速；取最远两期会与基数错配，并绕过下方
「基数亏损即降级」的护栏。详见 `_nearest_two()`。

诚实降级：任一环节抓不到 / 解析不出 / 基数为亏损，一律跳过该股（文件里就没有它），
绝不写占位值或零值去填空。重抓时若某股被判定为不合格（数据源有返回但不达标），
还会主动清除它在旧文件里的残留值——否则过期口径的旧值会继续留在文件里误导前端。
（仅网络异常等暂时性失败保留旧值，不做破坏性删除。）

输出：js/analyst_forecast.js（`const ANALYST_FORECASTS = {...};`，原子替换写入）。
stdout 末行是一行 JSON，供 data_server.py 的 /api/fetch_analyst_forecast 端点解析。

用法：
    python fetch_analyst_forecast.py            # 增量：已有数据的股票不重抓
    python fetch_analyst_forecast.py --force    # 全量重抓
"""

import os
import json
import sys
import time

# 本机代理（127.0.0.1:7897）会让 akshare 的数据源全部挂掉，必须在导入 akshare 前摘掉。
os.environ.pop("HTTP_PROXY", None)
os.environ.pop("HTTPS_PROXY", None)
os.environ.pop("http_proxy", None)
os.environ.pop("https_proxy", None)

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)

OUT_PATH = os.path.join(ROOT, "js", "analyst_forecast.js")
VAR_NAME = "ANALYST_FORECASTS"
SLEEP_SEC = 0.4

try:
    from universe import load_full_universe
except Exception as _exc:  # universe 不可用时退化为纯文件驱动
    load_full_universe = None
    print("[universe] 加载全量宇宙失败，退化为文件驱动：%s" % _exc)


def _today():
    """今日日期字符串 YYYY-MM-DD。"""
    return time.strftime("%Y-%m-%d")


def _load_existing(path):
    """读取已有的 js/analyst_forecast.js，返回 bySymbol dict；不存在/解析失败返回 {}。"""
    if not os.path.isfile(path):
        return {}
    try:
        with open(path, "r", encoding="utf-8") as f:
            txt = f.read()
        j = txt.find("{")
        k = txt.rfind("}")
        if j < 0 or k <= j:
            return {}
        obj = json.loads(txt[j:k + 1])
        by = obj.get("bySymbol")
        return by if isinstance(by, dict) else {}
    except Exception as exc:
        print("[file] 已有 %s 解析失败，本次视为空：%s" % (os.path.basename(path), exc))
        return {}


def _save(path, by_symbol):
    """原子写出 js/analyst_forecast.js（先写 .tmp 再 os.replace）。"""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    header = ("// Auto-generated analyst consensus net-profit-growth "
              "(A股:同花顺EPS一致预期推导 / 港股:经济通纯利一致预期) - %s\n" % _today())
    body = json.dumps({"bySymbol": by_symbol}, ensure_ascii=False, indent=2)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(header)
        f.write("const %s = %s;\n" % (VAR_NAME, body))
    os.replace(tmp, path)


def _universe_symbols():
    """全量宇宙 symbol 列表；universe 不可用时返回已有文件里的 symbol（纯文件驱动）。"""
    if load_full_universe is None:
        return sorted(_load_existing(OUT_PATH).keys())
    try:
        return [u["symbol"] for u in load_full_universe() if u.get("symbol")]
    except Exception as exc:
        print("[universe] 读取全量宇宙异常，退化为文件驱动：%s" % exc)
        return sorted(_load_existing(OUT_PATH).keys())


def _to_float(v):
    """安全转 float；非法值（None/NaN/空串/文本）返回 None。"""
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    if f != f or f in (float("inf"), float("-inf")):  # NaN / inf
        return None
    return f


def _growth(old, new):
    """由旧/新两期预测值算同比增速（%）。基数非正（亏损）或非法一律返回 None（诚实降级）。"""
    if old is None or new is None:
        return None
    if old <= 0:
        return None
    g = (new / old - 1.0) * 100.0
    if g != g or g in (float("inf"), float("-inf")):
        return None
    return g


def _nearest_two(df, year_col, value_col):
    """取「年度」最小的两期（最近端预测年 → 次近预测年）。

    口径说明（关键）：前端 calcForwardPE 的算式是
        未来12月净利 = 最新年报净利 × (1 + g)
    基数是**当期年报**，因此 g 必须是「最新年报 → 最近预测年」的近端增速。
    若取最远两期（如 2027→2028），增速口径与基数错配，且会绕过 `_growth()` 的
    「基数亏损即降级」护栏（例：601012 近端 2026 EPS 为 -0.07 仍在亏损，
    远两期 0.38→0.75 会算出 +97% 的假高成长）。故此处按年升序取 rows[0], rows[1]。

    返回 ([旧年,新年], [旧值,新值])；不足两期或值非法返回 (None, None)。
    """
    rows = []
    for _, r in df.iterrows():
        y = _to_float(r.get(year_col))
        v = _to_float(r.get(value_col))
        if y is None or v is None:
            continue
        rows.append((int(y), v))
    if len(rows) < 2:
        return None, None
    rows.sort(key=lambda t: t[0])  # 按年升序，rows[0] 即最近端预测年
    older, newer = rows[0], rows[1]
    return [older[0], newer[0]], [older[1], newer[1]]


def fetch_a_share(code, ak):
    """A 股：同花顺一致预期 EPS（均值列）推导净利润增速。失败/不足返回 None。"""
    df = ak.stock_profit_forecast_ths(symbol=code)
    if df is None or len(df) == 0:
        return None
    if "年度" not in df.columns or "均值" not in df.columns:
        return None
    years, vals = _nearest_two(df, "年度", "均值")
    if not years:
        return None
    g = _growth(vals[0], vals[1])
    if g is None:
        return None
    return {
        "net_profit_growth": round(g, 2),
        "source": "同花顺一致预期(EPS)",
        "method": "eps_consensus_yoy",
        "as_of": _today(),
        "raw": {"years": years, "mean_eps": [round(vals[0], 4), round(vals[1], 4)]},
    }


def fetch_hk(code, ak):
    """港股：经济通综合盈利预测「纯利/亏损」（百万元人民币）算净利润增速。失败/亏损基数返回 None。"""
    df = ak.stock_hk_profit_forecast_et(symbol=code, indicator="综合盈利预测")
    if df is None or len(df) == 0:
        return None
    if "财政年度" not in df.columns or "纯利/亏损" not in df.columns:
        return None
    years, vals = _nearest_two(df, "财政年度", "纯利/亏损")
    if not years:
        return None
    g = _growth(vals[0], vals[1])
    if g is None:
        return None
    return {
        "net_profit_growth": round(g, 2),
        "source": "经济通一致预期(纯利)",
        "method": "netprofit_consensus_yoy",
        "as_of": _today(),
        "raw": {"years": years, "netprofit_hm": [round(vals[0], 2), round(vals[1], 2)]},
    }


def main():
    force = "--force" in sys.argv[1:]

    by = _load_existing(OUT_PATH)
    symbols = _universe_symbols()

    try:
        import akshare as ak
    except Exception as exc:
        print("[akshare] 不可用，无法抓取：%s" % exc)
        print(json.dumps({"ok": False, "error": "akshare 不可用: %s" % exc,
                          "count": len(by), "symbols": sorted(by.keys())}, ensure_ascii=False))
        return

    print("[universe] 候选 %d 只（已有 %d 只%s）"
          % (len(symbols), len(by), "，--force 全部重抓" if force else "，增量模式"))

    done = kept = skipped = failed = purged = 0
    for sym in symbols:
        if not force and sym in by:
            kept += 1
            continue
        code = sym.split(".")[0]
        suffix = sym.split(".")[-1].upper()
        try:
            if suffix in ("SZ", "SH"):
                entry = fetch_a_share(code, ak)
            elif suffix == "HK":
                entry = fetch_hk(code, ak)
            else:
                print("[%s] 无对应一致预期数据源，跳过" % sym)
                skipped += 1
                # 明确判定「本就没有数据源」：清掉可能残留的旧值，绝不留过期占位。
                if by.pop(sym, None) is not None:
                    purged += 1
                    print("[%s] 清除已失效的旧一致预期" % sym)
                continue
        except Exception as exc:
            # 抓取异常属于「暂时性失败」（网络抖动等），保留旧值，不做破坏性删除。
            print("[%s] 抓取异常，跳过（保留旧值）：%s: %s" % (sym, type(exc).__name__, exc))
            failed += 1
            time.sleep(SLEEP_SEC)
            continue

        if not entry:
            print("[%s] 无有效一致预期（不足两期/基数非正/字段缺失），跳过" % sym)
            skipped += 1
            # 数据源已明确返回数据但不合格（如近端基数亏损）——这是确定性判定，
            # 必须让该股从输出文件里诚实消失，否则旧口径的过期值会继续误导前端。
            if by.pop(sym, None) is not None:
                purged += 1
                print("[%s] 清除已失效的旧一致预期" % sym)
        else:
            by[sym] = entry
            done += 1
            print("[%s] g=%.2f%% (%s, years=%s)"
                  % (sym, entry["net_profit_growth"], entry["source"], entry["raw"]["years"]))
        time.sleep(SLEEP_SEC)

    _save(OUT_PATH, by)
    print("[done] 新增/更新 %d，沿用旧值 %d，无数据跳过 %d（其中清除失效旧值 %d），抓取失败 %d，合计 %d"
          % (done, kept, skipped, purged, failed, len(by)))
    print(json.dumps({"ok": True, "count": len(by), "symbols": sorted(by.keys())},
                     ensure_ascii=False))


if __name__ == "__main__":
    main()
