#!/usr/bin/env python3
"""migrate_user.py — 把 user_data.json 私有键幂等迁进 data/user.db.user_state（默认用户 kandy）。

StockInsight 持久化地基 T03。原生 sqlite3，零依赖，可重跑。
私有/共享拆分：仅迁移非共享键（watchlist/settings/notes/buysell_*/sotp_pe_*/tags/
reportnotes/execremarks/provenance/schema_version/macro_*_manual），
共享键（full_data/custom_stocks/quotes）留 market.db，不在此处理。

用法: python migrate_user.py
"""
import os
import sys
import json

os.environ.pop("HTTP_PROXY", None)
os.environ.pop("HTTPS_PROXY", None)
os.environ.pop("http_proxy", None)
os.environ.pop("https_proxy", None)

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import db_user

SHARED = {"stockinsight_full_data", "stockinsight_custom_stocks", "stockinsight_quotes"}
PRIVATE_PREFIXES = (
    "stockinsight_watchlist", "stockinsight_settings", "stockinsight_notes",
    "stockinsight_execremarks", "stockinsight_stock_tags", "stockinsight_reportnotes",
    "stockinsight_buysell", "stockinsight_sotp_pe", "stockinsight_tag_vocab",
    "stockinsight_provenance", "stockinsight_schema_version", "macro_",
)


def deep(x):
    """健壮解析：state 值可能被多重 JSON.stringify（历史上出现过双重序列化）。
    连续 json.loads 直到得到 list/dict 或达到深度上限；解析不出结构则原样返回。"""
    d = 0
    while isinstance(x, str) and d < 5:
        try:
            x = json.loads(x)
        except Exception:
            break
        d += 1
    return x


def main():
    db_user.init_user_db()
    conn = db_user.get_user_conn()
    uid = db_user.ensure_default_user(conn)

    ud = os.path.join(HERE, "user_data.json")
    obj = json.load(open(ud, encoding="utf-8"))
    state = obj.get("state", {})

    n = 0
    for k, v in state.items():
        if k in SHARED:
            continue
        if not k.startswith(PRIVATE_PREFIXES):
            continue
        v = deep(v)  # 还原双重序列化，避免二次编码
        db_user.upsert_user_state(conn, uid, k, json.dumps(v, ensure_ascii=False))
        n += 1

    conn.close()
    print(f"user_state rows for '{db_user.DEFAULT_USER}': {n}")


if __name__ == "__main__":
    main()
