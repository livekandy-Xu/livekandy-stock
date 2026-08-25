"""
static_refresh.py — 静态整理模块后端重整理 + MySQL 落库

职责（落实「结构化数据必须持久化到数据库」铁律）：
  - 对 kind ∈ {policy, us_policy, celebrity, growth}，从对应静态数据 JS 文件
    （window.<VAR>）抽取对象，转 JSON，upsert 进 MySQL static_module_data
    表（module, payload_json, updated_at）。
  - 这些模块的「刷新」不是实时抓取（无公开实时源），而是「重整理 + 落库」：
    把手工整理的代表性快照持久化到数据库，并刷新 updated_at 时间戳；
    前端刷新按钮调用本脚本后，数据仍是同一份整理快照（诚实标注「静态整理」），
    但已真正持久化、可追溯更新时间。

数据诚信：绝不编造。抽取的就是 JS 文件里已有的 curated 数据，原样落库。
若未来接入官方权威源（新华社 / 美联储 / 统计局），在 _MODULES 中替换 JS 文件即可，
前端无需改动。

用法：
  python static_refresh.py <kind>     # 单模块重整理落库（data_server 调用方式）
  python static_refresh.py all        # 全部 4 个
  python static_refresh.py            # 默认 all
输出：日志打到 stdout；末尾打印一行 `STATIC_REFRESH_RESULT:<json>` 供调用方解析。
"""
import json
import os
import subprocess
import sys

_ROOT = os.path.dirname(os.path.abspath(__file__))
_NODE = r"C:\Users\honor\.workbuddy\binaries\node\versions\22.22.2\node.exe"

# kind -> (js_file, global_var)
_MODULES = {
    "policy": ("policy_data.js", "NATIONAL_POLICY_DATA"),
    "us_policy": ("us_policy_data.js", "US_POLICY_DATA"),
    "celebrity": ("celebrity_data.js", "CELEBRITY_DATA"),
    "growth": ("macro_growth_data.js", "MACRO_GROWTH"),
}

# 内联抽取器：用托管 node 直接 eval JS 文件，读出 window.<VAR>
_EXTRACTOR = (
    "const fs = require('fs');\n"
    "const path = process.argv[2];\n"
    "const vname = process.argv[3];\n"
    "const window = {};\n"
    "const self = window;\n"
    "const document = { getElementById: () => null, querySelector: () => null };\n"
    "const code = fs.readFileSync(path, 'utf8');\n"
    "try { eval(code); } catch (e) { /* 容错：忽略非数据引用 */ }\n"
    "const val = window[vname];\n"
    "if (val === undefined) { process.stderr.write('VAR_NOT_FOUND:' + vname + '\\n'); process.exit(2); }\n"
    "process.stdout.write(JSON.stringify(val));\n"
)


def _extract(js_file, vname):
    js_path = os.path.join(_ROOT, js_file)
    if not os.path.exists(js_path):
        raise FileNotFoundError("静态数据文件不存在: " + js_path)
    # 通过 stdin 把抽取器喂给 node（- 表示从 stdin 读脚本），避免落临时文件污染仓库根。
    # node - 的 argv: [node, '-', js_path, vname] → process.argv[2/3] 即路径与变量名。
    proc = subprocess.run(
        [_NODE, "-", js_path, vname],
        input=_EXTRACTOR, capture_output=True, text=True, timeout=30,
        env={**os.environ, "PYTHONIOENCODING": "utf-8"},
    )
    if proc.returncode != 0:
        raise RuntimeError("node 抽取失败 (" + vname + "): " +
                           (proc.stderr or "").strip()[-300:])
    return proc.stdout


# ============== MySQL 落库 ==============
def _ensure_table(conn):
    with conn.cursor() as cur:
        cur.execute("""
        CREATE TABLE IF NOT EXISTS static_module_data (
            id INT AUTO_INCREMENT PRIMARY KEY,
            module VARCHAR(64) NOT NULL,
            payload_json JSON NULL,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            UNIQUE KEY uniq_module (module)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """)
    conn.commit()


def _upsert(conn, module, payload_str):
    updated_at = None
    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO static_module_data (module, payload_json, updated_at)
            VALUES (%s, %s, CURRENT_TIMESTAMP)
            ON DUPLICATE KEY UPDATE payload_json=VALUES(payload_json), updated_at=CURRENT_TIMESTAMP
            """,
            (module, payload_str),
        )
        cur.execute(
            "SELECT updated_at FROM static_module_data WHERE module=%s", (module,)
        )
        row = cur.fetchone()
        if row:
            updated_at = row.get("updated_at")
    conn.commit()
    return updated_at


def _persist(module, payload_str):
    """落库：缺 mysql_config / 缺 pymysql 时诚实抛错（不谎报成功）。"""
    from db_mysql import get_conn
    conn = get_conn("market")
    try:
        _ensure_table(conn)
        updated_at = _upsert(conn, module, payload_str)
        print("  static[%s]: MySQL 落库 OK (%d bytes)" % (module, len(payload_str)))
        return updated_at
    finally:
        conn.close()


def _process(kind):
    if kind not in _MODULES:
        raise ValueError("未知模块: " + kind)
    js_file, vname = _MODULES[kind]
    raw = _extract(js_file, vname)
    obj = json.loads(raw)  # 校验确为合法 JSON
    payload_str = json.dumps(obj, ensure_ascii=False)
    updated_at = _persist(kind, payload_str)
    keys = len(obj) if isinstance(obj, dict) else None
    return {
        "ok": True,
        "kind": kind,
        "module": kind,
        "keys": keys,
        "updatedAt": updated_at.isoformat() if updated_at else None,
        "msg": "静态整理快照已落库（MySQL static_module_data）",
    }


def main():
    print("== 静态模块重整理落库 ==")
    kinds = sys.argv[1:]
    if not kinds or kinds == ["all"]:
        kinds = list(_MODULES.keys())
    results = []
    for k in kinds:
        try:
            r = _process(k)
            print("  %s: OK" % k)
            results.append(r)
        except Exception as e:
            print("  %s: 失败 - %s" % (k, e))
            results.append({"ok": False, "kind": k, "module": k, "error": str(e)})
    print("== 完成 ==")
    # 唯一供调用方解析的结构化行
    print("STATIC_REFRESH_RESULT:" + json.dumps(results, ensure_ascii=False))


if __name__ == "__main__":
    main()
