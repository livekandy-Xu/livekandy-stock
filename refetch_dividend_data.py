# 批量重新抓取缓存股票数据，补齐 raw_closes 与年度 eps
# 用法：托管 python 运行，需注入 venv 以 import akshare / data_server
import sys, os, json, time

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(ROOT, "py-backend", ".venv", "Lib", "site-packages"))
sys.path.insert(0, ROOT)

import data_server as ds

UD = os.path.join(ROOT, "user_data.json")

def parse_market(symbol):
    if symbol.endswith(".SZ"): return "sz", symbol[:-3]
    if symbol.endswith(".SH"): return "sh", symbol[:-3]
    if symbol.endswith(".HK"): return "hk", symbol[:-3]
    return None, symbol

def main():
    data = json.load(open(UD, encoding="utf-8"))
    state = data.get("state", data)
    fd_raw = state.get("stockinsight_full_data")
    full = json.loads(fd_raw) if isinstance(fd_raw, str) else (fd_raw or {})

    symbols = list(full.keys())
    total = len(symbols)
    ok, fail = 0, 0
    print(f"待处理股票数: {total}")

    for i, sym in enumerate(symbols, 1):
        market, code = parse_market(sym)
        if not market:
            print(f"  [{i}/{total}] {sym}: 无法解析市场，跳过")
            continue
        try:
            res = ds.fetch_stock_full_data(code, market)
            if res and res.get("price_history", {}).get("raw_closes"):
                full[sym] = res
                ok += 1
                ph_len = len(res["price_history"]["raw_closes"])
                af = res.get("annual_financials") or {}
                eps = [v.get("eps") for v in af.values()]
                print(f"  [{i}/{total}] {sym}: OK  raw_closes={ph_len}  eps={eps}")
            else:
                fail += 1
                print(f"  [{i}/{total}] {sym}: 抓取返回异常，保留旧数据")
        except Exception as e:
            fail += 1
            print(f"  [{i}/{total}] {sym}: 异常 {e}（保留旧数据）")
        time.sleep(0.2)

    # 写回（仅更新 stockinsight_full_data，保持其他结构不变）
    state["stockinsight_full_data"] = json.dumps(full, ensure_ascii=False)
    json.dump(data, open(UD, "w", encoding="utf-8"), ensure_ascii=False)
    print(f"\n完成: 成功 {ok} / 失败 {fail} / 共 {total}")
    # 抽样验证
    sample = [s for s in ["002594.SZ", "601318.SH", "06049.HK", "00700.HK"] if s in full][:3]
    for sym in sample:
        s = full[sym]
        ph = s.get("price_history", {})
        af = s.get("annual_financials") or {}
        print(f"  验证 {sym}: raw_closes={len(ph.get('raw_closes', []))}, 年份={list(af.keys())}, eps={[v.get('eps') for v in af.values()]}")

if __name__ == "__main__":
    main()
