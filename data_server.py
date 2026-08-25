#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""StockInsightNote Data Server - serves static files + data fetch API.
Usage: python data_server.py [port]
Default port: 8090
"""
import sys
import os
# Force UTF-8 encoding on Windows
if sys.platform == 'win32':
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')

import http.server
import json
import re
import subprocess
import threading
import urllib.parse
import urllib.request
import urllib.error
import time
import math
import socket
from datetime import datetime, timedelta

# 去除系统代理环境变量：本机 HTTP_PROXY/HTTPS_PROXY 指向本地开发代理(127.0.0.1:7897)，
# 会强塞 akshare / 腾讯财经等公网接口请求，导致返回残缺或失败（如股东户数只拿到 12 期、
# 行情接口越界崩溃）。LLM 接口已自行用 urllib ProxyHandler({}) 绕过代理，故全局去代理
# 不影响 LLM；akshare/腾讯直连后实测可达且数据完整。
for _pk in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):
    os.environ.pop(_pk, None)

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8090
ROOT = os.path.dirname(os.path.abspath(__file__))


def _load_dotenv():
    """无依赖读取项目根目录 .env，把键值注入 os.environ（已存在的环境变量不覆盖）。

    LLM 相关配置（LLM_API_KEY / LLM_BASE_URL / LLM_MODEL）只放本地 .env、不入库，
    因此服务端必须自行加载，否则 llm_configured() 恒为 False。
    文件缺失或格式异常一律静默跳过：没有 key 就走诚实降级，绝不影响服务启动。
    """
    p = os.path.join(ROOT, '.env')
    if not os.path.isfile(p):
        return
    try:
        with open(p, 'r', encoding='utf-8') as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith('#') or '=' not in line:
                    continue
                k, v = line.split('=', 1)
                k, v = k.strip(), v.strip()
                if k and k not in os.environ:
                    os.environ[k] = v
    except Exception:
        pass


_load_dotenv()

# 用户本地数据（行情/买卖价/完整数据/笔记等）的磁盘落盘点。
# 由前端在每次变更时 POST 覆盖；即使页面以 file:// 双击打开，只要后端在运行，
# 数据就存到这里、跨浏览器重启保留。该文件不入库（见 .gitignore）。
USER_DATA_FILE = os.path.join(ROOT, "user_data.json")

# 写盘串行锁：/api/save_user_data 的前后端已改为「每请求唯一 tmp + os.replace」，
# 但 os.replace 之前的「写 tmp」仍需串行，避免多线程同时写各自 tmp 时磁盘 IO 争用
# 导致某一临时文件被截断/混合。仅锁写盘段，读路径(_api/load_user_data)不加锁以保持高并发。
_SAVE_LOCK = threading.Lock()

# 让后端自带 akshare 路径：即便用系统 python 运行 data_server.py，
# 也能从项目内的 py-backend/.venv 找到 akshare（用于抓取财报六关指标）。
_VENV_SP = os.path.join(ROOT, "py-backend", ".venv", "Lib", "site-packages")
if os.path.isdir(_VENV_SP) and _VENV_SP not in sys.path:
    sys.path.insert(0, _VENV_SP)

# 系统 Python 3.12（已安装 akshare）。akshare 依赖的抓取脚本（fetch_margin / fetch_news_count）
# 必须用它运行；其余（fetch_research_reports 依赖 NeoData 技能）沿用启动本进程的 python。
SYSTEM_PYTHON = r"C:\Users\honor\AppData\Local\Programs\Python\Python312\python.exe"

# 项目 venv（含 pymysql / akshare 等依赖），用于需要落库 MySQL 的重生成脚本，
# 避免 SYSTEM_PYTHON 缺 pymysql 导致 db_write_market 同步仅 warning、数据未落库。
VENV_PYTHON = r"D:\WorkBuddy\StockInsight\py-backend\.venv\Scripts\python.exe"


def _venv_python():
    """返回运行需落库 MySQL 的脚本所用的 python；venv 缺失时回退到当前 python。"""
    if os.path.isfile(VENV_PYTHON):
        return VENV_PYTHON
    return sys.executable or "python"


def _akshare_python():
    """返回运行 akshare 依赖脚本所用的 python；系统 Python 缺失时回退到当前 python。"""
    if os.path.isfile(SYSTEM_PYTHON):
        return SYSTEM_PYTHON
    return sys.executable or "python"


# ============== T04 用户私有数据双写（user.db + user_data.json 兼容） ==============
# 存储口径与 migrate_user.py 保持一致：state 内「私有子键」(watchlist/settings/notes/
# buysell_*/sotp_pe_*/tags/reportnotes/execremarks/provenance/schema_version/macro_*_manual)
# 行级存 user_state；「共享子键」(full_data/custom_stocks/quotes) 归属 market.db，不在此落库。

_USER_SHARED = {"stockinsight_full_data", "stockinsight_custom_stocks", "stockinsight_quotes"}
_USER_PRIVATE_PREFIXES = (
    "stockinsight_watchlist", "stockinsight_settings", "stockinsight_notes",
    "stockinsight_execremarks", "stockinsight_stock_tags", "stockinsight_reportnotes",
    "stockinsight_buysell", "stockinsight_sotp_pe", "stockinsight_tag_vocab",
    "stockinsight_provenance", "stockinsight_schema_version", "macro_",
)
_USER_SAVEDAT_KEY = "stockinsight_savedAt"


def _persist_user_db(data, uid=None):
    """T04 双写：把 user_data 的私有子键镜像进 user_state（按会话用户行级隔离）。

    与 migrate_user.py 同口径（私有子键行级存储，共享子键留给 market.db）。
    uid 由调用方从会话 Cookie 解析（B1：会话隔离）；None 时回退默认用户 kandy
    （开发模式匿名=kandy，保证旧数据/旧行为零回归）。
    值按前端原样落库（json.dumps(v) 不展开），保证 /api/load_user_data 还原后与 user_data.json
    逐字节一致（零回归）。user_data.json 仍保留作为回退。best-effort：异常向上抛，
    由调用方吞掉，绝不影响 /api/save_user_data 的成功返回。
    """
    import db_user
    state = (data or {}).get("state") or {}
    saved_at = (data or {}).get("savedAt")
    conn = db_user.get_user_conn()
    try:
        db_user.init_user_db()
        if uid is None:
            uid = db_user.ensure_default_user(conn)
        for k, v in state.items():
            if k in _USER_SHARED:
                continue
            if not k.startswith(_USER_PRIVATE_PREFIXES):
                continue
            # 标签键服务端拒收「空覆盖」：前端旧 session 可能残留空 {} 并经全量 push
            # 覆盖库内真实标签（此前已多次发生：恢复 65 只后又被清空成 "{}"）。若本次
            # 推来的是空 dict（含字符串/多重 JSON 编码形态），且库里已有非空合法标签，
            # 则跳过本次写入，保护服务端真实数据；正常非空标签照常写入。
            if k == "stockinsight_stock_tags":
                _tv = v
                if isinstance(_tv, str):
                    _g = 0
                    while isinstance(_tv, str) and _g < 4:
                        try:
                            _tv = json.loads(_tv)
                        except Exception:
                            _tv = None
                            break
                        _g += 1
                if isinstance(_tv, dict) and len(_tv) == 0:
                    try:
                        _row = conn.execute(
                            "SELECT value FROM user_state WHERE user_id=%s AND `key`='stockinsight_stock_tags'",
                            (uid,)).fetchone()
                        if _row and _row.get("value"):
                            _cv = _row.get("value")
                            if isinstance(_cv, str):
                                _g2 = 0
                                while isinstance(_cv, str) and _g2 < 4:
                                    try:
                                        _cv = json.loads(_cv)
                                    except Exception:
                                        _cv = None
                                        break
                                    _g2 += 1
                            if isinstance(_cv, dict) and len(_cv) > 0:
                                continue
                    except Exception:
                        pass
            db_user.upsert_user_state(conn, uid, k, json.dumps(v, ensure_ascii=False))
        if saved_at is not None:
            db_user.upsert_user_state(conn, uid, _USER_SAVEDAT_KEY,
                                      json.dumps(saved_at, ensure_ascii=False))
    finally:
        conn.close()
    # 结构化表写入（best-effort，符合规约「结构化数据必须持久化到数据库」）
    try:
        _persist_structured_tables(state, uid if uid is not None else 1)
    except Exception:
        import traceback as _tb2
        _tb2.print_exc()


def _persist_structured_tables(state, uid=1):
    """把 user_state JSON blob 拆分写入专用结构化表（规约：结构化数据必须持久化到数据库）。

    与 split_user_state_to_tables.py 同逻辑，但集成到 _persist_user_db 流程中，
    每次前端 push 时自动同步到结构化表。best-effort：异常向上抛由调用方吞。
    """
    import urllib.parse as _up
    import db_mysql

    def _parse(v):
        if v is None:
            return None
        if isinstance(v, (dict, list)):
            return v
        try:
            obj = json.loads(v)
            if isinstance(obj, str):
                try:
                    obj = json.loads(obj)
                except Exception:
                    pass
            return obj
        except Exception:
            return v

    # 1. user_watchlist
    wl = _parse(state.get('stockinsight_watchlist'))
    if isinstance(wl, list):
        for i, item in enumerate(wl):
            try:
                db_mysql.execute('market',
                    'INSERT INTO user_watchlist (user_id, symbol, name, market, code, currency, is_custom, sort_order) '
                    'VALUES (%s,%s,%s,%s,%s,%s,%s,%s) ON DUPLICATE KEY UPDATE name=VALUES(name), is_custom=VALUES(is_custom), sort_order=VALUES(sort_order)',
                    (uid, item.get('symbol', ''), item.get('name', ''), item.get('market', ''),
                     item.get('code', ''), item.get('currency', '¥'),
                     1 if item.get('is_custom') else 0, i))
            except Exception:
                pass

    # 2. user_notes
    notes = _parse(state.get('stockinsight_notes'))
    if isinstance(notes, list):
        for n in notes:
            try:
                db_mysql.execute('market',
                    'INSERT INTO user_notes (user_id, note_id, note_type, symbol, stock_name, tag, title, content, category) '
                    'VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) ON DUPLICATE KEY UPDATE title=VALUES(title), content=VALUES(content)',
                    (uid, n.get('id', ''), n.get('type', ''), n.get('symbol', ''),
                     n.get('stockName', ''), n.get('tag', ''), n.get('title', ''),
                     n.get('content', ''), n.get('type', '')))
            except Exception:
                pass

    # 3. user_settings + tags
    settings = _parse(state.get('stockinsight_settings'))
    tags = _parse(state.get('stockinsight_stock_tags'))
    if isinstance(settings, dict):
        for sym, cfg in settings.items():
            if not isinstance(cfg, dict):
                continue
            tag_list = tags.get(sym, []) if isinstance(tags, dict) else []
            tag_str = ','.join(tag_list) if isinstance(tag_list, list) else ''
            try:
                db_mysql.execute('market',
                    'INSERT INTO user_settings (user_id, symbol, buy_price, buy_method, sell_price, sell_method, buy_source, sell_source, tags) '
                    'VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) ON DUPLICATE KEY UPDATE '
                    'buy_price=VALUES(buy_price), sell_price=VALUES(sell_price), tags=VALUES(tags)',
                    (uid, sym, cfg.get('buy_price'), cfg.get('buy_method', ''),
                     cfg.get('sell_price'), cfg.get('sell_method', ''),
                     cfg.get('buy_source', ''), cfg.get('sell_source', ''), tag_str))
            except Exception:
                pass

    # 4. user_sotp_custom
    for k, v in state.items():
        if k.startswith('stockinsight_sotp_pe_'):
            rest = k[len('stockinsight_sotp_pe_'):]
            parts = rest.split('_', 1)
            if len(parts) == 2:
                sym = parts[0]
                seg_name = _up.unquote(parts[1])
                pe_val = _parse(v)
                try:
                    pe_float = float(pe_val)
                except Exception:
                    pe_float = None
                try:
                    db_mysql.execute('market',
                        'INSERT INTO user_sotp_custom (user_id, symbol, segment_name, pe) '
                        'VALUES (%s,%s,%s,%s) ON DUPLICATE KEY UPDATE pe=VALUES(pe)',
                        (uid, sym, seg_name, pe_float))
                except Exception:
                    pass

    # 5. exec_remarks + key_persons
    er = _parse(state.get('stockinsight_execremarks'))
    if isinstance(er, dict):
        for sym, entry in er.items():
            if not isinstance(entry, dict):
                continue
            remarks = entry.get('remarks', {})
            if isinstance(remarks, dict):
                for person, remark_list in remarks.items():
                    try:
                        db_mysql.execute('market',
                            'INSERT INTO key_persons (symbol, person_name, source, updated_at) '
                            'VALUES (%s,%s,%s,%s) ON DUPLICATE KEY UPDATE updated_at=VALUES(updated_at)',
                            (sym, person, 'exec_remarks_cache', entry.get('updatedAt', '')))
                    except Exception:
                        pass
                    if isinstance(remark_list, list):
                        for rmk in remark_list:
                            if isinstance(rmk, dict):
                                try:
                                    db_mysql.execute('market',
                                        'INSERT INTO exec_remarks (symbol, person_name, remark_date, remark, remark_text, source, ttl_until) '
                                        'VALUES (%s,%s,%s,%s,%s,%s,%s) ON DUPLICATE KEY UPDATE remark_text=VALUES(remark_text)',
                                        (sym, person, rmk.get('date', '') or None,
                                         (rmk.get('text', '') or rmk.get('content', ''))[:500],
                                         (rmk.get('text', '') or rmk.get('content', '')),
                                         rmk.get('source', ''), entry.get('ttlUntil', '')))
                                except Exception:
                                    pass

    # 6. macro 手动覆盖 → macro_indicators
    cpi_manual = _parse(state.get('macro_cpi_manual'))
    if isinstance(cpi_manual, list):
        for item in cpi_manual:
            if isinstance(item, dict):
                try:
                    db_mysql.execute('market',
                        'INSERT INTO macro_indicators (indicator_key, period, value, source, is_manual) '
                        'VALUES (%s,%s,%s,%s,1) ON DUPLICATE KEY UPDATE value=VALUES(value), is_manual=1',
                        ('cpi_manual', str(item.get('year', '')), item.get('value'), '用户手动覆盖'))
                except Exception:
                    pass
    growth_manual = _parse(state.get('macro_growth_manual'))
    if isinstance(growth_manual, dict):
        for sym, arr in growth_manual.items():
            if isinstance(arr, list):
                for item in arr:
                    if isinstance(item, dict):
                        try:
                            db_mysql.execute('market',
                                'INSERT INTO macro_indicators (indicator_key, period, value, source, is_manual) '
                                'VALUES (%s,%s,%s,%s,1) ON DUPLICATE KEY UPDATE value=VALUES(value), is_manual=1',
                                (f'growth_manual_{sym}', str(item.get('year', '')),
                                 item.get('value'), '用户手动覆盖'))
                        except Exception:
                            pass

    # 7. user_removed
    removed = _parse(state.get('stockinsight_removed'))
    if isinstance(removed, list):
        for sym in removed:
            try:
                db_mysql.execute('market',
                    'INSERT INTO user_removed (user_id, symbol) VALUES (%s,%s) ON DUPLICATE KEY UPDATE symbol=VALUES(symbol)',
                    (uid, sym))
            except Exception:
                pass


def _load_user_db(uid=None):
    """T04：从 user_state 读取指定用户（默认 kandy）的私有状态，返回 (private_state_dict, savedAt)。

    仅含私有子键（与 migrate_user.py 同口径）；无数据 / 文件缺失 / 异常返回 None，
    调用方据此回退 user_data.json 并与共享键合并，保证零回归。
    uid 由调用方从会话 Cookie 解析（B1：会话隔离）；None 时回退默认用户 kandy。
    """
    import db_user
    if not os.path.exists(db_user.USER_DB_PATH):
        return None
    conn = db_user.get_user_conn()
    try:
        if uid is None:
            uid = db_user.ensure_default_user(conn)
        rows = conn.execute(
            "SELECT `key`, `value` FROM user_state WHERE user_id=?", (uid,)).fetchall()
        if not rows:
            return None
        state = {}
        saved_at = None
        for r in rows:
            k, v = r["key"], r["value"]
            if k == _USER_SAVEDAT_KEY:
                try:
                    saved_at = json.loads(v)
                except Exception:
                    saved_at = v
                continue
            if k in _USER_SHARED:
                continue
            # 与 migrate_user.py 同口径：只认私有前缀子键，忽略任何杂项键（如历史遗留的 state/savedAt）
            if not k.startswith(_USER_PRIVATE_PREFIXES):
                continue
            try:
                _dec = json.loads(v)
                # 兼容历史迁移数据的双重 JSON 编码（字符串套字符串）
                if isinstance(_dec, str):
                    try:
                        _dec = json.loads(_dec)
                    except Exception:
                        pass
                state[k] = _dec
            except Exception:
                state[k] = v
        return (state, saved_at)
    finally:
        conn.close()


# ============== 认证基座（账号登录 + 管理员开号，MySQL 后端） ==============
# 自 server_fastapi.py（8091，已废弃）移植，数据源改为 db_user.py 的 MySQL
# （users / sessions / user_state 三表，铁律：认证/会话/用户状态全部落 MySQL）。
# 开发模式（DEPLOY_PUBLIC=0，默认）匿名=kandy，行为与现状完全一致（零回归）；
# 部署模式（DEPLOY_PUBLIC=1）强制登录，未登录访问受控 /api/* 返回 401、
# 受控 .html 302 重定向 /login.html?next=...。
import secrets as _secrets
try:
    import bcrypt as _bcrypt
except Exception:  # venv 未装 bcrypt 时降级：登录/建号会明确报错，不影响服务启动
    _bcrypt = None

SESSION_COOKIE = "si_session"
SESSION_TTL_DAYS = 30
_DEPLOY_PUBLIC = os.environ.get("DEPLOY_PUBLIC") == "1"
_PUBLIC_APIS = {"/api/health", "/api/auth/login"}

# 登录限流（同 ip+账号 5 次失败锁 15 分钟；内存级，LAN MVP 可接受，重启失效）
_login_lock = threading.Lock()
_login_fails = {}
MAX_FAILS = 5
LOCK_WINDOW = 900


def _ensure_seed_admin():
    """首批：若 users 表为空，种子 kandy 管理员（role=admin, status=active, bcrypt(kandy1221)）。

    兼容历史数据：若 kandy 已存在但缺 password_hash（旧版占位行）或角色非 admin，
    则补设种子密码并升级为 admin——保证「保留 kandy 管理员」且登录可用；
    绝不改动 user_state 中既有业务数据（watchlist/notes 等旧数据保留）。
    """
    if _bcrypt is None:
        print("  [auth] 警告：bcrypt 未安装，无法初始化/校验密码")
        return
    import db_user
    conn = db_user.get_user_conn()
    try:
        db_user.init_user_db()
        row = conn.execute(
            "SELECT id, username, role, status, password_hash FROM users WHERE username=%s",
            ("kandy",)).fetchone()
        if row is None:
            # 表非空但无 kandy：不臆造账号，交给管理员开号；仅空表时种子
            if conn.execute("SELECT COUNT(*) AS c FROM users").fetchone()["c"] != 0:
                return
            ph = _bcrypt.hashpw(b"kandy1221", _bcrypt.gensalt()).decode("utf-8")
            conn.execute(
                "INSERT INTO users(username,email,password_hash,role,status,created_at) "
                "VALUES(%s,%s,%s,%s,%s,%s)",
                ("kandy", None, ph, "admin", "active", datetime.now().isoformat()))
            conn.commit()
            print("  [auth] 已种子 kandy 管理员（空表首启）")
            return
        # kandy 已存在：补齐凭据/角色，保证沿用种子密码可登录（不覆盖已有非空密码）
        need_update = False
        if not row["password_hash"]:
            need_update = True
        if row["role"] not in ("admin", "owner"):
            need_update = True
        if row["status"] != "active":
            need_update = True
        if need_update:
            ph = row["password_hash"] or _bcrypt.hashpw(
                b"kandy1221", _bcrypt.gensalt()).decode("utf-8")
            conn.execute(
                "UPDATE users SET password_hash=%s, role='admin', status='active' WHERE id=%s",
                (ph, row["id"]))
            conn.commit()
            print("  [auth] 已补齐 kandy 管理员凭据/角色（id=%s）" % row["id"])
    finally:
        conn.close()


def _create_session(user_id, ua, ip):
    """创建会话并落 MySQL sessions 表，返回 (token, expires_at)。"""
    token = _secrets.token_hex(32)
    now = datetime.now()
    exp = now + timedelta(days=SESSION_TTL_DAYS)
    import db_user
    conn = db_user.get_user_conn()
    try:
        conn.execute(
            "INSERT INTO sessions(token,user_id,created_at,expires_at,user_agent,ip) "
            "VALUES(%s,%s,%s,%s,%s,%s)",
            (token, user_id, now.strftime("%Y-%m-%d %H:%M:%S"),
             exp.strftime("%Y-%m-%d %H:%M:%S"), (ua or "")[:500], (ip or "")[:50]))
        conn.commit()
    finally:
        conn.close()
    return token, exp


def _get_session_user(token):
    """按 token 查 MySQL sessions 联 users，返回用户信息 dict 或 None；过期会话即删。"""
    if not token:
        return None
    import db_user
    conn = db_user.get_user_conn()
    try:
        row = conn.execute(
            "SELECT s.user_id, u.username, u.role, u.status, s.expires_at "
            "FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=%s",
            (token,)).fetchone()
        if not row:
            return None
        exp = row["expires_at"]
        if exp is not None:
            if isinstance(exp, str):
                try:
                    exp = datetime.fromisoformat(exp)
                except Exception:
                    exp = None
            if exp is not None and exp < datetime.now():
                conn.execute("DELETE FROM sessions WHERE token=%s", (token,))
                conn.commit()
                return None
        return {"user_id": row["user_id"], "username": row["username"],
                "role": row["role"], "status": row["status"]}
    finally:
        conn.close()


def _delete_session(token):
    if not token:
        return
    import db_user
    conn = db_user.get_user_conn()
    try:
        conn.execute("DELETE FROM sessions WHERE token=%s", (token,))
        conn.commit()
    finally:
        conn.close()


def _set_session_cookie(handler, token, exp):
    """写 HttpOnly 会话 Cookie（SameSite=Lax; Path=/）；部署模式追加 Secure。"""
    max_age = max(1, int((exp - datetime.now()).total_seconds()))
    attrs = "HttpOnly; SameSite=Lax; Path=/; Max-Age=%d" % max_age
    if _DEPLOY_PUBLIC:
        attrs += "; Secure"
    handler.send_header("Set-Cookie", "%s=%s; %s" % (SESSION_COOKIE, token, attrs))


def _clear_session_cookie(handler):
    handler.send_header("Set-Cookie",
                        "%s=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0" % SESSION_COOKIE)


def _check_lock(ip, username):
    key = (ip, username)
    with _login_lock:
        rec = _login_fails.get(key)
        if not rec:
            return False
        if (time.time() - rec[1]) >= LOCK_WINDOW:
            _login_fails.pop(key, None)
            return False
        return rec[0] >= MAX_FAILS


def _register_fail(ip, username):
    with _login_lock:
        rec = _login_fails.get((ip, username))
        if not rec:
            _login_fails[(ip, username)] = [1, time.time()]
        else:
            rec[0] += 1


def _clear_fail(ip, username):
    with _login_lock:
        _login_fails.pop((ip, username), None)


# ============== full_data 服务端权威保护（B2，自 server_fastapi.py 移植） ==============

def _count_full_data_stocks(s):
    """把 full_data 任意历史形态（单/多重 JSON 编码）归一成 symbol->数据 字典，返回股票数。"""
    if not s:
        return 0
    v = s
    for _ in range(4):
        if isinstance(v, dict):
            return len(v)
        if isinstance(v, str):
            s2 = v.strip()
            if not s2:
                return 0
            try:
                v = json.loads(s2)
            except Exception:
                return 0
        else:
            return 0
    return 0


def _allow_full_data_write(val, user_id, conn):
    """仅当传入 full_data 股票数 >= 服务端现有值时放行覆盖（首次/现有为空则放行）。

    防止客户端把残缺/空快照回写覆盖服务端已存的更完整数据（K线/分红/财报/六关），
    这是此前历史数据被反复冲掉的根因。无论客户端代码新旧版本，服务端权威保护始终生效。
    数据源：MySQL user_state（本仓库 full_data 属共享键、落 user_data.json 层，
    由 _merge_full_data_protected 按 symbol 并集保护；本函数为股票数口径的兜底校验）。
    """
    try:
        existing = conn.execute(
            "SELECT value FROM user_state WHERE user_id=%s AND `key`='stockinsight_full_data'",
            (user_id,)).fetchone()
        if not existing or not existing["value"]:
            return True
        ext_n = _count_full_data_stocks(existing["value"])
        inc_n = _count_full_data_stocks(val)
        if ext_n > 0 and inc_n < ext_n:
            print("WARN _allow_full_data_write: 拒收退化 full_data 写入 (incoming=%d < existing=%d stocks)，保留服务端数据" % (inc_n, ext_n))
            return False
        return True
    except Exception as e:
        print("WARN _allow_full_data_write: 校验异常，放行: %r" % (e,))
        return True


# ============== Data Fetch Functions ==============

def fetch_quote(market, code):
    """Fetch real-time quote from Tencent Finance"""
    url = f"https://qt.gtimg.cn/q={market}{code}"
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    resp = urllib.request.urlopen(req, timeout=15)
    raw = resp.read().decode("gbk", errors="replace")
    values = raw.strip().split('="')[1].strip('";').split("~")

    price = float(values[3]) if values[3] else 0
    prev_close = float(values[4]) if values[4] else 0

    if market != "hk":
        pe_ttm = float(values[39]) if len(values) > 39 and values[39] else 0
        total_mc = float(values[45]) if len(values) > 45 and values[45] else 0
        pb = float(values[46]) if len(values) > 46 and values[46] else 0
    else:
        pe_ttm = float(values[39]) if len(values) > 39 and values[39] else 0
        total_mc = float(values[44]) if len(values) > 44 and values[44] else 0
        pb = 0

    total_shares = round(total_mc / price, 4) if price > 0 else 0
    eps_ttm = round(price / pe_ttm, 4) if pe_ttm > 0 else 0

    return {
        "current_price": price,
        "prev_close": prev_close,
        "pe_ttm": pe_ttm,
        "pb": pb,
        "total_market_cap_yi": total_mc,
        "total_shares_yi": total_shares,
        "eps_ttm": eps_ttm,
    }


def fetch_dividends_sina(code):
    """Fetch A-share dividends from Sina Finance.
    表格列序：公告日期 | 送股(股) | 转增(股) | 派息(税前)(元)[每10股] | 进度 | 除权除息日 | 股权登记日 | ...
    派息(税前)(元) 为「每10股」金额，需 /10 得到每股股息(dps)。
    修复：旧实现遍历单元格找纯数字，先遇 送股=0（不满足 >0）、再遇 派息=280.242（不满足 <100），
    两头都不中导致所有 A 股分红返回 0 条。现直接定位第 4 列(派息)并 /10。"""
    url = f"https://vip.stock.finance.sina.com.cn/corp/go.php/vISSUE_ShareBonus/stockid/{code}/type/0.phtml"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        resp = urllib.request.urlopen(req, timeout=20)
        text = resp.read().decode("gbk", errors="replace")

        dividends = []
        all_rows = re.findall(r'<tr[^>]*>(.*?)</tr>', text, re.DOTALL)
        for row_html in all_rows:
            cells = re.findall(r'<td[^>]*>(.*?)</td>', row_html, re.DOTALL)
            if len(cells) < 4:
                continue
            date_match = re.search(r'(\d{4}-\d{2}-\d{2})', cells[0])
            if not date_match:
                continue
            date_str = date_match.group(1)
            year = int(date_str[:4])
            # 第 4 列(index 3) = 派息(税前)(元)，为每10股金额
            bonus_cell = re.sub(r'<[^>]+>', '', cells[3]).strip()
            m = re.search(r'([\d.]+)', bonus_cell)
            if not m:
                continue
            try:
                per10 = float(m.group(1))
            except ValueError:
                continue
            dps = round(per10 / 10.0, 4)
            if dps <= 0:
                continue
            dividends.append({
                "date": date_str,
                "dps": dps,
                "year": year,
            })

        dividends.sort(key=lambda x: x["date"], reverse=True)
        return dividends
    except Exception as e:
        print(f"  Sina dividend error: {e}")
        return []


def fetch_prices_chunked(market, code):
    """Fetch 5+ years of daily K-line data in chunks"""
    chunks = [
        ("2019-01-01", "2021-06-30"),
        ("2021-07-01", "2023-12-31"),
        ("2024-01-01", "2026-12-31"),
    ]

    all_prices = []
    prefix = market if market != "hk" else "hk"

    for start, end in chunks:
        url = f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param={prefix}{code},day,{start},{end},640,qfq"
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            resp = urllib.request.urlopen(req, timeout=20)
            raw_bytes = resp.read()
            try:
                data = json.loads(raw_bytes.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                data = json.loads(raw_bytes.decode("gbk", errors="replace"))
            key = f"{prefix}{code}"
            if key in data.get("data", {}):
                kline = data["data"][key].get("qfqday") or data["data"][key].get("day") or []
                raw   = data["data"][key].get("day") or kline
                for i, row in enumerate(kline):
                    # 成交量（手/股）：东财日K row[5]；缺失时置 None，前端量比降级。
                    vol = None
                    try:
                        if len(row) > 5 and row[5] not in (None, ""):
                            vol = round(float(row[5]), 2)
                    except (ValueError, TypeError):
                        vol = None
                    all_prices.append({
                        "date": row[0],
                        "open": round(float(row[1]), 2),
                        "close": round(float(row[2]), 2),
                        "high": round(float(row[3]), 2),
                        "low": round(float(row[4]), 2),
                        "vol": vol,
                        "raw_close": round(float(raw[i][2]), 2) if i < len(raw) else round(float(row[2]), 2),
                    })
            time.sleep(0.3)
        except Exception as e:
            print(f"  K-line chunk error {start}-{end}: {e}")

    # Remove duplicates, sort
    seen = set()
    unique = []
    for p in all_prices:
        if p["date"] not in seen:
            seen.add(p["date"])
            unique.append(p)
    unique.sort(key=lambda x: x["date"])
    return unique


def calc_ttm_dividends(dividends):
    """Calculate trailing 12 months DPS"""
    cutoff = datetime.now() - timedelta(days=365)
    ttm_dps = 0.0
    for d in dividends:
        try:
            d_date = datetime.strptime(d["date"], "%Y-%m-%d")
            if d_date > cutoff:
                ttm_dps += d["dps"]
        except Exception:
            pass
    return round(ttm_dps, 4)


def fetch_financials(market, code, hk_ind=None, max_div_year=None):
    """抓取年度财报（营收/净利）与六关指标，返回 {annual_financials, sixgate} 或 None。
    依赖 akshare（项目 venv 已装）。失败时返回 None，不影响 K线/分红刷新。
    hk_ind: 复用 fetch_stock_full_data 已抓取过的港股指标，避免重复请求触发限流。
    max_div_year: 分红列表里的最大财年，用作年报年份（避免依赖易限流的报表接口）。"""
    if market == "hk":
        return fetch_financials_hk(code, hk_ind, max_div_year)
    try:
        import akshare as ak
    except Exception as e:
        print(f"  akshare 不可用，跳过财报: {e}")
        return None
    sym_ak = ("sh" if market == "sh" else "sz") + code
    try:
        df = ak.stock_financial_abstract(symbol=sym_ak)
    except Exception as e:
        print(f"  财报抓取失败: {e}")
        return None
    try:
        import math
        periods = [c for c in df.columns if c not in ("选项", "指标")]
        data = {}
        for _, row in df.iterrows():
            ind = row["指标"]
            for p in periods:
                v = row[p]
                try:
                    if v is not None and not (isinstance(v, float) and math.isnan(v)):
                        data.setdefault(p, {})[ind] = float(v)
                except Exception:
                    pass
        annual = sorted([p for p in data if p.endswith("1231")])
        if not annual:
            return None
        years = annual[-5:]                      # 由 -3 改为 -5（匹配分红表需求）
        af = {}
        for p in years:
            yr = p[:4]
            d = data[p]
            rev = d.get("营业总收入")
            prof = d.get("归母净利润")
            eps = d.get("基本每股收益")          # 新增：年度基本每股收益（元）
            if rev and prof:
                af[yr] = {
                    "revenue": round(rev / 1e8, 2),
                    "profit": round(prof / 1e8, 2),
                    "eps": round(eps, 4) if (eps is not None and not (isinstance(eps, float) and math.isnan(eps))) else None,
                }
        lp = annual[-1]
        ld = data[lp]

        def g(name):
            v = ld.get(name)
            return round(v, 2) if isinstance(v, (int, float)) and not (isinstance(v, float) and math.isnan(v)) else None

        six = {
            "gross_margin": g("毛利率"),
            "net_margin": g("销售净利率"),
            "revenue_growth": g("营业总收入增长率"),
            "profit_growth": g("归属母公司净利润增长率"),
            "debt_ratio": g("资产负债率"),
            "roe": g("净资产收益率(ROE)"),
            "ocf_to_profit": g("经营活动净现金/归属母公司的净利润"),
            "fetched_period": lp,
        }
        return {"annual_financials": af, "sixgate": six}
    except Exception as e:
        print(f"  财报解析失败: {e}")
        return None


def fetch_financials_hk(code, ind=None, max_div_year=None):
    """港股年报（多年份营收/净利/EPS）+ 六关指标，来自 akshare。
    主源：stock_financial_hk_analysis_indicator_em（含 2017 起多年份，营收/净利/EPS/成长/毛利/净利/ROE/负债率/OCF）。
    回退：stock_hk_financial_indicator_em（仅最新一期 TTM）。ind 为已抓取指标，主源失败时回退用，避免重复请求。
    返回 {annual_financials, sixgate} 或 None。"""
    # —— 主源：多年份分析指标（营收/净利/EPS + 六关，覆盖最近 5 个财年） —— #
    try:
        import akshare as ak
        import math
        adf = ak.stock_financial_hk_analysis_indicator_em(symbol=code)
        if adf is not None and len(adf):
            adf = adf.copy()
            adf["_yr"] = adf["REPORT_DATE"].apply(lambda x: str(x)[:4])
            adf = adf[adf["_yr"].str.isdigit()]
            adf = adf.sort_values("REPORT_DATE")
            if len(adf):
                keep = adf["_yr"].tolist()[-5:]
                af = {}
                for _, row in adf[adf["_yr"].isin(keep)].iterrows():
                    def anum(col):
                        v = row.get(col)
                        try:
                            if v is None or (isinstance(v, float) and math.isnan(v)):
                                return None
                            return float(v)
                        except Exception:
                            return None
                    rev = anum("OPERATE_INCOME")
                    prof = anum("HOLDER_PROFIT")
                    eps = anum("BASIC_EPS")
                    af[row["_yr"]] = {
                        "revenue": round(rev / 1e8, 2) if rev is not None else None,
                        "profit": round(prof / 1e8, 2) if prof is not None else None,
                        "eps": round(eps, 4) if eps is not None else None,
                    }
                last = adf.iloc[-1]
                def ag(name):
                    v = last.get(name)
                    try:
                        if v is None or (isinstance(v, float) and math.isnan(v)):
                            return None
                        return round(float(v), 2)
                    except Exception:
                        return None
                ocf_ps = ag("PER_NETCASH_OPERATE")
                eps_last = ag("BASIC_EPS")
                ocf_to_profit = None
                if ocf_ps is not None and eps_last:
                    try:
                        ocf_to_profit = round(ocf_ps / eps_last, 2)
                    except Exception:
                        pass
                six = {
                    "gross_margin": ag("GROSS_PROFIT_RATIO"),
                    "net_margin": ag("NET_PROFIT_RATIO"),
                    "revenue_growth": ag("OPERATE_INCOME_YOY"),
                    "profit_growth": ag("HOLDER_PROFIT_YOY"),
                    "debt_ratio": ag("DEBT_ASSET_RATIO"),
                    "roe": ag("ROE_AVG"),
                    "ocf_to_profit": ocf_to_profit,
                    "fetched_period": last["_yr"],
                }
                if af or six.get("roe") is not None:
                    return {"annual_financials": af or None, "sixgate": six}
    except Exception as e:
        print(f"  HK analysis-indicator error: {e}")

    # —— 回退：仅最新一期（ind 或再抓一次） —— #
    try:
        import akshare as ak
        if ind is None:
            ind = fetch_hk_indicators(code) or {}

        # 最新财年：优先用分红列表最大财年；缺失时退回当前年-1（港股多为12月年终）
        af = {}
        latest_year = max_div_year
        if not latest_year:
            try:
                rep = ak.stock_financial_hk_report_em(stock=code)
                if rep is not None and len(rep):
                    yrs = [str(x)[:4] for x in rep["REPORT_DATE"] if x]
                    yrs = [y for y in yrs if y.isdigit()]
                    if yrs:
                        latest_year = max(yrs)
            except Exception as e:
                print(f"  HK report year error: {e}")
        if not latest_year:
            latest_year = str(datetime.now().year - 1)
        try:
            latest_year_i = int(latest_year)
        except Exception:
            latest_year_i = datetime.now().year - 1

        def g2(name):
            v = ind.get(name)
            return round(v, 2) if isinstance(v, (int, float)) else None

        if ind.get("revenue") and ind.get("profit"):
            af[str(latest_year_i)] = {
                "revenue": round(ind["revenue"] / 1e8, 2),
                "profit": round(ind["profit"] / 1e8, 2),
                "eps": g2("eps") if ind.get("eps") else None,
            }
        # 港股EPS回填：若只有最新一期有值，用其eps回填近5年缺失年份（用户可手动改写）
        latest_eps = None
        if str(latest_year_i) in af and af[str(latest_year_i)].get("eps"):
            latest_eps = af[str(latest_year_i)]["eps"]
        elif ind.get("eps"):
            latest_eps = g2("eps")
        if latest_eps and max_div_year:
            try:
                mdy = int(max_div_year)
                for yr in range(max(mdy - 4, latest_year_i - 4), latest_year_i + 1):
                    ys = str(yr)
                    if ys not in af:
                        af[ys] = {"revenue": None, "profit": None, "eps": latest_eps}
            except Exception as e:
                print(f"  HK eps backfill error: {e}")

        ocf_to_profit = None
        if ind.get("ocf_per_share") and ind.get("eps"):
            try:
                ocf_to_profit = round(ind["ocf_per_share"] / ind["eps"], 2)
            except Exception:
                pass
        six = {
            "gross_margin": None,  # 港股指标表不含毛利率，留空由前端灰显
            "net_margin": g2("net_margin"),
            "revenue_growth": g2("revenue_growth"),
            "profit_growth": g2("profit_growth"),
            "debt_ratio": None,  # 同上
            "roe": g2("roe"),
            "ocf_to_profit": ocf_to_profit,
            "fetched_period": sorted(af.keys())[-1] if af else None,
        }
        if not af and six.get("roe") is None:
            return None
        return {"annual_financials": af or None, "sixgate": six}
    except Exception as e:
        print(f"  港股财报解析失败: {e}")
        return None


# 情绪面新闻抓取：基于标题/正文关键词的轻量极性分类（诚实标注为粗分类，非模型判定）
_SENT_BULL = ["增持", "买入", "利好", "增长", "超预期", "派息", "分红", "回购", "中标", "签约", "盈利", "扭亏", "上调", "突破", "创新高", "扩张"]
_SENT_BEAR = ["减持", "卖出", "利空", "下滑", "亏损", "下调", "退市", "处罚", "诉讼", "警示", "风险", "违约", "减值", "暴跌", "下修", "承压"]


def classify_sentiment(text):
    t = text or ""
    bull = sum(1 for w in _SENT_BULL if w in t)
    bear = sum(1 for w in _SENT_BEAR if w in t)
    if bull > bear:
        return "利好"
    if bear > bull:
        return "利空"
    return "中性"


def fetch_news(market, code):
    """抓取个股相关新闻（东方财富），返回 [{title, summary, time, source, url, sentiment}]。
    港股(code 为数字)与 A 股均可用。失败返回 []。"""
    try:
        import akshare as ak
        df = ak.stock_news_em(symbol=code)
        news = []
        for _, row in df.iterrows():
            title = str(row.get("新闻标题", "") or "")
            if not title:
                continue
            content = str(row.get("新闻内容", "") or "")
            t = str(row.get("发布时间", "") or "")
            src = str(row.get("文章来源", "") or "")
            url = str(row.get("新闻链接", "") or "")
            news.append({
                "title": title,
                "summary": content[:200],
                "time": t,
                "source": src,
                "url": url,
                "sentiment": classify_sentiment(title + " " + content),
            })
        return news[:20]
    except Exception as e:
        print(f"  news error: {e}")
        return []


def fetch_industry(code, market):
    """行业归属（akshare stock_individual_info_em），用于补全 watchlist 个股的行业赛道卡。
    仅取权威行业名称，不编造阶段/锚点（那些来自 INDUSTRY_DATA，缺则诚实留空）。"""
    try:
        import akshare as ak
        df = ak.stock_individual_info_em(symbol=code)
        info = dict(zip(df["item"], df["value"]))
        ind = info.get("行业") or info.get("Industry") or ""
        if ind and isinstance(ind, str) and 0 < len(ind.strip()) <= 20:
            return {"name": ind.strip()}
    except Exception as e:
        print(f"  industry error: {e}")
    return None


def persist_live_financials(symbol, sixgate, annual_financials, industry):
    """把六关 / 年度财报 / 行业归属持久化到 js/live_financials.js（bySymbol），
    使刷新后无需重抓即可渲染 六关 / 盈利与质量 / 行业赛道（覆盖全部股票）。
    带 Windows 文件锁退避重试；落盘失败仅告警，不影响本次接口返回。"""
    if not symbol:
        return
    path = os.path.join(ROOT, "js", "live_financials.js")
    data = {}
    if os.path.exists(path):
        try:
            txt = open(path, encoding="utf-8", errors="replace").read()
            m = re.search(r"=\s*(\{.*\})\s*;", txt, re.S)
            if m:
                data = json.loads(m.group(1))
        except Exception:
            data = {}
    data.setdefault("bySymbol", {})
    entry = data["bySymbol"].get(symbol, {}) if isinstance(data.get("bySymbol"), dict) else {}
    if sixgate is not None:
        entry["sixgate"] = sixgate
    if annual_financials is not None:
        entry["annual_financials"] = annual_financials
    if industry is not None:
        entry["industry"] = industry
    entry["lastFetched"] = datetime.now().strftime("%Y-%m-%dT%H:%M:%S")
    data["bySymbol"][symbol] = entry
    body = "// Auto-generated live financials (sixgate / annual_financials / industry) - " + time.strftime("%Y-%m-%d %H:%M") + "\n"
    body += "const LIVE_FINANCIALS = " + json.dumps(data, ensure_ascii=False, indent=2) + ";\n"
    tmp = path + ".tmp"
    for _ in range(15):
        try:
            with open(tmp, "w", encoding="utf-8") as f:
                f.write(body)
            os.replace(tmp, path)
            return
        except Exception:
            time.sleep(0.3)


def _fetch_quarterly_hk(code):
    """港股单季财报（best-effort）：调用 fetch_hk_quarterly.build_rows。

    与文件内 A 股条目同口径（东财港股报告期报表的年初至今累计值原值），单季由前端
    qtrackSingleOf 差分还原。财年非自然年（如阿里巴巴财年 4/1 起算）会抛
    CaliberMismatch，按红线整只跳过返回 []。任何异常均降级为 []，绝不编造。
    """
    # HK 代码归一：去掉可能的 .HK 后缀；纯数字港股代码补零到 5 位
    # （akshare 要求 09618 而非 9618，否则接口返回结构异常 → build_rows 抛错）。
    code = str(code or "").strip().upper()
    if code.endswith(".HK"):
        code = code[:-3]
    if code.isdigit() and len(code) < 5:
        code = code.zfill(5)
    if not code:
        return []
    try:
        sys.path.insert(0, ROOT)
        from fetch_hk_quarterly import build_rows
        rows = build_rows(code)
        if not rows:
            return []
        n_fcf = sum(1 for r in rows if r.get("free_cash_flow_yi") is not None)
        print(f"    Quarterly(HK): {len(rows)} 期（FCF 补全 {n_fcf} 期）")
        return rows
    except Exception as e:
        print(f"    Quarterly(HK) error: {e}")
        return []


def fetch_quarterly(code, market):
    """单季财报（利润表 + 现金流量表补全 FCF），供前端 FCF / 近四季营收 / 净利润 卡。

    - A 股：新浪单季利润表(营收/净利) + akshare 现金流(补全 FCF/capex/经营净额)。
    - 港股：akshare 东财港股报告期利润表/现金流量表（fetch_hk_quarterly.build_rows），
      与文件内 A 股条目同口径（年初至今累计值），单季由前端 qtrackSingleOf 差分还原。
    - 若该股票已存在于 js/quarterly_financials.js（离线脚本已生成且 fetch_cash_flow.py 已补 FCF），
      则跳过，避免重复慢抓（akshare 现金流每只约 8~15s）。这是「更新全量数据」按钮对新自选股的补全兜底。
    - 失败返回 []（前端诚实降级，绝不编造）。
    """
    # 统一 symbol 计算（market -> 后缀）
    suffix = {"sh": "SH", "sz": "SZ", "hk": "HK"}.get(market)
    symbol = f"{code}.{suffix}" if suffix else f"{code}.HK"
    # 已在离线文件中：若已达阈值（≈5年）则跳过；否则重抓补全（避免陈旧短数据被永久跳过，
    # 导致「更新完整数据」永远刷新不出 5 年单季 / FCF）。
    skip_threshold = 20 if market in ("sh", "sz") else 16  # 港股 build_rows 上限 16 期
    try:
        qf_path = os.path.join(ROOT, "js", "quarterly_financials.js")
        if os.path.exists(qf_path):
            txt = open(qf_path, encoding="utf-8", errors="replace").read()
            m = re.search(r"=\s*(\{.*\})\s*;", txt, re.S)
            if m:
                qf = json.loads(m.group(1))
                existing = qf.get("bySymbol", {}).get(symbol)
                if isinstance(existing, list) and len(existing) >= skip_threshold:
                    print(f"    Quarterly 已存在 {len(existing)} 期（≈5年），跳过抓取 {symbol}")
                    return []
                elif isinstance(existing, list) and existing:
                    print(f"    Quarterly 仅 {len(existing)} 期（<5年），重新抓取补全 {symbol}")
    except Exception:
        pass

    if market == "hk":
        return _fetch_quarterly_hk(code)
    if market not in ("sh", "sz"):
        return []  # 未知市场暂不支持
    try:
        from fetch_financials import sina_quarterly_report
        rows = sina_quarterly_report(code)
        if not rows:
            return []
        sys.path.insert(0, ROOT)
        from cashflow_util import fetch_cashflow_map
        ak_sym = ("SH" if market == "sh" else "SZ") + code
        cf_map = fetch_cashflow_map(ak_sym)
        for r in rows:
            p = str(r.get("period", ""))
            cf = cf_map.get(p)
            if cf:
                r["net_cash_flow_operate_yi"] = cf["net_cash_flow_operate_yi"]
                r["net_cash_flow_invest_yi"] = cf["net_cash_flow_invest_yi"]
                r["net_cash_flow_finance_yi"] = cf["net_cash_flow_finance_yi"]
                r["capex_yi"] = cf["capex_yi"]
                r["free_cash_flow_yi"] = cf["free_cash_flow_yi"]
        n_fcf = sum(1 for r in rows if r.get("free_cash_flow_yi") is not None)
        print(f"    Quarterly: {len(rows)} 期（FCF 补全 {n_fcf} 期）")
        return rows
    except Exception as e:
        print(f"    Quarterly error: {e}")
        return []


def persist_quarterly(symbol, rows):
    """把单季财报（含 FCF）合并写回 js/quarterly_financials.js（bySymbol[symbol]）。
    离线脚本生成的全量文件与后端按需补全的新股共用同一份文件。Windows 文件锁退避重试。"""
    if not symbol or not isinstance(rows, list) or not rows:
        return
    path = os.path.join(ROOT, "js", "quarterly_financials.js")
    if not os.path.exists(path):
        return
    try:
        txt = open(path, encoding="utf-8", errors="replace").read()
        m = re.search(r"=\s*(\{.*\})\s*;", txt, re.S)
        if not m:
            return
        obj = json.loads(m.group(1))
        obj.setdefault("bySymbol", {})
        obj["bySymbol"][symbol] = rows
        body = ("// ============= 财报跟踪数据层（由 fetch_financials.py / fetch_cash_flow.py / data_server.py 自动生成，前端只读） =============\n"
                "// 数据来源：新浪单季利润表（A股）/ 港股财报（best-effort）/ akshare 现金流量表补全 FCF。bySymbol[sym] 为降序单季列表。\n")
        body += "const QUARTERLY_FINANCIALS = " + json.dumps(obj, ensure_ascii=False, indent=2) + ";\n"
        tmp = path + ".tmp"
        for _ in range(15):
            try:
                with open(tmp, "w", encoding="utf-8") as f:
                    f.write(body)
                os.replace(tmp, path)
                return
            except Exception:
                time.sleep(0.3)
    except Exception as e:
        print(f"  [warn] persist_quarterly failed: {e}")


# ============== 运行时自选股持久化（跨机器基线） ==============
# 背景：用户在 UI 里新增的自选股原本只落在 localStorage + user_data.json，而后者不入库
# （见 .gitignore），换机器 / 重新部署 / 清仓即丢。这里在每次保存用户数据时，把「非种子的
# 自定义股」抽出来写进受 git 跟踪的 js/user_watchlist_runtime.js 并做本地提交，使运行时
# 新增的股票与 js/user_watchlist.js 的种子一视同仁地成为跨机器持久化基线。
RUNTIME_WATCHLIST_REL = "js/user_watchlist_runtime.js"
RUNTIME_WATCHLIST_FILE = os.path.join(ROOT, "js", "user_watchlist_runtime.js")
SEED_WATCHLIST_FILE = os.path.join(ROOT, "js", "user_watchlist.js")
_RT_COMMIT_MIN_INTERVAL = 60.0   # 两次成功提交的最小间隔（秒）：高频保存时只落盘、不刷屏提交

_rt_lock = threading.Lock()      # 串行化「写文件 + git 提交」，避免并发保存请求交错
_rt_last_content = ""            # 上次已落盘的文件内容；内容无变化则不重复写盘
_rt_last_commit_ts = 0.0         # 上次提交「尝试」的时间戳（成功/失败都记，失败也据此节流，避免非 git 环境每次保存都起子进程）
_rt_pending_commit = False       # 有已落盘但尚未提交成功的改动；置位后由后续任意一次保存补提交

_RT_SYMBOL_RE = re.compile(r"^\d{4,6}\.(?:SH|SZ|HK)$")

_RUNTIME_WATCHLIST_HEADER = (
    "// js/user_watchlist_runtime.js — 运行时新增自选股（跨机器持久化基线，受 git 跟踪）\n"
    "//\n"
    "// 本文件由 data_server.py 自动写入并本地提交：内容为用户在 UI 里新增、且不属于\n"
    "// js/user_watchlist.js 种子的自选股。与种子一视同仁：展示、分析、面板渲染完全平等，\n"
    "// 唯一区别仅在于「数据源接口 + 展示币种」（港股 .HK 与 A股 .SZ/.SH 不同）。\n"
    "// name 取自前端条目 / stockinsight_custom_stocks 的真实名称；解析不到时回落为代码本身。\n"
    "// 手工编辑有效，但下次后端保存用户数据时会以前端自选列表为准整体重写。\n"
    "\n"
)


def _rt_parse_deep(value, max_depth=4):
    """健壮解析 localStorage 快照值：历史上出现过被多重 JSON.stringify 的情况。

    连续 json.loads 直到拿到 list/dict 或达到深度上限；解析不出结构则返回 None。
    与 universe.py._parse_json_deep / state.js.loadCustomStocksMap 同口径。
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


def _rt_seed_symbols():
    """解析 js/user_watchlist.js 的种子 symbol 集合（纯正则，不 eval/exec JS）。"""
    out = set()
    try:
        with open(SEED_WATCHLIST_FILE, "r", encoding="utf-8", errors="replace") as f:
            text = f.read()
    except Exception:
        return out
    for m in re.finditer(r'"symbol"\s*:\s*"([^"]+)"', text):
        out.add(m.group(1))
    return out


def _rt_market_of(symbol, given=None):
    """市场归属：优先用前端条目自带的 market，否则按 symbol 后缀推导。"""
    if isinstance(given, str) and given.strip().lower() in ("hk", "sh", "sz"):
        return given.strip().lower()
    up = symbol.upper()
    if up.endswith(".HK"):
        return "hk"
    if up.endswith(".SH"):
        return "sh"
    return "sz"


def _rt_resolve_name(symbol, item, custom_map):
    """名称解析：自选条目 name -> custom_stocks 快照 name -> 代码本身。绝不编造公司名。"""
    name = item.get("name") if isinstance(item, dict) else None
    if isinstance(name, str) and name.strip() and name.strip() != symbol:
        return name.strip()
    detail = custom_map.get(symbol) if isinstance(custom_map, dict) else None
    if isinstance(detail, dict):
        alt = detail.get("name")
        if isinstance(alt, str) and alt.strip() and alt.strip() != symbol:
            return alt.strip()
    return symbol  # 两处都查不到：如实回落为代码，由前端照常展示


def _collect_runtime_watchlist(data):
    """从保存负载中提取「运行时新增的自定义股」列表（按 symbol 升序去重）。

    data 形态为 {state: {localStorage 键值（字符串）}, savedAt: ...}（前端 pushUserStateToServer），
    兼容扁平形态（顶层直接就是 state）。种子股与内置股（is_custom 为假）一律排除。

    返回 list 表示「本次负载给出的完整运行时清单」（可以是空列表 = 运行时股已被全部移除）；
    返回 None 表示「本次负载没有有效自选信号」，调用方应跳过写盘以免误清空已固化的基线。
    """
    if not isinstance(data, dict):
        return None
    inner = data.get("state")
    state = inner if isinstance(inner, dict) else data
    watchlist = _rt_parse_deep(state.get("stockinsight_watchlist"))
    # 「没有信号」与「确实一只都没有」必须区分：负载缺失/损坏/空列表时返回 None，
    # 上层据此完全跳过写盘，避免一次异常保存把已固化的运行时基线清空（自选股恒有内置 16 只，
    # 正常保存的 watchlist 绝不可能为空）。真正移除运行时股时 watchlist 仍非空，能正常收敛。
    if not isinstance(watchlist, list) or not watchlist:
        return None
    seed = _rt_seed_symbols()
    if not seed:
        return None   # 种子文件读失败：此时无法判定谁是种子，宁可不写，也不把 49 只种子误固化
    custom_map = _rt_parse_deep(state.get("stockinsight_custom_stocks"))
    if not isinstance(custom_map, dict):
        custom_map = {}
    out = []
    seen = set()
    for item in watchlist:
        if not isinstance(item, dict):
            continue
        symbol = str(item.get("symbol") or "").strip()
        if not symbol or not _RT_SYMBOL_RE.match(symbol):
            continue
        if symbol in seed or symbol in seen:
            continue          # 种子已在受跟踪文件里，无需重复固化
        if not item.get("is_custom"):
            continue          # 种子股（real_data.js / extra_stocks.js）不进运行时基线
        seen.add(symbol)
        out.append({
            "symbol": symbol,
            "name": _rt_resolve_name(symbol, item, custom_map),
            "market": _rt_market_of(symbol, item.get("market")),
            "is_custom": True,
        })
    out.sort(key=lambda e: e["symbol"])   # 稳定排序：避免前端列表顺序抖动引发无谓写盘/提交
    return out


def _rt_git_commit(count):
    """best-effort 本地提交（只提交本文件，不 push）。失败仅打印告警，返回是否成功。

    只做本地 commit：本仓库的 push 凭据不在服务进程里，push 必失败且非本功能目标。
    用 pathspec 限定提交范围，避免把用户工作区中已 stage 的其它改动一并带进这次自动提交。
    """
    try:
        add = subprocess.run(["git", "add", RUNTIME_WATCHLIST_REL],
                             cwd=ROOT, capture_output=True, timeout=30)
        if add.returncode != 0:
            print(f"  [warn] runtime-watchlist git add 失败: {add.stderr.decode('utf-8', 'replace').strip()}")
            return False
        # 已无待提交内容（内容与 HEAD 一致，通常是进程重启后的补提交探测）：视为成功，避免
        # 反复触发「nothing to commit」告警。用退出码判断而非匹配文案，不受 git 语言环境影响。
        staged = subprocess.run(["git", "diff", "--cached", "--quiet", "--", RUNTIME_WATCHLIST_REL],
                                cwd=ROOT, capture_output=True, timeout=30)
        if staged.returncode == 0:
            return True
        msg = f"chore: persist runtime watchlist ({count} stocks)"
        cm = subprocess.run(["git", "commit", "-m", msg, "--", RUNTIME_WATCHLIST_REL],
                            cwd=ROOT, capture_output=True, timeout=60)
        if cm.returncode != 0:
            detail = (cm.stdout.decode("utf-8", "replace") + cm.stderr.decode("utf-8", "replace")).strip()
            print(f"  [warn] runtime-watchlist git commit 未完成: {detail[:200]}")
            return False
        print(f"  [runtime-watchlist] 已本地提交（{count} 只）")
        return True
    except Exception as e:
        print(f"  [warn] runtime-watchlist git commit 异常: {e}")
        return False


def _rt_maybe_commit_locked(count):
    """在已持有 _rt_lock 的前提下，按节流尝试提交「已落盘但尚未提交成功」的改动。

    必须由每一条通往 return 的路径统一调用（包括内容无变化的早退路径）：否则一旦某次改动
    落在节流窗口内、或提交失败，而此后前端只是周期性重复保存相同内容，这次改动就再也拿不到
    提交机会（只能等下一次「内容变化」被连带提交）。这里用 _rt_pending_commit 兜住这种情况。
    """
    global _rt_pending_commit, _rt_last_commit_ts
    if not _rt_pending_commit:
        return
    now = time.time()
    if now - _rt_last_commit_ts < _RT_COMMIT_MIN_INTERVAL:
        return   # 节流窗口内：保持 pending，随后任意一次保存都会再来一次
    _rt_last_commit_ts = now         # 尝试即记时：提交失败时同样节流，避免每次保存都起 git 子进程
    if _rt_git_commit(count):
        _rt_pending_commit = False   # 失败则保持 pending，由后续保存自动重试


def persist_runtime_watchlist(data):
    """把运行时 UI 新增的自选股固化到受 git 跟踪的 js/user_watchlist_runtime.js 并本地提交。

    全程 best-effort：任何异常都在本函数内吞掉并打印，绝不影响 /api/save_user_data 的返回。
    - 内容相对上次无变化时不重复写盘（但仍会补提交此前欠下的改动）；
    - 写盘走 tmp + os.replace 原子替换（与其它 persist_* 一致）；
    - 提交做 60s 节流：窗口内只落盘并置 pending，之后任意一次保存都会把它补提交。
    """
    global _rt_last_content, _rt_pending_commit
    try:
        runtime_list = _collect_runtime_watchlist(data)
        if runtime_list is None:
            return   # 负载无有效自选信号（缺失/损坏/空）：保持已固化的基线不动
        body = (_RUNTIME_WATCHLIST_HEADER
                + "window.USER_WATCHLIST_RUNTIME = "
                + json.dumps(runtime_list, ensure_ascii=False, indent=2)
                + ";\n")
        with _rt_lock:
            if body == _rt_last_content:
                _rt_maybe_commit_locked(len(runtime_list))   # 内容没变，但可能还欠着一次提交
                return
            if not _rt_last_content and os.path.exists(RUNTIME_WATCHLIST_FILE):
                # 进程刚启动：先与磁盘现有内容比对，避免重启后的第一次保存产生空提交。
                # 但上一进程可能正是「已落盘、未提交」就退出的，故仍挂 pending 探测一次；
                # 若确无待提交内容，_rt_git_commit 会识别为已是最新并直接成功返回。
                try:
                    with open(RUNTIME_WATCHLIST_FILE, "r", encoding="utf-8", errors="replace") as f:
                        if f.read() == body:
                            _rt_last_content = body
                            _rt_pending_commit = True
                            _rt_maybe_commit_locked(len(runtime_list))
                            return
                except Exception:
                    pass
            tmp = RUNTIME_WATCHLIST_FILE + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                f.write(body)
            os.replace(tmp, RUNTIME_WATCHLIST_FILE)
            _rt_last_content = body
            _rt_pending_commit = True
            print(f"  [runtime-watchlist] 已写入 {len(runtime_list)} 只运行时自选股")
            _rt_maybe_commit_locked(len(runtime_list))
    except Exception as e:
        print(f"  [warn] persist_runtime_watchlist failed: {e}")


# ============= 累积型数据的覆盖防护 =============
# 背景（真实事故）：/api/save_user_data 是「整份替换」语义——前端把自己那份 localStorage
# 全量 POST 上来覆盖磁盘。但 localStorage 是**每个页面各自的快照**，而 scripts/ 下的补数脚本
# 直接改磁盘上的 user_data.json。于是出现这个竞态：
#   1. 用户开着页面（其快照里只有 55 只的完整数据）；
#   2. 脚本在磁盘上把数据补到 65 只；
#   3. 页面任意一次 setItem 触发保存，把陈旧的 55 只推上来 → 脚本补的 10 只被静默删除。
# 现场证据：根目录曾残留一个 savedAt 更新于主文件的 user_data.json.tmp，其中
#   - stockinsight_full_data 只有 55 只，缺的恰好是脚本补的 10 只 A 股；
#   - stockinsight_custom_stocks 虽然还是 49 条，但那 10 只已被掏成「全 0 / null」空壳
#     （completeness 打分 9 -> 0），即 buildStockFromCustomDetail(sym, {}) 的占位形态。
# 那次只是碰巧没走完 os.replace 才幸免。
#
# 对策：对下列**累积型键**改为「按 symbol 并集合并」，重叠时保留更完整的一份。
#   - stockinsight_full_data    ：每只股票的 K线/分红/财报快照；
#   - stockinsight_custom_stocks：自定义股详情快照，是 js/state.js 兜底建仓路径
#                                 （「自定义股兜底恢复」段）的**权威源**，被掏空会
#                                 直接导致 UI 退化为「需补充」。
# 两者语义上都是只增资产：用户「移除自选股」走的是 stockinsight_removed，不会、也不该
# 通过把这两个键里的条目抹成空壳来表达。因此并集不违背任何用户意图，而整份替换会真丢数据。
# 其它所有键（watchlist/quotes/notes/settings...）保持原有的整份替换语义不变。
FULL_DATA_STATE_KEY = "stockinsight_full_data"
CUSTOM_STOCKS_STATE_KEY = "stockinsight_custom_stocks"

# 受并集合并保护的键（值形态均为 symbol -> 记录 的字典）
_PROTECTED_MAP_KEYS = (FULL_DATA_STATE_KEY, CUSTOM_STOCKS_STATE_KEY)

# 打分用字段：与 js/sidebar.js.validateStockData 关注的字段保持一致
_FD_SCALAR_FIELDS = ("current_price", "pe_ttm", "total_market_cap_yi",
                     "total_shares_yi", "dps_ttm")


def _full_data_to_dict(val):
    """把 full_data 归一为 dict（symbol -> 记录）。无法得到 dict 时返回 None。

    复用 _rt_parse_deep：它能吃 dict、单重编码 JSON 字符串，以及历史上出现过的
    多重 JSON 编码字符串。这里额外要求最终必须是 dict（list 不是合法 full_data）。
    """
    parsed = _rt_parse_deep(val)
    return parsed if isinstance(parsed, dict) else None


def _record_score(rec):
    """给单只股票的完整数据记录打「完整度」分，用于重叠时保留更充实的一份。

    非 dict 记为 -1，保证任何合法记录都优先于损坏记录。
    """
    if not isinstance(rec, dict):
        return -1
    score = 0
    for field in _FD_SCALAR_FIELDS:
        if rec.get(field):          # None / 0 / '' 均视为缺失
            score += 1
    history = rec.get("price_history")
    if isinstance(history, dict) and history.get("closes"):
        score += 2                  # K线是评估的地基，权重最高
    if rec.get("dividends"):
        score += 1
    if rec.get("has_full_data"):
        score += 1
    return score


def _merge_symbol_map(incoming, existing):
    """按 symbol 并集合并两份「symbol -> 记录」映射。

    - 磁盘独有的 symbol：保留（防陈旧覆盖的核心）；
    - 两边都有：按 _record_score 取更完整的一份，同分取本次上传的（更新鲜）。

    返回 (merged, preserved, rescued)：
      preserved = 本次上传里没有、靠磁盘保住的 symbol；
      rescued   = 两边都有但上传版本更空、因此保留了磁盘版本的 symbol。
    """
    merged = dict(existing)
    rescued = []
    for symbol, record in incoming.items():
        if symbol not in merged:
            merged[symbol] = record
            continue
        if _record_score(record) >= _record_score(merged[symbol]):
            merged[symbol] = record     # 同分取新：本次上传更新鲜
        else:
            rescued.append(symbol)      # 上传的是空壳，保留磁盘上更完整的一份
    preserved = [s for s in merged if s not in incoming]
    return merged, preserved, rescued


def _merge_full_data_protected(data, uid=None):
    """对累积型键（见 _PROTECTED_MAP_KEYS）做并集合并，防陈旧快照静默删数据。

    - 入参不含 / 无法解析这些键：原样返回，不做任何干预（不臆测、不补造）。
    - 合并结果以**单重编码 JSON 字符串**写回，维持与 localStorage 镜像一致的字符串契约
      （前端 loadFullDataMap / loadCustomStocksMap 走的都是 string -> dict）。
    - 方案B：并集基线从「全局 user_data.json」改为「该用户自己的 user_state」，彻底按
      uid 隔离（多用户互不影响，且不再依赖全局文件）。uid 为 None 时（理论不可达，
      因 save 路径必有会话）退化为空基线，仅用本次上传。

    全程 best-effort：任何异常都吞掉并返回原始 data，绝不让防护逻辑本身弄坏保存。
    """
    try:
        if not isinstance(data, dict):
            return data
        state = data.get("state")
        if not isinstance(state, dict):
            return data

        # 先把本次负载里「存在且可解析」的受保护键收齐；一个都没有就不必读磁盘。
        incoming_maps = {}
        for key in _PROTECTED_MAP_KEYS:
            if key not in state:
                continue
            parsed = _full_data_to_dict(state.get(key))
            if parsed is not None:
                incoming_maps[key] = parsed
        if not incoming_maps:
            return data

        # 方案B：并集基线从「该用户 user_state」取（不再读全局 user_data.json）。
        # 复用 _load_user_db 拿到该用户的完整 state（按 uid 隔离），多用户互不影响。
        disk_state = None
        if uid is not None:
            try:
                _pair = _load_user_db(uid=uid)
                if _pair is not None:
                    disk_state = _pair[0]  # (state_dict, savedAt)[0]
            except Exception as e:
                # 取不到用户历史：退化为「只用本次上传」，不阻断保存
                print(f"  [warn] 覆盖防护：用户 user_state 读取失败，跳过合并: {e}")
                return data
        if not isinstance(disk_state, dict):
            return data     # 首次保存，该用户无历史可保护

        for key, incoming in incoming_maps.items():
            existing = _full_data_to_dict(disk_state.get(key)) or {}
            if not existing:
                continue    # 磁盘本来就没有，无可保护，省掉一次序列化

            merged, preserved, rescued = _merge_symbol_map(incoming, existing)
            if preserved or rescued:
                print(f"  [覆盖防护/{key}] 本次上传 {len(incoming)} 条 -> 合并后 {len(merged)} 条")
                if preserved:
                    print(f"    保留磁盘独有 {len(preserved)} 条: "
                          f"{', '.join(sorted(preserved)[:20])}"
                          f"{' ...' if len(preserved) > 20 else ''}")
                if rescued:
                    print(f"    上传为空壳、保留磁盘完整版 {len(rescued)} 条: "
                          f"{', '.join(sorted(rescued)[:20])}"
                          f"{' ...' if len(rescued) > 20 else ''}")

            state[key] = json.dumps(merged, ensure_ascii=False)
        return data
    except Exception as e:
        print(f"  [warn] _merge_full_data_protected failed: {e}")
        return data


def fetch_stock_full_data(code, market):
    """Fetch complete data for a single stock"""
    print(f"\n[FETCH] Full data: {market}{code}...")

    # Determine symbol format
    if market == "sh":
        symbol = f"{code}.SH"
    elif market == "sz":
        symbol = f"{code}.SZ"
    else:
        symbol = f"{code}.HK"

    currency = "HK$" if market == "hk" else "\u00a5"

    # 1. Real-time quote
    print(f"  [1/3] Fetching quote...")
    q = fetch_quote(market, code)
    print(f"    Price: {currency}{q['current_price']}, PE: {q['pe_ttm']}, Market cap: {q['total_market_cap_yi']}亿")

    # 2. Dividends
    print("  [2/3] Fetching dividends...")
    if market != "hk":
        dividends = fetch_dividends_sina(code)
    else:
        dividends = fetch_dividends_hk(code)
    print(f"    Found {len(dividends)} dividend records")

    # TTM dividends
    ttm_dps = calc_ttm_dividends(dividends)
    dividend_yield = round(ttm_dps / q["current_price"] * 100, 2) if q["current_price"] > 0 else 0

    # 港股：用 akshare 指标表（仅抓一次，供分红与财报复用，避免限流）
    hk_ind = None
    if market == "hk":
        hk_ind = fetch_hk_indicators(code)
        if hk_ind and hk_ind.get("dps_ttm_hkd"):
            ttm_dps = round(hk_ind["dps_ttm_hkd"], 4)
            dividend_yield = round(hk_ind["dividend_yield"], 2) if hk_ind.get("dividend_yield") else dividend_yield

    # Annual summary
    annual = {}
    for d in dividends:
        yr = d["year"]
        if yr > 0:
            annual[yr] = round(annual.get(yr, 0) + d["dps"], 4)
    annual_dividends = {k: v for k, v in sorted(annual.items(), reverse=True)}

    # 3. K-line history — 优先从 MySQL 读（已有持久化数据），无则实时抓取
    print("  [3/4] Fetching K-line history...")
    prices = []
    try:
        import db_mysql
        _sym = f"{code}.{market.upper()}" if market != "hk" else f"{code}.HK"
        _rows = db_mysql.query("market",
            f"SELECT trade_date, open, high, low, close, volume FROM daily_prices WHERE symbol='{_sym}' ORDER BY trade_date")
        if _rows and len(_rows) > 100:
            prices = [{"date": str(r["trade_date"]), "open": float(r["open"]) if r["open"] else 0,
                       "close": float(r["close"]) if r["close"] else 0,
                       "high": float(r["high"]) if r["high"] else 0,
                       "low": float(r["low"]) if r["low"] else 0,
                       "vol": float(r["volume"]) if r["volume"] else None,
                       "raw_close": float(r["close"]) if r["close"] else 0} for r in _rows]
            print(f"    [MySQL] {len(prices)} trading days, {prices[0]['date']} ~ {prices[-1]['date']}")
        else:
            raise Exception("insufficient data in MySQL")
    except Exception:
        prices = fetch_prices_chunked(market, code)
        print(f"    [实时抓取] {len(prices)} trading days, {prices[0]['date'] if prices else 'N/A'} ~ {prices[-1]['date'] if prices else 'N/A'}")
        # 抓取后写回 MySQL 持久化
        if prices:
            try:
                _sym = f"{code}.{market.upper()}" if market != "hk" else f"{code}.HK"
                _data = [(_sym, p["date"], p["open"], p["high"], p["low"], p["close"], p.get("vol"), p.get("vol")) for p in prices]
                _sql = "INSERT INTO daily_prices (symbol,trade_date,open,high,low,close,volume,turnover) VALUES (%s,%s,%s,%s,%s,%s,%s,%s) ON DUPLICATE KEY UPDATE close=VALUES(close)"
                for i in range(0, len(_data), 500):
                    db_mysql.execute_many("market", _sql, _data[i:i+500])
                print(f"    [MySQL] 已持久化 {len(_data)} 条 K 线")
            except Exception as e:
                print(f"    [MySQL] 持久化失败: {e}")

    # 4. Financials (annual report + six-gate metrics)
    print("  [4/4] Fetching financials...")
    max_div_year = max([d.get("year") for d in dividends if d.get("year")], default=None)
    fin = fetch_financials(market, code, hk_ind, max_div_year)
    if fin:
        print(f"    Financial years: {list(fin['annual_financials'].keys())}, ROE: {fin['sixgate'].get('roe')}")
    else:
        print("    Financials skipped (akshare unavailable or fetch failed)")

    # 5. News / sentiment
    print("  [5/5] Fetching news...")
    news = fetch_news(market, code)
    print(f"    Found {len(news)} news items")

    # 5b. 行业归属（补全 watchlist 个股行业赛道卡；以 INDUSTRY_DATA 为准，此处作兜底）
    print("  [5b] Fetching industry...")
    industry = fetch_industry(code, market)
    if industry:
        print(f"    Industry: {industry.get('name')}")
    else:
        print("    No industry info")

    # 5c. 单季财报（FCF / 近四季营收 / 净利润）：A 股在线补全；已在离线文件中则跳过
    print("  [5c] Fetching quarterly financials...")
    quarterly = fetch_quarterly(code, market)

    # Build result
    cutoff_year = datetime.now().year - 4     # 滚动5年：如 2026 -> 2022 起
    recent_divs = [dv for dv in dividends if dv["year"] >= cutoff_year]

    result = {
        "symbol": symbol,
        "name": "",  # Will be filled by frontend
        "market": market,
        "currency": currency,
        "current_price": round(q["current_price"], 2),
        "prev_close": round(q["prev_close"], 2),
        "pe_ttm": round(q["pe_ttm"], 2),
        "pb": round(q.get("pb", 0), 2),
        "eps_ttm": round(q["eps_ttm"], 4),
        "total_market_cap_yi": round(q["total_market_cap_yi"], 2),
        "total_shares_yi": round(q["total_shares_yi"], 4),
        "dps_ttm": ttm_dps,
        "dividend_yield": dividend_yield,
        "dividends": recent_divs,
        "annual_dividends": annual_dividends,
        "news": news,
        "price_history": {
            "dates": [p["date"] for p in prices],
            "closes": [p["close"] for p in prices],
            "highs": [p["high"] for p in prices],
            "lows": [p["low"] for p in prices],
            "raw_closes": [p["raw_close"] for p in prices],
        },
        "annual_financials": fin["annual_financials"] if fin else None,
        "sixgate": fin["sixgate"] if fin else None,
        "industry": industry,
        "quarterly": quarterly,
    }

    # 成交量序列：仅当存在有效值时写入 price_history.vols（T1 量比依赖；缺失则前端降级「—」）
    _vols = [p.get("vol") for p in prices if p.get("vol") is not None]
    if _vols:
        result["price_history"]["vols"] = _vols

    # ---- T7-T8 方案2：真·联网补齐 16 gap 模块 + 港股脱水源 ----
    # 每个模块按其策略真实抓取/校验：策略A=单只实时(akshare) / 策略B=进程内全局 /
    # 策略C=批量数据文件存在性校验 / 派生=由父模块派生。港股专属模块(guba/margin/north)
    # 对港股诚实 GAP，绝不 A 股冒充港股。绝不为缺失模块编造数据。结果存入 result['gap_data']。
    gap_data = {}
    _gap_entries = []
    for _gm, _gl, _gs in _GAP_MODULE_META:
        _gdata, _gok, _gnote = fetch_gap_module(market, code, symbol, _gm, gap_data)
        gap_data[_gm] = _gdata
        _gap_entries.append({
            "module": _gm, "label": _gl, "source": _gs,
            "status": "covered" if _gok else "gap",
            "note": _gnote,
        })
    result["gap_data"] = gap_data

    # ---- T7-T8 全功能模块覆盖清单 + 缺失报告（对齐审计 D.4：完整数据须覆盖所有功能模块）----
    # status: covered=本次管线已抓且成功；gap=管线未串（须触发对应 fetch 脚本，暂不新增联网抓取）
    # 注：本函数只串 行情/分红/单季/年报/新闻/行业 6 类；其余模块通过各自 /api/fetch/* handler 触发，
    #      此处统一登记为 GAP 并标注触发方式，供「完整数据更新」返回缺失汇总（D.4 L265③）。
    _mkt_tag = "港股" if market == "hk" else "A股"
    _coverage = [
        {"module": "quote", "label": "行情数据", "source": "fetch_quote(新浪/腾讯/akshare)", "status": "covered" if q else "gap"},
        {"module": "dividend", "label": "分红股息", "source": "fetch_dividends_sina / fetch_dividends_hk", "status": "covered" if dividends else "gap"},
        {"module": "kline", "label": "K线历史", "source": "fetch_prices_chunked", "status": "covered" if prices else "gap"},
        {"module": "annual", "label": "年报/财务六关", "source": "fetch_financials(akshare)", "status": "covered" if fin else "gap"},
        {"module": "quarterly", "label": "单季/FCF", "source": "fetch_quarterly / fetch_cash_flow.py", "status": "covered" if quarterly else "gap"},
        {"module": "news", "label": "新闻/情绪", "source": "fetch_news", "status": "covered" if news else "gap"},
        {"module": "industry", "label": "行业赛道", "source": "fetch_industry / INDUSTRY_DATA", "status": "covered" if industry else "gap"},
    ] + _gap_entries
    _cov_covered = [c for c in _coverage if c["status"] == "covered"]
    _cov_gaps = [c for c in _coverage if c["status"] == "gap"]
    result["data_coverage"] = {
        "market": market,
        "market_tag": _mkt_tag,
        "total": len(_coverage),
        "covered": len(_cov_covered),
        "gaps": len(_cov_gaps),
        "modules": _coverage,
    }

    print(f"  [OK] Complete! {len(prices)} days, {len(dividends)} dividends, {len(news)} news, financials={'yes' if fin else 'no'}")
    print(f"  [COVERAGE] {_mkt_tag} 覆盖 {len(_cov_covered)}/{len(_coverage)} 模块 | GAP({len(_cov_gaps)}): " + ", ".join(g["label"] for g in _cov_gaps))
    return result


# ============== T7-T8 方案2：16 gap 模块真·联网补齐调度器 ==============
# 数据诚信铁律：绝不编造、绝不 A 股冒充港股、绝不个股特判。
# 模块策略：
#   A 策略（单只实时抓，akshare/网络）：news_count / margin(A股) / holders(key_persons) / celebrity(exec_remarks)
#   B 策略（进程内全局）：macro / observe
#   C 策略（批量数据文件存在性校验，由 T5 out-of-band 脚本落盘）：research / turnover5y /
#        guba / events / north / roe / segment / analyst
#   派生：sentiment_trend←news_count；activity←turnover5y
#   港股脱水源：guba/margin/north 为 A股专属 → 港股诚实 GAP；research 走港股脱水（数据文件已含港股）

# (module, label, source) —— 顺序即覆盖清单顺序；派生/依赖须排在父模块之后
_GAP_MODULE_META = [
    ("research", "研报跟踪", "fetch_research_reports.py(港股脱水照常)"),
    ("news_count", "新闻量", "fetch_news_count.py"),
    ("sentiment_trend", "情绪趋势(派生)", "NEWS_COUNT 极性聚合(派生)"),
    ("turnover5y", "5年换手率", "py-backend/fetch_turnover_5y.py"),
    ("activity", "成交活跃度", "py-backend/fetch_turnover_5y.py(派生)"),
    ("guba", "股吧情绪", "py-backend/fetch_social_sentiment.py"),
    ("margin", "融资融券", "fetch_margin.py"),
    ("macro", "宏观指标", "fetch_macro_indicators"),
    ("observe", "观察仓", "fetch_observe_data"),
    ("holders", "股东人数", "fetch_key_persons.py"),
    ("events", "重大事件", "fetch_events.py"),
    ("north", "北向资金", "akshare 沪深港通"),
    ("roe", "ROE 历史", "fetch_roe_history.py"),
    ("celebrity", "名人言论", "fetch_exec_remarks.py"),
    ("segment", "业务分部", "fetch_business_segments.py"),
    ("analyst", "分析师预测", "fetch_analyst_forecast.py / fetch_consensus_forecast.py"),
]

# ============== /api/kline 内存缓存（P0 首屏提速） ==============
# 日线数据相对静态（每日收盘后更新一次），TTL 内命中直接返回，跳过「新建远程 MySQL
# 连接 + 查 1851 行 + 序列化 96KB JSON」这条 0.5~0.9s 的热路径，页面刷新时 preload
# 的 16 个请求全部命中缓存（≈0ms）。多线程下用锁保证「检查-回源-写入」不重复并发回源。
_KLINE_CACHE = {}
_KLINE_CACHE_LOCK = threading.Lock()
_KLINE_CACHE_TTL = 1800  # 30 分钟


def _kline_cache_get(symbol):
    """命中且未过期返回 price_history dict，否则 None。"""
    entry = _KLINE_CACHE.get(symbol)
    if entry and (time.time() - entry[1]) < _KLINE_CACHE_TTL:
        return entry[0]
    return None


def _kline_cache_set(symbol, price_history):
    _KLINE_CACHE[symbol] = (price_history, time.time())


def _kline_batch_fetch(symbols):
    """批量拉取多只股票 K 线：优先命中内存缓存，未命中的合并成一次 IN 查询。
    返回 {symbol: price_history}（仅含可用的 ≥100 根 K 线的股票）。"""
    import db_mysql
    result = {}
    to_fetch = []
    for sym in symbols:
        ph = _kline_cache_get(sym)
        if ph is not None:
            result[sym] = ph
        else:
            to_fetch.append(sym)
    if to_fetch:
        try:
            in_clause = "(" + ",".join(["%s"] * len(to_fetch)) + ")"
            rows = db_mysql.query("market",
                "SELECT symbol, trade_date, open, high, low, close, volume FROM daily_prices "
                "WHERE symbol IN " + in_clause + " ORDER BY symbol, trade_date",
                tuple(to_fetch))
            grouped = {}
            for r in rows:
                grouped.setdefault(r["symbol"], []).append(r)
            for sym in to_fetch:
                rs = grouped.get(sym) or []
                if len(rs) > 10:
                    dates = [str(r["trade_date"]) for r in rs]
                    closes = [float(r["close"]) if r["close"] else 0 for r in rs]
                    highs = [float(r["high"]) if r["high"] else 0 for r in rs]
                    lows = [float(r["low"]) if r["low"] else 0 for r in rs]
                    vols = [float(r["volume"]) if r["volume"] else None for r in rs]
                    ph = {"dates": dates, "closes": closes, "highs": highs, "lows": lows,
                          "raw_closes": closes, "vols": vols}
                    _kline_cache_set(sym, ph)
                    result[sym] = ph
        except Exception:
            pass  # 未命中的保持缺失，不阻塞其余
    return result


# ============== 全量更新·单只实时刷新 handler 配置表 ==============
# 规约：点击「更新完整数据」后，个股所有功能数据都应全量刷新，不漏不出现无数据。
# 复用 run_fetch_script（禁用代理 + _akshare_python）+ _load_js_object 从 js 文件回读数据。
# 港股专属模块对港股诚实 GAP，绝不 A 股冒充港股。绝不编造数据。
_JSFILE_FETCH_SPECS = {
    "events": {
        "script": "fetch_events.py",
        "args": lambda sym, name, mkt: [sym],
        "jsfile": "js/events_data.js", "var": "EVENT_DATA", "keypath": ["bySymbol"],
        "timeout": 200, "hk_ok": True,
    },
    "roe": {
        "script": "fetch_roe_history.py",
        "args": lambda sym, name, mkt: ["--symbols", sym],
        "jsfile": "js/roe_history.js", "var": "ROE_HISTORY", "keypath": ["bySymbol"],
        "timeout": 120, "hk_ok": False,
    },
    "turnover": {
        "script": "py-backend/fetch_turnover_5y.py",
        "args": lambda sym, name, mkt: ["--symbols", sym],
        "jsfile": "js/turnover_5y.js", "var": "TURNOVER_5Y", "keypath": None,
        "timeout": 240, "hk_ok": True,
    },
    "guba": {
        "script": "py-backend/fetch_social_sentiment.py",
        "args": lambda sym, name, mkt: ["--symbols", sym.split(".")[0]],
        "jsfile": "js/guba_sentiment.js", "var": "GUBA_SENTIMENT", "keypath": None,
        "timeout": 120, "hk_ok": False,
    },
    "segment": {
        "script": "fetch_business_segments.py",
        "args": lambda sym, name, mkt: ["--symbol", sym],
        "jsfile": "business_segments.js", "var": "BUSINESS_SEGMENTS", "keypath": None,
        "timeout": 120, "hk_ok": False,
    },
    "filings": {
        "script": "fetch_filings_archive.py",
        "args": lambda sym, name, mkt: ["--symbol", sym, "--years", "5"],
        "jsfile": None, "var": None, "keypath": None,
        "timeout": 300, "hk_ok": True,
    },
}

# js 数据文件对象缓存（按 mtime），避免单只更新内重复解析大文件
_JS_OBJ_CACHE = {}


def _load_js_object(path, var_name):
    """读取 js 数据文件，提取 `const VAR = {...}` / `var VAR = {...}` 对象并 json.loads。
    失败返回 None（诚实：不伪造）。按 mtime 缓存。"""
    if not os.path.isfile(path):
        return None
    try:
        mtime = os.path.getmtime(path)
    except Exception:
        mtime = 0
    cache = _JS_OBJ_CACHE.get(path)
    if cache and cache[0] == mtime:
        return cache[1]
    try:
        txt = open(path, encoding="utf-8", errors="replace").read()
        m = re.search(r"(?:const|var)\s+" + re.escape(var_name) + r"\s*=\s*(\{)", txt)
        if not m:
            return None
        start = m.start(1)
        depth = 0
        for i in range(start, len(txt)):
            if txt[i] == "{":
                depth += 1
            elif txt[i] == "}":
                depth -= 1
                if depth == 0:
                    break
        obj = json.loads(txt[start:i + 1])
        _JS_OBJ_CACHE[path] = (mtime, obj)
        return obj
    except Exception:
        return None


def _datafile_has(module_file, var_name, symbol, keypath=None):
    """批量数据文件中本股是否已有真实数据；返回该记录或 None。"""
    obj = _load_js_object(module_file, var_name)
    if obj is None:
        return None
    cur = obj
    if keypath:
        for k in keypath:
            if isinstance(cur, dict) and k in cur:
                cur = cur[k]
            else:
                return None
    if isinstance(cur, dict) and symbol in cur:
        return cur[symbol]
    return None


# ============= NeoData API：分地区收入（主营业务构成）=============
# 规约：能用 API 获取的不要读财报 PDF。NeoData 返回「主营业务构成」markdown 表格含地域维度列，
# 直接解析境外/国外占比 + 绝对额，merge 写回 region_split_real.js（持久化）+ 返回 JSON 供前端即时更新。

NEODATA_ENDPOINT = "https://copilot.tencent.com/agenttool/v1/neodata"
NEODATA_TOKEN_FILES = [
    os.path.join(os.path.expanduser("~"), ".workbuddy", "skills", ".neodata_token"),
    os.path.join(os.path.expanduser("~"), ".workbuddy", ".neodata_token"),
]


def _read_neodata_token():
    """Read NeoData token from skill cache (12h validity). Returns token str or None."""
    import time
    for path in NEODATA_TOKEN_FILES:
        if not os.path.isfile(path):
            continue
        try:
            with open(path, "r", encoding="utf-8") as f:
                raw = f.read().strip()
            if raw.startswith("{"):
                data = json.loads(raw)
                token = data.get("token", "")
                saved_at = data.get("saved_at", 0)
                if token and (time.time() - saved_at < 12 * 3600):
                    return token
            elif raw:
                return raw  # legacy plain token
        except Exception:
            continue
    return None


def _merge_region_split_real(symbol, new_years):
    """把新年份数据仅持久化到 MySQL region_split 表（单一真相源）。

    注意：本函数不再直接写 js/region_split_real.js。JS 文件由
    scripts/gen_js_from_mysql.py region 统一从 MySQL 重新生成，
    以避免「直接写 JS」与「gen_js 重生成」两套格式不一致、互相覆盖。
    调用方在 merge 完成后应主动 trigger gen_js 重生成（见 _handle_fetch_region_split）。
    """
    # ---- 持久化到 MySQL region_split 表（修复根因：实时抓取必须落库，否则 gen_js_from_mysql 覆盖回 not_found）----
    try:
        import db_mysql

        def _num(v):
            if v is None or v == "":
                return None
            try:
                return float(v)
            except Exception:
                return None

        for _yr, _yv in new_years.items():
            _yr_int = int(str(_yr).replace("H1", "")) if "H1" in str(_yr) else int(_yr)
            _yv = _yv or {}
            db_mysql.execute(
                "market",
                "INSERT INTO region_split (symbol, year, status, overseas_pct, overseas_rev, "
                "domestic_rev, domestic_pct, total_rev, ann_date, source_url, page, method, "
                "period_label, report_type, updated_at) "
                "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s, NOW()) "
                "ON DUPLICATE KEY UPDATE status=VALUES(status), overseas_pct=VALUES(overseas_pct), "
                "overseas_rev=VALUES(overseas_rev), domestic_rev=VALUES(domestic_rev), "
                "domestic_pct=VALUES(domestic_pct), total_rev=VALUES(total_rev), "
                "ann_date=VALUES(ann_date), source_url=VALUES(source_url), page=VALUES(page), "
                "method=VALUES(method), period_label=VALUES(period_label), report_type=VALUES(report_type), "
                "updated_at=NOW()",
                (
                    symbol,
                    _yr_int,
                    _yv.get("status", ""),
                    _num(_yv.get("overseas_pct")),
                    _num(_yv.get("overseas_rev")),
                    _num(_yv.get("domestic_rev")),
                    _num(_yv.get("domestic_pct")),
                    _num(_yv.get("total_rev")),
                    _yv.get("ann_date"),
                    _yv.get("source_url"),
                    _yv.get("page"),
                    _yv.get("method", ""),
                    _yv.get("period_label"),
                    _yv.get("report_type", ""),
                ),
            )
    except Exception as _e:
        print("[_merge_region_split_real] MySQL 持久化失败（JS 需另行 gen_js 重生成）: %s" % _e)
    return True


def fetch_region_split_neodata(symbol, name="", merge=True):
    """Query NeoData API for 主营业务构成 (regional revenue breakdown).
    Parses markdown table 地域维度 column, extracts overseas pct + abs amount.
    Merges result into js/region_split_real.js (unless merge=False). Returns {ok, years, note}."""
    import re as _re
    token = _read_neodata_token()
    if not token:
        return {"ok": False, "error": "TOKEN_EXPIRED",
                "note": "NeoData 令牌过期/缺失，请在 WorkBuddy 对话中执行一次 NeoData 查询以刷新令牌"}
    def _get_content(query):
        """按查询词请求 NeoData，返回 (content, error)。content 为含「主营/地域」的召回片段。"""
        body = json.dumps({"query": query, "channel": "neodata", "sub_channel": "workbuddy"}).encode("utf-8")
        req = urllib.request.Request(NEODATA_ENDPOINT, data=body, method="POST",
                                     headers={"Authorization": "Bearer " + token,
                                              "Content-Type": "application/json"})
        try:
            resp = urllib.request.urlopen(req, timeout=30)
            text = resp.read().decode("utf-8")
        except Exception as e:
            return None, "NeoData 网络请求失败: %s" % e
        try:
            data = json.loads(text)
        except Exception:
            return None, "NeoData 返回非JSON"
        if str(data.get("code", "")) != "200":
            return None, "NeoData 错误: %s" % data.get("msg", "")
        api_recall = (data.get("data", {}) or {}).get("apiData", {}).get("apiRecall", []) or []
        content = None
        for r in api_recall:
            t = r.get("type", "")
            if "主营" in t or "地域" in t:
                content = r.get("content", "")
                break
        if not content:
            return None, "NeoData 未返回主营业务构成数据 (types: %s)" % [r.get("type") for r in api_recall]
        return content, None

    # 年报查询 + 中报查询分别跑（NeoData 非确定性：混合词可能只召回某一年表，分开命中率更高）
    # 年报查询：命中年报行（年末/年报类型）
    annual_queries = [
        "%s %s 年度报告 营业收入分地区构成 境内境外占比" % (name or symbol, symbol),
        "%s %s 年报 收入地区分布 中国 国际 海外占比" % (name or symbol, symbol),
    ]
    # 中报查询：命中中报行（半年报分地区）
    interim_queries = [
        "%s %s 中期报告 营业收入分地区构成 境内境外占比" % (name or symbol, symbol),
        "%s %s 中报 收入地区分布 中国 海外占比" % (name or symbol, symbol),
    ]
    contents = []
    last_err = None
    for q in annual_queries + interim_queries:
        c, err = _get_content(q)
        if c:
            contents.append(c)
        else:
            last_err = err
    if not contents:
        return {"ok": False, "error": last_err or "NeoData 未返回主营业务构成数据"}
    # ---------- 解析：遍历所有召回 content（年报+中报），合并分地区数据 ----------
    years = {}
    _any_parsed = False

    # 单位：亿元 / 亿人民币 / 亿元人民币 / 亿?美元 / 亿?港元 / 万元 / 元 均归一为「亿」量纲（货币另记）
    _UNIT_RE = r"(亿?人民币|亿元人民币|亿?美元|亿?港元|亿?港币|亿元|万元|元)"

    def _norm_rev(amt, unit):
        amt = float(amt)
        u = (unit or "").replace(" ", "")
        if u == "元":
            return amt / 1e8
        if u == "万元":
            return amt / 1e4
        return amt  # 亿元 / 亿人民币 / 亿美元 / 亿港元 等同「亿」量纲

    def _is_rmb(unit):
        u = (unit or "").replace(" ", "")
        return u in ("元", "万元", "亿元", "亿人民币", "亿元人民币")

    def _classify_region(name):
        """地域维度片段归类（兼容中英文标签）。
        domestic=中国大陆(不含港澳台)/国内/境内/内地/China；
        overseas=海外/境外/国外/外销/出口/国际/全球/美洲/欧洲/亚太/Rest of the World…
        关键点：
        - 「海外地区(包括中国港澳台)」含「中国」字样，必须先判海外关键词，否则会被误归国内；
        - 「港澳台/香港/澳门/台湾」出现在两地标签中（海外含港澳台 / 大陆不含港澳台），必须排除
          「不包括/不含」否定语境，否则「中国大陆(不包括中国港澳台)」会被误判海外。"""
        n = (name or "").strip()
        nl = n.lower()
        _neg = ("不包括" in n) or ("不含" in n)
        # 1) 海外优先：无歧义海外标记（海外/境外/国外/外销/出口 永不在国内标签中）
        if any(k in n for k in ("海外", "境外", "国外", "外销", "出口", "国际", "全球",
                                "美洲", "北美", "南美", "欧洲", "欧盟", "亚太",
                                "亚洲其他", "其他地区", "其他国家", "东南亚", "日本",
                                "韩国", "美国", "亚洲", "英国", "德国", "法国")) \
                or any(k in nl for k in ("rest of the world", "rest of world", "global",
                                         "overseas", "international", "foreign", "abroad",
                                         "world")):
            return "overseas"
        # 2) 港澳台类：仅在「非否定语境」下判海外（如「海外地区(包括港澳台)」）。
        #    注意「中国(包括港澳台地区)」「中国大陆(不包括中国港澳台)」也含港澳台字样，
        #    但属国内标签，故中文港澳台不作为独立判据，仅英文 hong kong/macau/taiwan 保留（带否定语境排除）。
        if (not _neg) and any(k in nl for k in ("hong kong", "macau", "taiwan")):
            return "overseas"
        # 3) 再判国内：中国大陆(不含港澳台)/国内/境内/内地/China
        if any(k in n for k in ("中国内地", "中国大陆", "国内", "境内", "中国", "内地")) \
                or nl == "china":
            return "domestic"
        return None

    def _extract_geo_segments(text):
        """从文本抽取「名称：营业收入AMT UNIT，占比PCT%」片段（兼容聚合行与分地区明细行）。"""
        segs = _re.findall(
            r'([^；;：:]+?)\s*[：:]\s*营业收入\s*([\d.]+)\s*' + _UNIT_RE + r'\s*[，,]?\s*占比\s*([\d.]+)\s*%',
            text)
        if not segs:
            # 纯文本风格：名称收入AMT UNIT（占比PCT%）
            segs = _re.findall(
                r'([^；;：:\n（(]+?)\s*收入\s*([\d.]+)\s*' + _UNIT_RE + r'\s*[（(]?\s*占比\s*([\d.]+)\s*%?[）)]?',
                text)
        return [(nm, amt, unit, pct) for nm, amt, unit, pct in segs]

    def _aggregate(segs):
        ovs_pct = dom_pct = 0.0
        ovs_rev = dom_rev = 0.0
        cls_n = 0
        cur = None  # 记录币种（同股同币种，取末次匹配）
        for nm, amt, unit, pct in segs:
            c = _classify_region(nm)
            if c is None:
                continue
            cls_n += 1
            cur = unit
            p = float(pct)
            rev = _norm_rev(amt, unit)
            if c == "overseas":
                ovs_pct += p
                ovs_rev += rev
            else:
                dom_pct += p
                dom_rev += rev
        return ovs_pct, dom_pct, ovs_rev, dom_rev, cls_n, cur

    # 合并所有召回 content（年报+中报可能在不同 recall 片段），拼为单文本统一解析
    content = "\n".join(contents)

    # 1) markdown 表：定位「地域维度」列（无独立列则取末内容列，兼容 A 股旧式），逐行仅抽取地域列
    lines = [ln for ln in content.splitlines() if ln.strip().startswith("|")]
    hdr_idx = None
    for i, ln in enumerate(lines):
        if "报告期" in ln or "地域" in ln:
            hdr_idx = i
            break
    geo_col = None
    if hdr_idx is not None:
        hdr_cells = [c.strip() for c in lines[hdr_idx].strip("|").split("|")]
        for i, c in enumerate(hdr_cells):
            if "地域" in c:
                geo_col = i
                break
    start = (hdr_idx + 1) if hdr_idx is not None else 0
    for ln in lines[start:]:
        cells = [c.strip() for c in ln.strip("|").split("|")]
        while cells and cells[-1] == "":
            cells.pop()
        if len(cells) < 2:
            continue
        m = _re.match(r'(\d{4})年(\d{2})月(\d{2})日', cells[0])
        if not m:
            continue
        year = m.group(1)
        # 报告期类型判定：年报(年末12-31或财报类型列含「<year>年报」) / 中报(06-30或含「中报」) 均取分地区
        is_annual = any(c == year + "年报" for c in cells[1:]) \
            or (m.group(2) == "12" and m.group(3) == "31")
        is_interim = (m.group(2) == "06" and m.group(3) == "30") \
            or any("中报" in c or "半年" in c for c in cells[1:])
        if not (is_annual or is_interim):
            continue
        # 半年频 key：年报=year（如 2024），中报=year*10+1（如 20241，同年内排年报前、跨年 20241<2025）
        yr_key = int(year) if is_annual else int(year) * 10 + 1
        period_label = ("%s年报" % year) if is_annual else ("%s中报" % year)
        ann = None
        for c in cells[1:]:
            am = _re.search(r'(\d{4})年(\d{2})月(\d{2})日', c)
            if am and am.group(0) != cells[0]:
                ann = "%s-%s-%s" % (am.group(1), am.group(2), am.group(3))
                break
        if geo_col is not None and geo_col < len(cells):
            geo_text = cells[geo_col]
        else:
            geo_text = cells[-1]  # A 股旧式：末列即地域维度
        if not geo_text or geo_text in ("--", "—", "-"):
            years[yr_key] = {"status": "not_found", "ann_date": ann,
                             "period_label": period_label,
                             "report_type": "annual" if (m.group(2) == "12") else "interim"}
            continue
        segs = _extract_geo_segments(geo_text)
        ovs_pct, dom_pct, ovs_rev, dom_rev, cls_n, cur = _aggregate(segs)
        if cls_n == 0:
            years[yr_key] = {"status": "not_found", "ann_date": ann,
                             "period_label": period_label,
                             "report_type": "annual" if (m.group(2) == "12") else "interim"}
            continue
        ovs_pct = round(ovs_pct, 2)
        dom_pct = round(dom_pct, 2)
        if dom_pct == 0 and ovs_pct > 0:
            dom_pct = round(100 - ovs_pct, 2)  # 仅披露海外占比时反推国内
        if ovs_pct == 0 and dom_pct > 0:
            ovs_pct = round(100 - dom_pct, 2)
        rmb = _is_rmb(cur) if cur else True
        if ovs_pct <= 0:
            # 仅当国内分区占比≥95%（确为全国内）才展示国内占比，避免业务维度误匹配（如「境内水电行业」）误导
            show_dom = dom_pct >= 95.0
            years[yr_key] = {"status": "no_overseas", "ann_date": ann,
                             "period_label": period_label,
                             "report_type": "annual" if (m.group(2) == "12") else "interim",
                             "note": "分地区数据无境外维度（业务全在国内）",
                             "domestic_pct": dom_pct if show_dom else None,
                             "domestic_rev": round(dom_rev * 1e8, 2) if (show_dom and dom_rev and rmb) else None}
        else:
            _method = "neodata_api_region_breakdown"
            if not rmb and cur:
                _method = "neodata_api_region_breakdown(营收币种:%s)" % cur.replace(" ", "")
            years[yr_key] = {
                "status": "ok", "overseas_pct": ovs_pct,
                "overseas_rev": round(ovs_rev * 1e8, 2) if (ovs_rev and rmb) else None,
                "domestic_rev": round(dom_rev * 1e8, 2) if (dom_rev and rmb) else None,
                "domestic_pct": dom_pct if dom_pct > 0 else round(100 - ovs_pct, 2),
                "total_rev": None, "ann_date": ann,
                "period_label": period_label,
                "report_type": "annual" if (m.group(2) == "12") else "interim",
                "source_url": "NeoData API（copilot.tencent.com/agenttool/v1/neodata）",
                "page": None, "method": _method,
            }

    # 2) 纯文本「主营地区构成」（如九号公司-WD）：中国大陆境内/境外收入
    if not years and ("主营地区构成" in content or "中国大陆境内收入" in content):
        dom = _re.findall(r'中国大陆?境内\s*收入\s*([\d.]+)\s*亿元[（(]?\s*占比\s*([\d.]+)', content)
        ovs = _re.findall(r'中国大陆?境外\s*收入\s*([\d.]+)\s*亿元[（(]?\s*占比\s*([\d.]+)', content)
        if dom or ovs:
            ym = _re.findall(r'(\d{4})\s*(中报|年报|半年度报告|年度报告)', content)
            year = None
            for y, t in ym:
                if t in ("年报", "年度报告"):
                    year = y
                    break
            if year is None and ym:
                year = ym[-1][0]  # 退而求其次用末次出现的年份
            if year:
                ovs_pct = round(float(ovs[0][1]), 2) if ovs else 0.0
                dom_pct = round(float(dom[0][1]), 2) if dom else 0.0
                years[year] = {
                    "status": "ok", "overseas_pct": ovs_pct,
                    "overseas_rev": round(float(ovs[0][0]) * 1e8, 2) if ovs else None,
                    "domestic_rev": round(float(dom[0][0]) * 1e8, 2) if dom else None,
                    "domestic_pct": dom_pct if dom_pct > 0 else round(100 - ovs_pct, 2),
                    "total_rev": None, "ann_date": None,
                    "source_url": "NeoData API（copilot.tencent.com/agenttool/v1/neodata）",
                    "page": None, "method": "neodata_api_region_breakdown",
                }

    if not years:
        return {"ok": False, "error": "解析失败：未提取到年报分地区数据",
                "note": "content: %s..." % content[:200]}
    if merge:
        _merge_region_split_real(symbol, years)
    return {"ok": True, "years": years,
            "note": "NeoData API 查询成功，已 merge 写入 region_split_real.js" if merge
            else "NeoData API 查询成功（merge=False，未落库）"}


def run_fetch_script(script_rel, args, timeout=180):
    """运行 fetch_*.py 子进程（复用 _akshare_python + 禁用代理），返回 (rc, out, err)。
    禁用代理：沙箱 127.0.0.1:7897 会阻断出站，须剔除 HTTP(S)_PROXY 后网络才可达。"""
    script = os.path.join(ROOT, script_rel)
    if not os.path.isfile(script):
        return (-1, "", "脚本缺失: %s" % script_rel)
    py = _akshare_python()
    cmd = [py, script] + list(args)
    env = dict(os.environ)
    for _k in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):
        env.pop(_k, None)
    try:
        proc = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True,
                              encoding="utf-8", errors="replace", timeout=timeout, env=env)
        return (proc.returncode, (proc.stdout or "").strip(), (proc.stderr or "").strip())
    except subprocess.TimeoutExpired:
        return (124, "", "抓取超时(>%ds)" % timeout)
    except Exception as e:
        return (-2, "", str(e))


def fetch_gap_module(market, code, symbol, module, ctx):
    """真·联网补齐单只股票的某个 gap 模块。返回 (data, ok, note)。

    data 为该模块真实抓取/校验所得（可能为 None）；ok=True 表示本次管线已真实覆盖（翻转 covered），
    否则保持 gap。港股专属模块对港股诚实返回 GAP，绝不 A 股冒充港股。绝不编造数据。
    ctx 为已抓取的 gap 模块结果字典，供派生/依赖模块读取父模块。
    """
    name = symbol  # 无名称时以 symbol 代 name（脚本仅用于日志）

    # ---- 港股专属模块：诚实 GAP，绝不 A 股冒充港股 ----
    if module in ("guba", "margin", "north") and market == "hk":
        return (None, False, "A股专属模块→港股诚实缺口（不冒充）")

    # ---- 派生模块（由父模块派生，不单独联网）----
    if module == "sentiment_trend":
        parent = ctx.get("news_count")
        ok = bool(parent)
        return (parent, ok, "由 news_count 派生" if ok else "依赖 news_count 未覆盖")
    if module == "activity":
        parent = ctx.get("turnover5y")
        ok = bool(parent)
        return (parent, ok, "由 TURNOVER_5Y 派生" if ok else "依赖 turnover5y 未覆盖")

    # ---- B 策略：进程内全局模块（真实 akshare 实时）----
    if module == "macro":
        try:
            data = fetch_macro_indicators()
            return (data, bool(data), "fetch_macro_indicators 实时")
        except Exception as e:
            return (None, False, "fetch_macro_indicators 失败: %s" % e)
    if module == "observe":
        try:
            data = fetch_observe_data()
            return (data, bool(data), "fetch_observe_data 实时")
        except Exception as e:
            return (None, False, "fetch_observe_data 失败: %s" % e)

    # ---- C 策略：批量数据文件存在性校验（诚实：仅当真实数据已落盘才算 covered）----
    if module == "research":
        v = _datafile_has("js/research_reports.js", "RESEARCH_REPORTS", symbol, ["bySymbol"])
        return (v, bool(v), "触发 /api/fetch/research 或 fetch_research_reports.py")
    if module == "turnover5y":
        v = _datafile_has("js/turnover_5y.js", "TURNOVER_5Y", symbol)
        return (v, bool(v), "触发 fetch_turnover_5y.py")
    if module == "guba":
        v = _datafile_has("js/guba_sentiment.js", "GUBA_SENTIMENT", symbol)
        return (v, bool(v), "触发 fetch_social_sentiment.py")
    if module == "events":
        v = _datafile_has("js/events_data.js", "EVENT_DATA", symbol, ["bySymbol"])
        return (v, bool(v), "触发 fetch_events.py")
    if module == "north":
        v = _datafile_has("js/northbound_data.js", "NORTHBOUND_DATA", symbol)
        return (v, bool(v), "触发北向抓取脚本")
    if module == "roe":
        v = _datafile_has("js/roe_history.js", "ROE_HISTORY", symbol, ["bySymbol"])
        return (v, bool(v), "触发 fetch_roe_history.py")
    if module == "segment":
        v = _datafile_has("business_segments.js", "BUSINESS_SEGMENTS", symbol)
        return (v, bool(v), "触发 fetch_business_segments.py")
    if module == "analyst":
        v = _datafile_has("js/analyst_forecast.js", "ANALYST_FORECASTS", symbol, ["bySymbol"])
        return (v, bool(v), "触发 fetch_analyst_forecast.py")

    # ---- A 策略：单只实时抓取（真·联网，akshare/网络）----
    if module == "news_count":
        rc, out, err = run_fetch_script("fetch_news_count.py", [symbol, name], timeout=120)
        if rc != 0:
            return (None, False, "fetch_news_count.py 失败: %s" % (err or ("rc=%d" % rc)))
        try:
            payload = json.loads(out)
            data = payload.get("data")
        except Exception:
            return (None, False, "fetch_news_count.py 输出解析失败")
        return (data, bool(data), "fetch_news_count.py 实时")
    if module == "margin":
        rc, out, err = run_fetch_script("fetch_margin.py", [symbol, name], timeout=180)
        if rc != 0:
            return (None, False, "fetch_margin.py 失败: %s" % (err or ("rc=%d" % rc)))
        try:
            payload = json.loads(out)
            data = payload.get("data")
        except Exception:
            return (None, False, "fetch_margin.py 输出解析失败")
        # data 为 None = 已抓取但无融资融券数据（诚实空，非缺失）
        return (data, bool(data),
                "fetch_margin.py 实时" if data is not None else "已抓取但无融资融券数据")
    if module == "holders":
        rc, out, err = run_fetch_script("fetch_key_persons.py", [symbol], timeout=120)
        if rc != 0:
            return (None, False, "fetch_key_persons.py 失败: %s" % (err or ("rc=%d" % rc)))
        try:
            payload = json.loads(out)
        except Exception:
            return (None, False, "fetch_key_persons.py 输出解析失败")
        persons = (payload or {}).get("persons") or []
        return (payload, bool(persons), "fetch_key_persons.py 实时")
    if module == "celebrity":
        holders = ctx.get("holders") or {}
        persons = holders.get("persons") or []
        if not persons:
            return (None, False, "无关键人物名单（经 holders 派生），无法检索言论")
        payload_in = json.dumps({"symbol": symbol, "company": code, "persons": persons[:8]},
                                ensure_ascii=False)
        rc, out, err = run_fetch_script("fetch_exec_remarks.py", ["--json", payload_in], timeout=200)
        if rc != 0:
            return (None, False, "fetch_exec_remarks.py 失败: %s" % (err or ("rc=%d" % rc)))
        try:
            payload = json.loads(out)
        except Exception:
            return (None, False, "fetch_exec_remarks.py 输出解析失败")
        remarks = (payload or {}).get("remarks") or {}
        ok = any(isinstance(v, list) and v for v in remarks.values())
        return (payload, ok, "fetch_exec_remarks.py 实时")

    return (None, False, "未知模块: %s" % module)


def fetch_dividends_hk(code):
    """Fetch HK stock dividends via akshare (Tencent endpoint deprecated).
    Returns list of {date, dps, year}; dps in HKD per share."""
    try:
        import akshare as ak
    except Exception as e:
        print(f"  akshare 不可用，跳过港股分红: {e}")
        return []
    try:
        df = ak.stock_hk_dividend_payout_em(symbol=code)
        dividends = []
        for _, row in df.iterrows():
            try:
                plan = str(row.get("分红方案", "") or "")
                # 优先取港币金额，其次人民币金额（保利物业等以人民币宣派、折港币发放）
                m = re.search(r"港币([\d.]+)元", plan)
                if not m:
                    m = re.search(r"人民币([\d.]+)元", plan)
                if not m:
                    continue
                dps = float(m.group(1))
                exdate = str(row.get("除净日", "") or "")
                dmatch = re.search(r"(\d{4}-\d{2}-\d{2})", exdate)
                date_str = dmatch.group(1) if dmatch else ""
                year = int(row.get("财政年度", 0) or 0)
                if dps > 0 and date_str:
                    dividends.append({"date": date_str, "dps": round(dps, 4), "year": year})
            except Exception:
                continue
        dividends.sort(key=lambda x: x["date"], reverse=True)
        return dividends
    except Exception as e:
        print(f"  HK dividend error: {e}")
        return []


_HK_IND_CACHE = {}


def fetch_hk_indicators(code):
    """HK 关键指标（股息TTM/股息率/ROE/净利率等），来自 akshare。失败返回 None。
    东方财富源偶发限流返回空，故加：模块级缓存（当次抓取分红/财报步骤复用同一结果）
    + 重试退避，避免重复请求触发限流。"""
    if code in _HK_IND_CACHE:
        return _HK_IND_CACHE[code]
    last_err = None
    for attempt in range(3):
        try:
            import akshare as ak
            df = ak.stock_hk_financial_indicator_em(symbol=code)
            if df is None or len(df) == 0:
                raise RuntimeError("empty indicator frame")
            r = df.iloc[0].to_dict()

            def g(name):
                v = r.get(name)
                if v is None:
                    return None
                try:
                    f = float(v)
                    if math.isnan(f):
                        return None
                    return f
                except Exception:
                    return None

            res = {
                "dps_ttm_hkd": g("每股股息TTM(港元)"),
                "dividend_yield": g("股息率TTM(%)"),
                "roe": g("股东权益回报率(%)"),
                "net_margin": g("销售净利率(%)"),
                "revenue_growth": g("营业总收入滚动环比增长(%)"),
                "profit_growth": g("净利润滚动环比增长(%)"),
                "eps": g("基本每股收益(元)"),
                "bvps": g("每股净资产(元)"),
                "pe": g("市盈率"),
                "pb": g("市净率"),
                "ocf_per_share": g("每股经营现金流(元)"),
                "revenue": g("营业总收入"),
                "profit": g("净利润"),
            }
            _HK_IND_CACHE[code] = res
            return res
        except Exception as e:
            last_err = e
            print(f"  HK indicators error (attempt {attempt+1}): {e}")
            time.sleep(1.5)
    return None


def fetch_holders(symbol, market):
    """股东结构 + 沪深港通持股：
    - A 股：股东户数(akshare stock_zh_a_gdhs) + 北向陆股通持股(akshare stock_hsgt_individual_em · zh_a)
    - 港股：港股通南向持股(akshare stock_hsgt_individual_em · zh_hk)
    - 股东户数接口只支持 A 股，港股该字段为 None。
    任一可用即尽力返回；全部失败返回 None（前端回落演示数据）。"""
    import re
    code = symbol or ""
    # 前端传入的 symbol 带市场后缀（688981.SH / 09988.HK），akshare 用裸代码，
    # 先剥离后缀再做纯数字校验，否则带 .SH/.SZ 的 A 股一律被判失败返回 None。
    code = re.sub(r"\.(SH|SZ|BJ|HK)$", "", code, flags=re.IGNORECASE)
    if not re.match(r"^\d{4,6}$", code):
        return None
    is_hk = (market == "hk") or (len(code) == 5)
    holders = None
    northbound = None
    src_parts = []
    # —— 股东户数（仅 A 股，交易所定期报告披露） —— #
    if not is_hk:
        try:
            import akshare as ak
            # akshare 新版接口为 stock_zh_a_gdhs_detail_em(symbol=code)，
            # 旧 stock_zh_a_gdhs(symbol=date) 已被弃；保留 fallback 兼容老版。
            df = None
            try:
                df = ak.stock_zh_a_gdhs_detail_em(symbol=code)
            except Exception:
                try:
                    df = ak.stock_zh_a_gdhs(symbol=code)
                except Exception:
                    df = None
            if df is not None and len(df) > 0:
                cols = [str(c) for c in df.columns]
                date_col = next((c for c in cols if "截止日" in c or "公告日" in c or "日期" in c), None)
                # 新接口列名 "股东户数-本次"；旧接口 "股东户数"
                cnt_col = next((c for c in cols if ("股东户数" in c and "本次" in c) or c == "股东户数"), None)
                if cnt_col and date_col:
                    recs = []
                    for _, row in df.iterrows():
                        try:
                            d = str(row[date_col])[:10]
                            c = float(row[cnt_col])
                        except Exception:
                            continue
                        recs.append({"date": d, "count": c})
                    if recs:
                        holders = recs[-20:]  # 近 20 期（约 5 年季频披露）
                        src_parts.append("东方财富·股东户数")
        except Exception as e:
            print(f"  holders(gdhs) error: {e}")
    # —— 沪深港通持股（A 股北向 / 港股通南向）—— 同一接口 stock_hsgt_individual_em
    # 6 位代码自动走 zh_a；5 位港股代码自动走 zh_hk（query MUTUAL_TYPE="002"）
    try:
        import akshare as ak
        df2 = ak.stock_hsgt_individual_em(symbol=code)
        if df2 is not None and len(df2) > 0:
            cols2 = [str(c) for c in df2.columns]
            # A 股 zh_a: "持股数量" / "持股数量占A股百分比"
            # 港股 zh_hk: "持股数量" / "持股数量占A股百分比"（aks 列名沿用，实际为占港股流通股）
            sh_col = next((c for c in cols2 if "持股数量" == c or c == "持股数量"), None) \
                or next((c for c in cols2 if "持股数" in c and "量" in c), None)
            pct_col = next((c for c in cols2 if "持股数量占A股百分比" in c or "持股比例" in c), None) \
                or next((c for c in cols2 if "流通股" in c and "比" in c), None)
            date_col = next((c for c in cols2 if "持股日期" in c or "日期" in c), None)
            if sh_col:
                last = df2.iloc[-1].to_dict()
                nb = {"asof": ""}
                if date_col:
                    try:
                        nb["asof"] = str(last[date_col])[:10]
                    except Exception:
                        pass
                try:
                    nb["shares"] = float(last[sh_col])
                except Exception:
                    nb["shares"] = None
                if pct_col:
                    try:
                        nb["pct"] = float(last[pct_col])
                    except Exception:
                        nb["pct"] = None
                northbound = nb
                src_parts.append("沪深港通·" + ("北向持仓" if not is_hk else "港股通南向"))
    except Exception as e:
        print(f"  holders(northbound) error: {e}")
    if holders is None and northbound is None:
        return None
    return {
        "holders": holders,
        "instRatio": None,  # akshare 无稳定单股机构持仓比例口径，前端回落演示
        "northbound": northbound,
        "market": "hk" if is_hk else "a",
        "source": " · ".join(src_parts) if src_parts else "akshare(部分可用)",
        "asof": datetime.now().strftime("%Y-%m-%d"),
    }


# ============== LLM Proxy ==============

import hashlib
import time

_LLM_CACHE = {}
_LLM_CACHE_TTL = 3600  # 1 hour

def _llm_cache_key(system, prompt, temperature, max_tokens):
    h = hashlib.sha256()
    h.update(f"{system}|{prompt}|{temperature}|{max_tokens}".encode("utf-8"))
    return h.hexdigest()

def _llm_cache_get(key):
    if key in _LLM_CACHE:
        ts, text = _LLM_CACHE[key]
        if time.time() - ts < _LLM_CACHE_TTL:
            return text
        del _LLM_CACHE[key]
    return None

def _llm_cache_set(key, text):
    _LLM_CACHE[key] = (time.time(), text)


# ---- 多通道配置：免费主用 + 收费兜底 ----------------------------------------
# 设计意图：日常跑免费额度模型（智谱 GLM-4-Flash / DeepSeek 免费档等），
# 一旦免费额度耗尽 / 被限流 / key 失效，自动切到收费通道，业务无感。
#
#   通道 1（主 · 建议填免费模型）  LLM_API_KEY / LLM_BASE_URL / LLM_MODEL
#   通道 2（备 · 建议填收费模型）  LLM_FALLBACK_API_KEY / LLM_FALLBACK_BASE_URL / LLM_FALLBACK_MODEL
#
# 两个通道都只需 OpenAI 兼容的 /chat/completions，无需改动任何调用方。
# 只配主通道 = 退化为原有单通道行为（完全向后兼容）。

_LLM_DEFAULT_BASE = "https://api.openai.com/v1"
_LLM_DEFAULT_MODEL = "gpt-4o-mini"

# 触发「换下一个通道」的 HTTP 状态：额度/限流/鉴权/网关类
_LLM_FAILOVER_STATUS = {401, 402, 403, 408, 429, 500, 502, 503, 504}

# 触发「换下一个通道」的响应文案特征（各家额度耗尽的措辞不统一，做关键词兜底）
_LLM_FAILOVER_KEYWORDS = (
    "insufficient", "quota", "exceeded", "rate limit", "ratelimit",
    "too many requests", "balance", "expired", "unauthorized", "forbidden",
    "额度", "余额", "欠费", "限流", "超出", "已用完", "配额",
)


def _llm_providers():
    """按优先级返回已配置的通道列表。未配 key 的通道自动跳过。"""
    out = []
    primary = os.environ.get("LLM_API_KEY", "").strip()
    if primary:
        out.append({
            "name": "primary",
            "api_key": primary,
            "base_url": os.environ.get("LLM_BASE_URL", _LLM_DEFAULT_BASE).strip().rstrip("/") or _LLM_DEFAULT_BASE,
            "model": os.environ.get("LLM_MODEL", _LLM_DEFAULT_MODEL).strip() or _LLM_DEFAULT_MODEL,
        })
    fb = os.environ.get("LLM_FALLBACK_API_KEY", "").strip()
    if fb:
        out.append({
            "name": "fallback",
            "api_key": fb,
            "base_url": os.environ.get("LLM_FALLBACK_BASE_URL", _LLM_DEFAULT_BASE).strip().rstrip("/") or _LLM_DEFAULT_BASE,
            "model": os.environ.get("LLM_FALLBACK_MODEL", _LLM_DEFAULT_MODEL).strip() or _LLM_DEFAULT_MODEL,
        })
    return out


def llm_configured():
    """是否至少配置了一个可用通道。"""
    return len(_llm_providers()) > 0


def _llm_should_failover(err_text, status=None):
    """判断该错误是否值得切换到下一个通道（而非直接放弃）。"""
    if status is not None and status in _LLM_FAILOVER_STATUS:
        return True
    low = (err_text or "").lower()
    return any(k in low for k in _LLM_FAILOVER_KEYWORDS)


def _llm_call_one(provider, messages, temperature, max_tokens, timeout):
    """向单个通道发起请求。成功返回文本；失败抛 (RuntimeError, status) 语义异常。"""
    url = f"{provider['base_url']}/chat/completions"
    payload = {
        "model": provider["model"],
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {provider['api_key']}",
        },
        method="POST",
    )
    try:
        # 绕过本机系统代理：HTTP_PROXY/HTTPS_PROXY 指向的本地代理会让所有出站请求失败。
        _no_proxy = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        resp = _no_proxy.open(req, timeout=timeout)
        raw = resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as e:
        body = ""
        try:
            body = e.read().decode("utf-8", errors="replace")[:400]
        except Exception:
            pass
        raise _LLMProviderError(f"HTTP {e.code}: {body or e.reason}", status=e.code)
    except Exception as e:
        # 网络错误 / 超时 → 一律视为可切换
        raise _LLMProviderError(f"{type(e).__name__}: {e}", status=503)

    data = json.loads(raw)
    # 部分兼容实现会以 HTTP 200 + body.error 的形式返回额度问题
    if isinstance(data, dict) and data.get("error"):
        raise _LLMProviderError(f"provider error: {json.dumps(data['error'], ensure_ascii=False)[:300]}")
    try:
        return data["choices"][0]["message"]["content"]
    except Exception:
        raise _LLMProviderError(f"unexpected response shape: {raw[:300]}")


class _LLMProviderError(RuntimeError):
    def __init__(self, msg, status=None):
        super().__init__(msg)
        self.status = status


def call_llm_ex(messages, temperature=0.6, max_tokens=1200, timeout=60):
    """多通道调用。返回 (text, meta)。

    meta = {provider, model, fellBack, attempts:[{provider, error}]}
    主通道失败且属于「额度/限流/鉴权/网关」类时自动尝试备用通道。
    """
    providers = _llm_providers()
    if not providers:
        raise RuntimeError("LLM_API_KEY not configured")

    attempts = []
    last_err = None
    for i, p in enumerate(providers):
        try:
            text = _llm_call_one(p, messages, temperature, max_tokens, timeout)
            return text, {
                "provider": p["name"],
                "model": p["model"],
                "fellBack": i > 0,
                "attempts": attempts,
            }
        except _LLMProviderError as e:
            last_err = e
            attempts.append({"provider": p["name"], "error": str(e)[:300]})
            is_last = (i == len(providers) - 1)
            if is_last:
                break
            if not _llm_should_failover(str(e), getattr(e, "status", None)):
                break  # 非额度/限流类错误（如 prompt 违规），换通道也没用
            print(f"[LLM] provider '{p['name']}' failed ({str(e)[:120]}) → 切换下一通道")

    detail = "；".join(f"{a['provider']}: {a['error'][:120]}" for a in attempts)
    raise RuntimeError(detail or (str(last_err) if last_err else "LLM 调用失败"))


def call_llm(messages, temperature=0.6, max_tokens=1200, timeout=60):
    """向后兼容包装：只返回文本。新代码建议用 call_llm_ex 以拿到通道信息。"""
    text, _meta = call_llm_ex(messages, temperature=temperature, max_tokens=max_tokens, timeout=timeout)
    return text


# ============== 关键人物言论：新闻正文原话抽取（诚实标注·非生成） ==============
# 铁律：LLM 只从新闻正文里「抽取」当事人本人已说出的原话，绝不生成、不改写、不归纳成
# 「当事人说过的话」。抽取结果在前端一律标注「原文引述·经 AI 抽取（源自新闻正文，非生成）」，
# 并始终保留原始新闻链接 +「原文待核」。任何环节失败（无 key / 无正文 / 超时 / 解析失败）
# 只做降级——保持该条 remark 原样——不编造、不崩溃。

def _fetch_article_body(url):
    """抓取新闻详情页正文（绕过本机系统代理）。失败一律返回空串，由调用方降级。"""
    if not url or not str(url).startswith('http'):
        return ''
    try:
        req = urllib.request.Request(str(url), headers={
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            'Referer': 'https://finance.eastmoney.com/',
        }, method='GET')
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(req, timeout=20) as r:
            html = r.read().decode('utf-8', errors='replace')
        text = ''
        m = re.search(r'<meta[^>]+name=["\']description["\'][^>]+content=["\']([^"\']+)', html, re.I)
        if m:
            text += m.group(1) + '\n'
        ps = re.findall(r'<p[^>]*>(.*?)</p>', html, re.S | re.I)
        body = ' '.join(re.sub(r'<[^>]+>', '', p) for p in ps)
        text += re.sub(r'\s+', ' ', body).strip()
        return text[:4000]
    except Exception:
        return ''


def _llm_text(ret):
    """兼容 call_llm_ex 的 (text, meta) 与 call_llm 的纯文本返回。"""
    if isinstance(ret, tuple):
        return ret[0] if ret else ''
    return ret


def enrich_remarks_with_quotes(remarks, fetch_body=None, call_llm=None, max_calls=15):
    """给 speech 类 remark 用 LLM 从新闻正文抽取当事人本人原话。

    Args:
        remarks: {person: [remark, ...]}，remark 为 fetch_exec_remarks.py 产出的 dict。
        fetch_body: 正文抓取函数，默认 _fetch_article_body（单测可注入）。
        call_llm: LLM 调用函数，默认 call_llm_ex；未配 key 时为 None（单测可注入）。
        max_calls: 单次请求最多发起的 LLM 调用次数，控成本。

    Returns:
        bool: 是否至少成功抽取到一条原话。无 key / 无正文 / 异常 → 诚实降级（不动该条）。
    """
    if not isinstance(remarks, dict):
        return False
    if fetch_body is None:
        fetch_body = _fetch_article_body
    if call_llm is None:
        call_llm = call_llm_ex if llm_configured() else None
    if call_llm is None:
        return False

    attempts = 0   # LLM 调用次数（含无果调用），用于封顶控成本
    hits = 0       # 成功抽到原话的条数，决定返回值
    for person, items in remarks.items():
        if attempts >= max_calls:
            break
        if not isinstance(items, list):
            continue
        for r in items:
            if attempts >= max_calls:
                break
            if not isinstance(r, dict):
                continue
            # 只处理「本人言辞」信号条目：公开活动 / 他人提及本就不该有本人原话
            if r.get('speech_signal') != 'speech' or not r.get('url'):
                continue
            body = fetch_body(r['url'])
            if not body:
                continue
            try:
                prompt = (
                    f"从以下新闻正文中，抽取【{person}】本人说出的原话（直接引语，保留原文引号与措辞，不要改写、不要归纳）。"
                    f"只返回该人本人原话；若正文只是他人谈论{person}或描述官方活动、无{person}本人原话，返回空数组。\n\n"
                    f"新闻正文：\n{body}\n\n"
                    f"请仅返回一个合法 JSON 对象，形如 {{\"quotes\":[\"原话1\",\"原话2\"]}}，"
                    f"不要 markdown 代码块、不要额外解释。"
                )
                attempts += 1
                text = _llm_text(call_llm(
                    [{"role": "user", "content": prompt}],
                    temperature=0.2, max_tokens=600, timeout=40))
                m = re.search(r'\{.*\}', text or '', re.S)
                data = json.loads(m.group(0)) if m else {}
                quotes = data.get('quotes') or [] if isinstance(data, dict) else []
                if isinstance(quotes, list) and quotes:
                    r['quotes'] = [str(q) for q in quotes][:5]
                    r['llm'] = True
                    hits += 1
            except Exception:
                # 单条失败不影响其余条目：保持该 remark 原样（无 quotes 字段）
                continue
    return hits > 0


# ============== 宏观经济指标 实时拉取（akshare / 东方财富 / 美联储等） ==============
# 仅覆盖有干净序列的指标；其余（北向资金/成交额/美元指数/美债/原油/黄金/财新PMI 等）
# 暂无稳定免费 API，前端自动回退 sample 数据。任意单指标失败不影响其它指标。

_MACRO_CACHE = None
_MACRO_CACHE_AT = 0
_MACRO_CACHE_TTL = 30 * 60  # 30 分钟

def _fnum(v):
    """把 akshare 的 numpy / None / nan 安全地转成 float，失败返回 None。"""
    try:
        if v is None:
            return None
        f = float(v)
        if math.isnan(f):
            return None
        return f
    except Exception:
        return None

def _last_nonspark(df, col, n=12, order='desc'):
    """取某列最新 n 个非 null 值。
    order='desc'：akshare 最新在前（clean[0]=最新）；order='asc'：最新在后（clean[-1]=最新）。
    返回 (current, prev, spark)；spark 统一翻转为「由旧到新」时序，与 sample 约定一致。"""
    if df is None or col not in df.columns:
        return None, None, []
    vals = df[col].tolist()
    clean = [v for v in vals if _fnum(v) is not None]
    if not clean:
        return None, None, []
    if order == 'asc':                       # 最旧在前，最新在末
        cur = _fnum(clean[-1])
        prev = _fnum(clean[-2]) if len(clean) >= 2 else None
        spark = [_fnum(x) for x in clean[-n:]]   # 已是由旧到新
    else:                                    # 最新在前
        cur = _fnum(clean[0])
        prev = _fnum(clean[1]) if len(clean) >= 2 else None
        spark = list(reversed(clean[:n]))       # 翻转为由旧到新
    return cur, prev, spark

def _fmt_yoy(cur, prev, kind):
    """构造同比展示串（带 +/- 前缀，前端据此配色）。kind: pct|point|wan"""
    if cur is None or prev is None:
        return None
    d = cur - prev
    if kind == 'point':
        return ('+' if d >= 0 else '') + ('%.1f' % d) + ' 点'
    if kind == 'wan':
        return ('+' if d >= 0 else '') + ('%.1f' % d) + ' 万'
    return ('+' if d >= 0 else '') + ('%.2f' % d) + 'pct'

# 指标 key -> (akshare 函数名, 取值列, yoy 单位, 展示单位后缀, 时序方向)
# order: 'desc'=最新在前(cpi/ppi/pmi/m2/gdp), 'asc'=最新在后(lpr/shibor/us_*)
_MACRO_MAP = {
    'gdp':    ('macro_china_gdp', '国内生产总值-同比增长', 'pct', '%', 'desc'),
    'cpi':    ('macro_china_cpi', '全国-同比增长', 'pct', '%', 'desc'),
    'ppi':    ('macro_china_ppi', '当月同比增长', 'pct', '%', 'desc'),
    'pmioff': ('macro_china_pmi', '制造业-指数', 'point', '', 'desc'),
    'm2':     ('macro_china_money_supply', '货币和准货币(M2)-同比增长', 'pct', '%', 'desc'),
    'lpr1y':  ('macro_china_lpr', 'LPR1Y', 'pct', '%', 'asc'),
    'shibor': ('macro_china_shibor_all', '3M-定价', 'pct', '%', 'asc'),
    'uscp':   ('macro_usa_cpi_yoy', '现值', 'pct', '%', 'asc'),
    'usnfp':  ('macro_usa_non_farm', '今值', 'wan', '万人', 'asc'),
    'uspmi':  ('macro_usa_ism_pmi', '今值', 'point', '', 'asc'),
}

def fetch_macro_indicators(force=False):
    """返回 {key: {current, prev, yoy, spark, source, live}}。失败/不可用返回 {}。"""
    global _MACRO_CACHE, _MACRO_CACHE_AT
    now = time.time()
    if not force and _MACRO_CACHE is not None and (now - _MACRO_CACHE_AT) < _MACRO_CACHE_TTL:
        return _MACRO_CACHE
    try:
        import akshare as ak
    except Exception as e:
        print(f"  akshare 不可用，跳过宏观实时拉取: {e}")
        return {}
    result = {}
    for key, (fn, col, kind, unit, order) in _MACRO_MAP.items():
        try:
            f = getattr(ak, fn, None)
            if f is None:
                continue
            df = f()
            cur, prev, spark = _last_nonspark(df, col, 12, order)
            if cur is None:
                continue
            yoy = _fmt_yoy(cur, prev, kind)
            # 展示串：保留合适小数
            if kind == 'point':
                cur_s = ('%.1f' % cur)
            elif kind == 'wan':
                cur_s = ('%.1f' % cur)
            else:
                cur_s = ('%.2f' % cur) + (unit or '')
            prev_s = ('%.1f' % prev) if kind != 'pct' else ('%.2f' % prev) + (unit or '')
            result[key] = {
                'current': cur_s,
                'prev': prev_s,
                'yoy': yoy,
                'spark': spark,
                'source': 'akshare 实时',
                'live': True,
            }
            print(f"  macro {key}: {cur_s} (yoy {yoy})")
        except Exception as e:
            print(f"  macro {key} 拉取失败: {type(e).__name__}: {str(e)[:80]}")
        time.sleep(0.35)  # 礼貌节流，避免东方财富限流
    _MACRO_CACHE = result
    _MACRO_CACHE_AT = now
    return result


# ============== 观察指标：创新红利比 + 巴菲特指数当前值 ==============
_OBSERVE_CACHE = None
_OBSERVE_CACHE_AT = 0
_OBSERVE_TTL = 6 * 3600  # 6h：A股总市值拉取较慢，缓存避免每次全市场扫描

def fetch_observe_data(force=False):
    """返回 {ok, innovation:{current,history}, buffett:{current}, fetchedAt}。失败返回 {ok:False}。"""
    global _OBSERVE_CACHE, _OBSERVE_CACHE_AT
    now = time.time()
    if not force and _OBSERVE_CACHE is not None and (now - _OBSERVE_CACHE_AT) < _OBSERVE_TTL:
        return _OBSERVE_CACHE
    try:
        import akshare as ak
    except Exception as e:
        print(f"  akshare 不可用，跳过观察指标实时拉取: {e}")
        return {"ok": False, "error": "akshare 不可用"}
    try:
        # 创业板指 + 中证红利
        cy = ak.stock_zh_index_daily_em(symbol="sz399006")
        hl = ak.stock_zh_index_daily_em(symbol="sh000922")
        n = min(len(cy), len(hl))
        N = 243
        m = min(N, n)
        cy_s = cy["close"].iloc[-m:].reset_index(drop=True)
        hl_s = hl["close"].iloc[-m:].reset_index(drop=True)
        dates = [str(d)[:10] for d in cy["date"].iloc[-m:]]
        ratio = [round(float(a) / float(b), 4) for a, b in zip(cy_s, hl_s)]
        cy_v = [round(float(x), 2) for x in cy_s]
        hl_v = [round(float(x), 2) for x in hl_s]
        cur_cy = float(cy["close"].iloc[-1])
        cur_hl = float(hl["close"].iloc[-1])
        cur_date = str(cy["date"].iloc[-1])[:10]
        cur_ratio = round(cur_cy / cur_hl, 4)

        # A股总市值（慢，结果内缓存）
        spot = ak.stock_zh_a_spot_em()
        col = None
        for c in ["总市值", "总市值(元)", "市值"]:
            if c in spot.columns:
                col = c
                break
        total_yi = round(float(spot[col].sum()) / 1e12, 1)
        gdp2025 = 140.0
        buffett_ratio = round(total_yi / gdp2025 * 100, 1)

        out = {
            "ok": True,
            "fetchedAt": int(now * 1000),
            "innovation": {
                "current": {"chuangye": round(cur_cy, 2), "hongli": round(cur_hl, 2),
                            "ratio": cur_ratio, "date": cur_date},
                "history": {
                    "window": "近1年（约243交易日)", "count": m,
                    "dates": dates, "ratio": ratio, "chuangye": cy_v, "hongli": hl_v,
                    "min": round(min(ratio), 4), "max": round(max(ratio), 4), "last": ratio[-1]
                }
            },
            "buffett": {"current": {"ratio": buffett_ratio, "mcap": total_yi,
                                   "gdp": gdp2025, "date": cur_date}},
            # 美股巴菲特指数：无实时源（akshare 无 Wilshire 总市值/美国GDP 官方序列），以公开年度快照兜底。
            "buffett_us": {
                "current": {"ratio": 198.0, "mcap": 60.4, "gdp": 30.5, "date": "2025"},
                "note": "美股口径静态快照（Wilshire 5000 / 美国GDP），无实时源；正式上线接 FRED（WILL5000INDCAPL ÷ GDP）"
            }
        }
        _OBSERVE_CACHE = out
        _OBSERVE_CACHE_AT = now
        print(f"  observe: 创新红利比={cur_ratio} 巴菲特={buffett_ratio}% 市值={total_yi}万亿")
        return out
    except Exception as e:
        import traceback
        traceback.print_exc()
        return {"ok": False, "error": str(e)}


# ============== HTTP Server ==============

class StockInsightNoteHandler(http.server.SimpleHTTPRequestHandler):
    """Handles static files + /api/fetch + /api/llm endpoints."""

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        # 会话网关：仅 DEPLOY_PUBLIC=1 时拦截未登录请求（/api/auth/login 白名单放行）
        if self._auth_gate(parsed.path):
            return
        if parsed.path == "/api/auth/login":
            self._do_auth_login(self._read_body_raw())
        elif parsed.path == "/api/auth/logout":
            self._do_auth_logout(self._read_body_raw())
        elif parsed.path == "/api/auth/change_password":
            self._do_auth_change_password(self._read_body_raw())
        elif parsed.path in ("/api/auth/admin_create", "/api/admin/create"):
            self._do_auth_admin_create(self._read_body_raw())
        elif parsed.path == "/api/admin/disable":
            self._do_admin_disable(self._read_body_raw())
        elif parsed.path == "/api/fetch":
            self._handle_fetch()
        elif parsed.path == "/api/llm":
            self._handle_llm()
        elif parsed.path == "/api/fetch_macro":
            self._read_body()  # 消费请求体，避免长连接串扰
            self._handle_static_source("macro")
        elif parsed.path == "/api/fetch_celebrity":
            self._read_body()
            self._handle_static_source("celebrity")
        elif parsed.path == "/api/fetch_policy":
            self._read_body()
            self._handle_static_source("policy")
        elif parsed.path == "/api/fetch_us_policy":
            self._read_body()
            self._handle_static_source("us_policy")
        elif parsed.path == "/api/fetch_growth":
            self._read_body()
            self._handle_static_source("growth")
        elif parsed.path == "/api/fetch_observe":
            self._read_body()
            self._handle_fetch_observe()
        elif parsed.path == "/api/save_user_data":
            self._handle_save_user_data()
        elif parsed.path == "/api/fetch_research":
            self._handle_fetch_research()
        elif parsed.path == "/api/fetch_news_count":
            self._handle_fetch_news_count()
        elif parsed.path == "/api/fetch_margin":
            self._handle_fetch_margin()
        elif parsed.path == "/api/extract_url":
            self._handle_extract_url()
        elif parsed.path == "/api/archive/store":
            self._handle_archive_store()
        elif parsed.path == "/api/fetch_key_persons":
            self._handle_fetch_key_persons()
        elif parsed.path == "/api/fetch_exec_remarks":
            self._handle_fetch_exec_remarks()
        elif parsed.path == "/api/fetch_analyst_forecast":
            self._handle_fetch_analyst_forecast()
        elif parsed.path == "/api/fetch_events":
            self._handle_fetch_jsfile_module("events")
        elif parsed.path == "/api/fetch_roe":
            self._handle_fetch_jsfile_module("roe")
        elif parsed.path == "/api/fetch_turnover":
            self._handle_fetch_jsfile_module("turnover")
        elif parsed.path == "/api/fetch_guba":
            self._handle_fetch_jsfile_module("guba")
        elif parsed.path == "/api/fetch_segments":
            self._handle_fetch_jsfile_module("segment")
        elif parsed.path == "/api/fetch_filings":
            self._handle_fetch_jsfile_module("filings")
        elif parsed.path == "/api/fetch_region_split":
            self._handle_fetch_region_split()
        elif parsed.path == "/api/fetch_csi_dividend":
            self._handle_fetch_csi_dividend()
        elif parsed.path == "/api/fetch_financials":
            self._handle_fetch_financials()
        elif parsed.path == "/api/fetch_buffett":
            self._handle_fetch_buffett()
        else:
            self.send_error(404, "Not Found")

    def do_GET(self):
        # 静态资源（prototype.html / js/*.js / css 等）一律禁用条件 GET，
        # 否则浏览器带未来 If-Modified-Since 时会拿到 304 并沿用旧缓存，
        # 导致「服务端已修、前端仍跑旧 JS」（region_split_real.js 等）。
        # 实现：对静态请求标记 _no_304，end_headers 时不再发送 Last-Modified，
        # 这样 SimpleHTTPRequestHandler 不会走 304 分支（其 304 依赖 If-Modified-Since + Last-Modified 同时存在）。
        # /api/* 业务响应不受影响（其各自已带 no-store）。
        _parsed0 = urllib.parse.urlparse(self.path)
        self._no_304 = False
        if not _parsed0.path.startswith("/api/"):
            _STATIC_EXT = (".js", ".css", ".html", ".htm", ".json",
                           ".png", ".jpg", ".jpeg", ".gif", ".svg", ".ico", ".woff", ".woff2")
            if _parsed0.path.endswith(_STATIC_EXT):
                self._no_304 = True
        # Health check
        if self.path == "/api/health":
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(json.dumps({"status": "ok", "message": "StockInsightNote data server running"}).encode())
            return
        # 会话网关：仅 DEPLOY_PUBLIC=1 时拦截未登录请求（/api/health 白名单放行）
        if self._auth_gate(_parsed0.path):
            return
        # 认证：当前登录用户信息（GET /api/auth/me）
        if _parsed0.path == "/api/auth/me":
            self._do_auth_me()
            return
        # 管理员：用户列表（GET /api/admin/users，仅 admin）
        if _parsed0.path == "/api/admin/users":
            self._do_admin_users()
            return
        # 拉取磁盘上的用户数据（前端用 GET）
        if self.path == "/api/load_user_data":
            self._handle_load_user_data()
            return
        parsed = urllib.parse.urlparse(self.path)
        # 归档仓（财报/研报完整存档）只读接口：全文与 PDF 按需加载，
        # 不进 localStorage，避免重蹈 5MB 配额溢出覆辙。
        if parsed.path.startswith("/api/archive/"):
            self._handle_archive(parsed)
            return
        if parsed.path == "/api/data_inventory":
            self._handle_data_inventory()
            return
        if parsed.path.startswith("/api/kline"):
            qs = urllib.parse.parse_qs(parsed.query)
            symbol = qs.get("symbol", [""])[0]
            symbols_raw = qs.get("symbols", [""])[0]
            # P1 批量模式：symbols=a,b,c → 一次 IN 查询多只，16 请求 → 1 请求
            if symbols_raw:
                symbols = [s.strip() for s in symbols_raw.split(",") if s.strip()]
                if symbols:
                    self._send_json(200, {"ok": True, "klines": _kline_batch_fetch(symbols)})
                    return
            # P0 内存缓存：命中且未过期直接返回，跳过「建连 + 查库 + 序列化」热路径
            _cached = _kline_cache_get(symbol)
            if _cached is not None:
                self._send_json(200, {"ok": True, "symbol": symbol,
                                      "price_history": _cached, "cached": True})
                return
            try:
                import db_mysql
                rows = db_mysql.query("market",
                    "SELECT trade_date, open, high, low, close, volume FROM daily_prices WHERE symbol=%s ORDER BY trade_date",
                    (symbol,))
                if rows and len(rows) > 10:
                    dates = [str(r["trade_date"]) for r in rows]
                    closes = [float(r["close"]) if r["close"] else 0 for r in rows]
                    highs = [float(r["high"]) if r["high"] else 0 for r in rows]
                    lows = [float(r["low"]) if r["low"] else 0 for r in rows]
                    vols = [float(r["volume"]) if r["volume"] else None for r in rows]
                    ph = {"dates": dates, "closes": closes, "highs": highs, "lows": lows,
                          "raw_closes": closes, "vols": vols}
                    _kline_cache_set(symbol, ph)
                    self._send_json(200, {"ok": True, "symbol": symbol,
                                          "price_history": ph, "cached": False})
                else:
                    self._send_json(200, {"ok": False, "symbol": symbol, "error": "insufficient data"})
            except Exception as e:
                self._send_json(200, {"ok": False, "error": str(e)})
            return
        if parsed.path == "/api/fetch_holders":
            qs = urllib.parse.parse_qs(parsed.query)
            symbol = qs.get("symbol", [""])[0]
            market = qs.get("market", [""])[0]
            try:
                data = fetch_holders(symbol, market)
                if data is None:
                    self._send_json(200, {"ok": False, "real": False})
                else:
                    self._send_json(200, {"ok": True, "real": True, **data})
            except Exception as e:
                import traceback
                traceback.print_exc()
                self._send_json(200, {"ok": False, "real": False, "error": str(e)})
            return
        if parsed.path == "/api/rigor/price-compare":
            qs = urllib.parse.parse_qs(parsed.query)
            symbol = (qs.get("symbol", [""])[0] or "").strip()
            self._handle_rigor_price_compare(symbol)
            return
        # 静态资源（非 /api/ 路径、且以 .js/.css/.html/.json/.png 等结尾）：
        # 清除浏览器的条件请求头，强制服务器永远回 200 而非 304，
        # 避免浏览器拿旧缓存导致「服务端已修、前端仍跑旧 JS」。
        if not parsed.path.startswith("/api/"):
            _path_lower = parsed.path.lower()
            _static_exts = (".js", ".css", ".html", ".htm", ".json", ".png",
                            ".jpg", ".jpeg", ".gif", ".svg", ".ico", ".map", ".woff", ".woff2")
            if _path_lower.endswith(_static_exts):
                self._no_304 = True
                # HTTPMessage 无 pop/discard，用 del 删除条件请求头，
                # 让 SimpleHTTPRequestHandler.send_head 走不到 304 分支。
                for _hk in ("If-Modified-Since", "If-None-Match"):
                    try:
                        del self.headers[_hk]
                    except Exception:
                        pass
        super().do_GET()

    def do_OPTIONS(self):
        self.send_response(200)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "POST, GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    # 静态资源（prototype.html / js/*.js / css）一律 no-store，
    # 避免浏览器缓存旧 JS 导致「服务端已修、前端仍跑旧逻辑」的反复投诉。
    # 仅影响浏览器缓存策略，不影响 /api/* 业务响应（其各自已带 no-store）。
    def end_headers(self):
        # 静态请求不发送 Last-Modified，彻底禁用 304 条件 GET（见 do_GET 的 _no_304）。
        # 注意：不能调用 send_header 后再改——这里在 super().end_headers() 前，
        # 直接从待发送缓冲区 _headers_buffer 里剔除任何 last-modified 行。
        if getattr(self, "_no_304", False):
            for _h in list(getattr(self, "_headers_buffer", [])):
                if _h.lower().startswith(b"last-modified:"):
                    self._headers_buffer.remove(_h)
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        super().end_headers()

    # ----------------------------------------------------------------- #
    # 归档仓只读接口（data/archive.db）
    #   GET /api/archive/stats                     库统计
    #   GET /api/archive/reports?symbol=&limit=    研报列表（元数据，不含全文）
    #   GET /api/archive/filings?symbol=&limit=    财报列表（元数据，不含全文）
    #   GET /api/archive/doc?id=                   单份文档全文（按需加载）
    #   GET /api/archive/pdf?id=                   PDF 原件（浏览器内打开）
    # ----------------------------------------------------------------- #
    def _handle_archive(self, parsed):
        try:
            import archive_db as adb
        except Exception as e:
            self._send_json(200, {"ok": False, "error": "archive_db 不可用: %s" % e})
            return

        db_file = getattr(adb, "DB_PATH", "")
        if not os.path.exists(db_file):
            self._send_json(200, {"ok": False, "error": "归档库尚未建立，请先运行 update_archive.py"})
            return

        qs = urllib.parse.parse_qs(parsed.query)
        symbol = (qs.get("symbol", [""])[0] or "").strip()
        try:
            limit = max(1, min(int(qs.get("limit", ["200"])[0]), 2000))
        except Exception:
            limit = 200
        route = parsed.path[len("/api/archive/"):].strip("/")

        conn = None
        try:
            conn = adb.connect()
            if route == "stats":
                self._send_json(200, {"ok": True, "stats": adb.stats(conn)})
                return

            if route in ("reports", "filings"):
                if route == "reports":
                    sql = ("SELECT r.doc_id, r.symbol, r.publish_date, r.org_short, r.org_name,"
                           "       r.author, r.rating_raw, r.rating_norm, r.target_price,"
                           "       r.report_type, d.title, d.pdf_path, d.pdf_bytes,"
                           "       d.text_chars, d.text_status, d.source_url "
                           "FROM research_reports r JOIN documents d ON d.doc_id=r.doc_id ")
                    order = " ORDER BY r.publish_date DESC LIMIT ?"
                    where = "WHERE r.symbol=? " if symbol else ""
                else:
                    sql = ("SELECT f.doc_id, f.symbol, f.ann_date, f.title, f.filing_type,"
                           "       f.period, f.market, d.pdf_path, d.pdf_bytes,"
                           "       d.text_chars, d.text_status, d.pdf_status, d.source_url "
                           "FROM filings f JOIN documents d ON d.doc_id=f.doc_id ")
                    order = " ORDER BY f.ann_date DESC LIMIT ?"
                    where = "WHERE f.symbol=? " if symbol else ""
                args = ([symbol, limit] if symbol else [limit])
                rows = [dict(r) for r in conn.execute(sql + where + order, args)]
                self._send_json(200, {"ok": True, "count": len(rows), "items": rows})
                return

            if route == "doc":
                doc_id = (qs.get("id", [""])[0] or "").strip()
                if not doc_id:
                    self._send_json(400, {"ok": False, "error": "缺少 id 参数"})
                    return
                row = conn.execute(
                    "SELECT doc_id, doc_kind, symbol, title, publish_date, source,"
                    "       source_url, pdf_path, pdf_bytes, text_content, text_chars,"
                    "       text_status, note FROM documents WHERE doc_id=?",
                    (doc_id,)).fetchone()
                if not row:
                    self._send_json(404, {"ok": False, "error": "文档不存在"})
                    return
                self._send_json(200, {"ok": True, "doc": dict(row)})
                return

            if route == "pdf":
                doc_id = (qs.get("id", [""])[0] or "").strip()
                row = conn.execute(
                    "SELECT pdf_path FROM documents WHERE doc_id=?", (doc_id,)).fetchone()
                rel = (row["pdf_path"] if row else None)
                if not rel:
                    self._send_json(404, {"ok": False, "error": "该文档尚未下载 PDF"})
                    return
                base = os.path.dirname(os.path.abspath(__file__))
                path = os.path.normpath(os.path.join(base, rel))
                # 防目录穿越：必须落在仓库内的 data/pdf 目录下
                pdf_root = os.path.normpath(os.path.join(base, "data", "pdf"))
                if not path.startswith(pdf_root) or not os.path.exists(path):
                    self._send_json(404, {"ok": False, "error": "PDF 文件不存在"})
                    return
                data = open(path, "rb").read()
                self.send_response(200)
                self.send_header("Content-Type", "application/pdf")
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Content-Disposition",
                                 'inline; filename="%s"' % os.path.basename(path))
                self.send_header("Access-Control-Allow-Origin", "*")
                self.end_headers()
                self.wfile.write(data)
                return

            self._send_json(404, {"ok": False, "error": "未知归档接口: %s" % route})
        except Exception as e:
            import traceback
            traceback.print_exc()
            self._send_json(200, {"ok": False, "error": str(e)})
        finally:
            if conn is not None:
                try:
                    conn.close()
                except Exception:
                    pass

    # ----------------------------------------------------------------- #
    # 走势历史数据「实时双源比对」：腾讯财经 qt.gtimg.cn vs 新浪 hq.sinajs.cn
    # 同股票实时收盘价交叉校验（偏差>1% 卡内标「校验偏差」）。
    # 并行抓取两源，任一失败诚实降级，绝不编造。
    # ----------------------------------------------------------------- #
    def _rc_tencent_code(self, symbol):
        if symbol.endswith(".HK"):
            return "hk" + symbol[:-3]
        code, mkt = symbol.split(".")
        return ("sh" if mkt == "SH" else "sz") + code

    def _rc_sina_code(self, symbol):
        if symbol.endswith(".HK"):
            return "rt_hk" + symbol[:-3]
        code, mkt = symbol.split(".")
        return ("sh" if mkt == "SH" else "sz") + code

    def _rc_fetch_tencent(self, code):
        url = "https://qt.gtimg.cn/q=" + code
        try:
            req = urllib.request.Request(
                url, headers={"User-Agent": "Mozilla/5.0", "Referer": "https://gu.qq.com/"})
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            resp = opener.open(req, timeout=12)
            raw = resp.read().decode("gbk", "ignore")
            m = re.search(r'"([^"]*)"', raw)
            if not m or not m.group(1).strip():
                return {"ok": False, "error": "空响应"}
            f = m.group(1).split("~")
            if len(f) < 5 or not f[3]:
                return {"ok": False, "error": "字段不足"}
            price = float(f[3])
            prev = float(f[4]) if f[4] else None
            if price <= 0:
                return {"ok": False, "error": "价格无效"}
            return {"price": price, "prev": prev, "name": f[1] if len(f) > 1 else "", "ok": True}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    def _rc_fetch_sina(self, code):
        url = "https://hq.sinajs.cn/list=" + code
        try:
            req = urllib.request.Request(
                url, headers={"User-Agent": "Mozilla/5.0", "Referer": "https://finance.sina.com.cn/"})
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            resp = opener.open(req, timeout=12)
            raw = resp.read().decode("gbk", "ignore")
            m = re.search(r'"([^"]*)"', raw)
            if not m or not m.group(1).strip():
                return {"ok": False, "error": "空响应"}
            p = m.group(1).split(",")
            if code.startswith("rt_hk"):
                price = float(p[5]); prev = float(p[6])
            else:
                price = float(p[3]); prev = float(p[2])
            if price <= 0:
                return {"ok": False, "error": "价格无效"}
            return {"price": price, "prev": prev, "name": p[0], "ok": True}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    def _handle_rigor_price_compare(self, symbol):
        from concurrent.futures import ThreadPoolExecutor
        if not symbol or "." not in symbol:
            self._send_json(400, {"ok": False, "error": "缺少合法 symbol 参数"})
            return
        tcode = self._rc_tencent_code(symbol)
        scode = self._rc_sina_code(symbol)
        tencent = {"ok": False}; sina = {"ok": False}
        with ThreadPoolExecutor(max_workers=2) as ex:
            ft = ex.submit(self._rc_fetch_tencent, tcode)
            fs = ex.submit(self._rc_fetch_sina, scode)
            tencent = ft.result() or {"ok": False}
            sina = fs.result() or {"ok": False}
        fetched_at = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        dev = None
        if tencent.get("ok") and sina.get("ok"):
            tp = tencent["price"]; sp = sina["price"]
            ref = (abs(tp) + abs(sp)) / 2.0
            dev = (abs(tp - sp) / ref * 100.0) if ref > 0 else 0.0
            if dev <= 1.0:
                status = "pass"
                text = "✅ 一致性通过：腾讯 %.3f 元 ≈ 新浪 %.3f 元，偏差 %.2f%%（阈值 1%%）" % (tp, sp, dev)
            else:
                status = "fail"
                text = "⚠️ 校验偏差：腾讯 %.3f 元 vs 新浪 %.3f 元，偏差 %.2f%%（阈值 1%%）" % (tp, sp, dev)
        elif tencent.get("ok") or sina.get("ok"):
            got = "腾讯" if tencent.get("ok") else "新浪"
            miss = "新浪" if tencent.get("ok") else "腾讯"
            status = "na"
            text = "⚠️ 仅单源可达：%s 抓取成功、%s 失败（诚实标 —），无法双源比对" % (got, miss)
        else:
            status = "na"
            text = "双源均不可达（网络/代理/源异常），无法实时比对"
        self._send_json(200, {
            "ok": True, "symbol": symbol,
            "tencent": {"price": tencent.get("price"), "prev": tencent.get("prev"),
                        "name": tencent.get("name"), "ok": bool(tencent.get("ok")), "error": tencent.get("error")},
            "sina": {"price": sina.get("price"), "prev": sina.get("prev"),
                     "name": sina.get("name"), "ok": bool(sina.get("ok")), "error": sina.get("error")},
            "devPct": (round(dev, 2) if dev is not None else None),
            "status": status, "text": text, "fetchedAt": fetched_at,
            "note": "实时双源：腾讯财经 qt.gtimg.cn vs 新浪财经 hq.sinajs.cn 同股票实时收盘价交叉校验",
        })

    def _handle_data_inventory(self):
        """数据清单/血缘：扫描 js 数据模块 + archive.db，返回结构化清单。
        前端独立总览页 data_inventory.html 消费。覆盖 5 类数据 + 关键交叉源。"""
        import re
        base = ROOT

        def _extract_js_value(txt):
            # 去除注释后，找第一个顶层 = 且其 RHS 为 { 或 [，括号匹配抽取 JSON 块
            txt = re.sub(r"/\*.*?\*/", "", txt, flags=re.S)
            txt = re.sub(r"//[^\n]*", "", txt)
            i = txt.find("=")
            while i != -1:
                j = i + 1
                while j < len(txt) and txt[j] in " \t\r\n":
                    j += 1
                if j < len(txt) and txt[j] in "{[":
                    depth, instr, start, k = 0, None, j, j
                    while k < len(txt):
                        c = txt[k]
                        if instr:
                            if c == "\\":
                                k += 2
                                continue
                            if c == instr:
                                instr = None
                        else:
                            if c in "\"'":
                                instr = c
                            elif c in "{[":
                                depth += 1
                            elif c in "}]":
                                depth -= 1
                                if depth == 0:
                                    return txt[start:k + 1]
                        k += 1
                    return None
                i = txt.find("=", i + 1)
            return None

        # ---- 1) 全局刷新时间 ----
        generated_at, meta_src = "", ""
        meta_path = os.path.join(base, "js", "data_meta.js")
        if os.path.exists(meta_path):
            mt = open(meta_path, encoding="utf-8").read()
            m = re.search(r'"generatedAt"\s*:\s*"([^"]+)"', mt)
            if m:
                generated_at = m.group(1)
            m = re.search(r'"source"\s*:\s*"([^"]+)"', mt)
            if m:
                meta_src = m.group(1)

        # ---- 2) 静态数据模块（5 类 + 关键交叉源）----
        MODULES = [
            ("年报", "年报五类提要", "js/report_narrative.js", False),
            ("季报", "单季财报(QUARTERLY_FINANCIALS)", "js/quarterly_financials.js", False),
            ("研报", "分析师一致预期", "js/analyst_forecast.js", False),
            ("新闻", "新闻情绪计数", "js/news_count.js", False),
            ("交叉源", "北向持仓(NORTHBOUND_DATA)", "js/northbound_data.js", False),
            ("交叉源", "六关/年度(LIVE_FINANCIALS)", "js/live_financials.js", False),
            ("交叉源", "海外营收占比(REGION_SPLIT_REAL)", "js/region_split_real.js", False),
            ("行情", "实时行情(腾讯财经/akshare/westock)", "", True),
        ]
        modules = []
        for category, label, rel, live in MODULES:
            entry = {"category": category, "label": label, "file": rel,
                     "source": "", "asof": "", "symbols": None, "periods": None,
                     "gaps": None, "live": live, "note": ""}
            if live:
                entry["source"] = "腾讯财经 newfqkline / akshare / 腾讯自选股 westock（实时拉取）"
                entry["asof"] = "实时"
                entry["note"] = "行情为实时类，无离线落盘；更新时间=实时"
                modules.append(entry)
                continue
            fpath = os.path.join(base, rel)
            if not os.path.exists(fpath):
                entry["note"] = "文件不存在"
                modules.append(entry)
                continue
            txt = open(fpath, encoding="utf-8").read()
            for line in txt.splitlines()[:12]:
                if "来源" in line or "source" in line.lower():
                    s = line.strip().lstrip("/").strip()
                    if s.lower().startswith('"source":'):
                        s = s[len('"source":'):].strip().strip('"')
                    entry["source"] = s
                    break
            block = _extract_js_value(txt)
            obj = None
            if block:
                try:
                    obj = json.loads(block)
                except Exception:
                    obj = None
            if obj is None:
                # 兜底：JSON 解析失败（含 JS 构造），按股票代码键估算覆盖
                top = re.findall(r'"\d{4,6}\.(?:SZ|SH|HK|BJ)"\s*:\s*\{', txt)
                if not top:
                    top = re.findall(r'^\s*"[^"]+"\s*:\s*\{', txt, re.M)
                if top:
                    entry["symbols"] = len(top)
                    entry["note"] = "覆盖按顶层键估算（含 JS 构造未全解析）"
                else:
                    entry["note"] = "未解析为 JSON（含函数/语法），仅统计文件存在"
            if not entry["asof"] and not live:
                entry["asof"] = generated_at or "—"
            if isinstance(obj, dict):
                sym_src = obj.get("bySymbol")
                if isinstance(sym_src, dict):
                    entry["symbols"] = len(sym_src)
                    lens = [len(v) for v in sym_src.values() if isinstance(v, list)]
                    if lens:
                        entry["periods"] = max(lens)
                    asofs = [v.get("asof") for v in sym_src.values()
                             if isinstance(v, dict) and v.get("asof")]
                    if asofs:
                        entry["asof"] = max(asofs)
                else:
                    entry["symbols"] = len(obj)
                for k in ("asof", "generatedAt", "updatedAt"):
                    if isinstance(obj.get(k), str) and not entry["asof"]:
                        entry["asof"] = obj[k]
                if isinstance(obj.get("source"), str) and not entry["source"]:
                    entry["source"] = obj["source"]
            elif isinstance(obj, list):
                entry["symbols"] = len(obj)
            elif obj is None and not entry["note"]:
                entry["note"] = "未解析为 JSON（含函数/语法），仅统计文件存在"
            modules.append(entry)

        # ---- 3) archive.db 覆盖（年报在 filings.filing_type，研报在 research_reports）----
        archive = {"ok": False, "note": ""}
        annual_c = annual_mx = interim_c = research_c = research_mx = filings_c = filings_mx = 0
        research_sym = research_hk = target_nonnull = 0
        try:
            import archive_db as adb
            db_file = getattr(adb, "DB_PATH", "")
            if os.path.exists(db_file):
                conn = adb.connect()
                try:
                    a = conn.execute(
                        "SELECT COUNT(*) c, MAX(ann_date) mx FROM filings WHERE filing_type='annual'").fetchone()
                    iq = conn.execute(
                        "SELECT COUNT(*) c FROM filings WHERE filing_type IN ('interim','q1','q3')").fetchone()
                    r = conn.execute(
                        "SELECT COUNT(*) c, MAX(publish_date) mx FROM research_reports").fetchone()
                    f = conn.execute(
                        "SELECT COUNT(*) c, MAX(ann_date) mx FROM filings").fetchone()
                    # Phase 3 盘点修正：研报实际覆盖的股票数 / 港股数 / 目标价有值数
                    rs_rows = conn.execute(
                        "SELECT DISTINCT symbol FROM research_reports ORDER BY symbol").fetchall()
                    research_symbols_list = [row["symbol"] for row in rs_rows]
                    rh = conn.execute(
                        "SELECT COUNT(DISTINCT symbol) c FROM research_reports WHERE symbol LIKE '%.HK'").fetchone()
                    tp = conn.execute(
                        "SELECT COUNT(*) c FROM research_reports WHERE target_price IS NOT NULL").fetchone()
                    ap_rows = conn.execute(
                        "SELECT symbol, substr(period,1,4) yr, title FROM filings WHERE filing_type='annual'").fetchall()
                    annual_periods = {}
                    for row in ap_rows:
                        yr = row["yr"]
                        if not yr and row["title"]:
                            m = re.search(r"(\d{4})", row["title"] or "")
                            yr = m.group(1) if m else None
                        if yr:
                            annual_periods.setdefault(row["symbol"], set()).add(yr)
                    annual_periods = {k: sorted(v, reverse=True) for k, v in annual_periods.items()}

                    # ---- 3b) 年报/季报「期次 → 原文入口」（前端 pill + 模态框消费）----
                    # 三个真实数据形态必须照实处理，绝不伪造：
                    #  1) 同一期次常有多份文件（正文/摘要/英文版/重复归档）→ 按期次归并，
                    #     主文件取「正文优先 + 有全文 + 有本地 PDF」，其余进 alts 供模态框切换；
                    #  2) 港股(hkexnews) period 为 NULL，年份只能从标题推断 →
                    #     标记 periodSrc='title'，前端虚线下划线 + 模态框注明，不伪装成标准期次；
                    #  3) text_status 多为 NULL（未抽全文）→ 原样回传，前端据实禁用「查看全文」。
                    FILING_COLS = ("SELECT f.doc_id,f.symbol,f.ann_date,f.title,f.filing_type,"
                                   "f.period,d.pdf_path,d.text_status,d.source_url "
                                   "FROM filings f JOIN documents d ON d.doc_id=f.doc_id ")

                    def _pick_score(row):
                        """同期多文件时的主文件优先级：正文 > 摘要/英文版；有全文/有PDF加权。"""
                        t = row["title"] or ""
                        tl = t.lower()
                        sc = 0
                        if row["text_status"] == "ok":
                            sc += 8
                        if row["pdf_path"]:
                            sc += 4
                        if "摘要" in t or "summary" in tl:
                            sc -= 6
                        if "英文" in t or "english" in tl:
                            sc -= 5
                        return sc

                    def _title_year(t):
                        m = re.search(r"(?:19|20)\d{2}", t or "")
                        return m.group(0) if m else None

                    def _doc_dict(row):
                        return {"doc_id": row["doc_id"],
                                "ann_date": row["ann_date"] or "",
                                "title": row["title"] or "",
                                "source_url": row["source_url"] or "",
                                "has_pdf": bool(row["pdf_path"]),
                                "text_status": row["text_status"] or "",
                                "filing_type": row["filing_type"] or "",
                                "period": row["period"] or ""}

                    def _group_filings(rows, key_fn):
                        """按 symbol → 期次归并，期次倒序（最新在前）。

                        归并键仅用 (label, sort_key)：万一同一年既有标准 period 行
                        又有标题推断行，也会合成同一个 pill，不会重复出现两个「25」。
                        """
                        buckets = {}
                        for row in rows:
                            info = key_fn(row)
                            if not info:
                                continue  # 期次无法据实判定 → 宁缺不猜
                            label, sort_key, period_src = info
                            buckets.setdefault(row["symbol"], {}).setdefault(
                                (label, sort_key), []).append((row, period_src))
                        out = {}
                        for sym, groups in buckets.items():
                            items = []
                            for (label, sort_key), pairs in groups.items():
                                pairs.sort(key=lambda pr: (-_pick_score(pr[0]),
                                                           pr[0]["title"] or ""))
                                seen, uniq = set(), []
                                for r, psrc in pairs:
                                    sig = ((r["title"] or "").strip(), r["source_url"] or "")
                                    if sig in seen:
                                        continue
                                    seen.add(sig)
                                    uniq.append((r, psrc))
                                entry = _doc_dict(uniq[0][0])
                                entry["label"] = label          # 短标签：25 / 25H1（用于 pill）
                                entry["yr"] = sort_key[:4]      # 完整年份：2025
                                entry["periodSrc"] = uniq[0][1]  # period | title
                                entry["sortKey"] = sort_key
                                entry["alts"] = [_doc_dict(r) for r, _ in uniq[1:]]
                                items.append(entry)
                            items.sort(key=lambda e: e["sortKey"], reverse=True)
                            out[sym] = items
                        return out

                    def _annual_key(row):
                        # label 用两位年（与热力图既有「21·22·23」显示口径一致），yr 存完整年份
                        p = (row["period"] or "").strip()
                        if len(p) >= 4 and p[:4].isdigit():
                            return p[2:4], (p if len(p) == 8 else p[:4] + "1231"), "period"
                        yr = _title_year(row["title"])  # 港股：period 为 NULL，退标题
                        if yr:
                            return yr[2:4], yr + "1231", "title"
                        return None

                    _QMONTH = {"03": "Q1", "06": "H1", "09": "Q3"}
                    _FT_MONTH = {"q1": ("Q1", "0331"), "interim": ("H1", "0630"),
                                 "q3": ("Q3", "0930")}

                    def _quarter_key(row):
                        p = (row["period"] or "").strip()
                        if len(p) == 8 and p.isdigit():
                            suf = _QMONTH.get(p[4:6])
                            if not suf:
                                return None  # 未知月份不猜期次
                            return p[2:4] + suf, p, "period"
                        yr = _title_year(row["title"])  # 港股：period 为 NULL，退标题+类型
                        ft = (row["filing_type"] or "").lower()
                        if yr and ft in _FT_MONTH:
                            suf, mmdd = _FT_MONTH[ft]
                            return yr[2:4] + suf, yr + mmdd, "title"
                        return None

                    annual_filings = _group_filings(
                        conn.execute(FILING_COLS + "WHERE f.filing_type='annual'").fetchall(),
                        _annual_key)
                    quarterly_filings = _group_filings(
                        conn.execute(FILING_COLS
                                     + "WHERE f.filing_type IN ('q1','q3','interim')").fetchall(),
                        _quarter_key)

                    annual_c, annual_mx = a["c"], a["mx"]
                    interim_c = iq["c"]
                    research_c, research_mx = r["c"], r["mx"]
                    filings_c, filings_mx = f["c"], f["mx"]
                    research_sym = len(research_symbols_list)
                    research_hk = rh["c"] if rh else 0
                    target_nonnull = tp["c"] if tp else 0
                    archive = {"ok": True, "annualDocs": dict(a), "interimQ": dict(iq),
                               "researchReports": dict(r), "filings": dict(f),
                               "researchSymbols": research_sym, "researchHk": research_hk,
                               "researchTargetNonNull": target_nonnull,
                               "researchSymbolsList": research_symbols_list,
                               "annualPeriodsBySymbol": annual_periods,
                               "annualFilingsBySymbol": annual_filings,
                               "quarterlyFilingsBySymbol": quarterly_filings}
                finally:
                    conn.close()
            else:
                archive["note"] = "归档库尚未建立"
        except Exception as e:
            archive = {"ok": False, "note": "archive_db 不可用: %s" % e}

        # ---- 4) 五类数据架构（Phase 2：类别 → 目标/管线/覆盖/缺口）----
        mod = {m["label"]: m for m in modules}
        qf = mod.get("单季财报(QUARTERLY_FINANCIALS)") or {}
        qf_sym, qf_periods = qf.get("symbols"), qf.get("periods")
        analyst_c = (mod.get("分析师一致预期") or {}).get("symbols") or 0
        research_sym_c = research_sym
        research_hk_c = research_hk
        target_pct = round(100.0 * target_nonnull / research_c) if research_c else 0
        UNIVERSE = 65
        categories = [
            {"name": "年报", "target": "近 5 个会计期年报全文 + 五类提要",
             "pipeline": "fetch_filings_archive.py（A股=巨潮 cninfo / 港股=港交所 hkexnews）→ archive.db；gen_report_narrative.py（五类提要）",
             "source": "巨潮 cninfo / 港交所 hkexnews",
             "current": "archive 年报 PDF %s 份；五类提要覆盖 %s 只" % (annual_c, (mod.get("年报五类提要") or {}).get("symbols")),
             "gap": "仅最近 1–2 期有全文，旧期多为元数据；5 年全覆盖未达 → 缺年诚实标 GAP"},
            {"name": "季报", "target": "近 4 个季度单季财报，持续累加不覆盖",
             "pipeline": "fetch_hk_quarterly.py（akshare 港股自然财年）+ fetch_westock.py（非自然财年港股单季）+ fetch_cash_flow.py（FCF）→ QUARTERLY_FINANCIALS",
             "source": "新浪单季 / akshare / 腾讯自选股 westock",
             "current": "QUARTERLY_FINANCIALS %s 只 × 最多 %s 期；archive 中报/季报 %s 份" % (qf_sym, qf_periods, interim_c),
             "gap": "近 4 季基本满足；历史期累加中，个别旧期可能缺失"},
            {"name": "研报", "target": "按 公司 × 时间 索引的研报全集 + 一致预期",
             "pipeline": "fetch_research_reports.py + fetch_research_archive.py + fetch_analyst_forecast.py（一致预期）",
             "source": "东方财富/同花顺研报 + 经济通（港股一致预期）",
             "current": "archive 研报 %s 条（覆盖 %s 只股票，其中港股 %s 篇）；分析师一致预期(analyst_forecast)覆盖 %s 股" % (research_c, research_sym_c, research_hk_c, analyst_c),
             "gap": "archive 研报仅覆盖 %s/%s 只股票（港股 0 篇），其余需补抓；target_price 仅 %s%% 有值 → 目标价空间多为 GAP" % (research_sym_c, UNIVERSE, target_pct)},
            {"name": "行情", "target": "实时价格 + 技术指标（MA/RSI/MACD 由分析层派生）",
             "pipeline": "腾讯财经 newfqkline（K线/换手率/成交额）+ akshare（行情）+ 腾讯自选股 westock（估值/北向/港股财务）",
             "source": "腾讯财经 newfqkline / akshare / 腾讯自选股 westock",
             "current": "实时拉取，无离线落盘",
             "gap": "行情为实时类，无离线快照；技术指标由分析层派生"},
            {"name": "新闻", "target": "新闻情绪按 极性(正/负/中) × 主题 × 来源 拆细",
             "pipeline": "fetch_news_count.py",
             "source": "东方财富/同花顺新闻",
             "current": "news_count 覆盖 %s 股（计数级）" % (mod.get("新闻情绪计数") or {}).get("symbols"),
             "gap": "当前为计数级，情绪拆细（正/负/中 + 主题）待增强"},
        ]

        self._send_json(200, {"ok": True, "generatedAt": generated_at,
                              "metaSource": meta_src, "modules": modules,
                              "categories": categories, "archive": archive})

    def _handle_fetch(self):
        try:
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length)
            params = json.loads(body.decode("utf-8", errors="replace"))
            code = params.get("code", "")
            market = params.get("market", "")
            name_hint = params.get("name", "")

            if not code or not market:
                self._send_json(400, {"error": "Missing code or market parameter"})
                return

            # Fetch full data (synchronous, ~3-5 seconds)
            print(f"\n[API] Fetch request: code={code}, market={market}")
            data = fetch_stock_full_data(code, market)
            data["name"] = name_hint  # Use the name from frontend

            # 持久化六关 / 年度财报 / 行业到离线文件，刷新后无需重抓即可渲染
            # （覆盖全部股票，彻底解决「刷新后六关/行业为空」）
            try:
                persist_live_financials(
                    data.get("symbol"),
                    data.get("sixgate"),
                    data.get("annual_financials"),
                    data.get("industry"),
                )
            except Exception as _pe:
                print(f"  [warn] persist_live_financials failed: {_pe}")

            # 单季财报（FCF/营收/净利润）：仅当本回合实际抓取了才写回，避免覆盖离线全量文件
            try:
                persist_quarterly(data.get("symbol"), data.get("quarterly"))
            except Exception as _pe:
                print(f"  [warn] persist_quarterly failed: {_pe}")

            self._send_json(200, data)

        except Exception as e:
            import traceback
            traceback.print_exc()
            self._send_json(500, {"error": str(e)})

    def _handle_fetch_research(self):
        """研报跟踪：触发 fetch_research_reports.py 抓取单只股票真实研报，回传前端。

        复用运行 data_server.py 的 python（须能访问 NeoData 技能 query.py）。
        若 NeoData 令牌过期（query.py 非零退出并打印 TOKEN_EXPIRED），明确回传 tokenExpired，
        绝不伪造数据。失败时前端已内置 file:// 降级与 toast 提示。
        """
        try:
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length)
            params = json.loads(body.decode("utf-8", errors="replace"))
            symbol = (params.get("symbol") or "").strip()
            name = (params.get("name") or "").strip()
            if not symbol:
                self._send_json(400, {"ok": False, "error": "Missing symbol parameter"})
                return

            script = os.path.join(ROOT, "fetch_research_reports.py")
            if not os.path.exists(script):
                self._send_json(200, {"ok": False, "error": "fetch_research_reports.py 不存在"})
                return

            # 复用本进程 python；若其环境无 NeoData 技能，抓取会失败并由前端优雅降级
            py = sys.executable or "python"
            cmd = [py, script, symbol, name] if name else [py, script, symbol, symbol]
            proc = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, timeout=300)
            out = (proc.stdout or "").strip()
            err = (proc.stderr or "").strip()

            # NeoData 令牌过期：query.py 以非零码退出并打印 TOKEN_EXPIRED
            if proc.returncode != 0 and ("TOKEN_EXPIRED" in err or "TOKEN_EXPIRED" in out):
                self._send_json(200, {"ok": False, "tokenExpired": True,
                                      "error": "NeoData 令牌已过期，请重新授权后重试。"})
                return

            # 先尝试从 stdout 提取数据：fetch_research_reports.py 已在落盘前打印 JSON，
            # 即便落盘因 Windows 文件锁偶发失败、或脚本非零退出，已抓到的数据仍可回传前端，
            # 全部股票统一走实时抓取路径，避免部分股票缺数据的差别。
            data = None
            try:
                payload = json.loads(out)
                data = payload.get("data")
            except Exception:
                data = None
            if data is not None:
                self._send_json(200, {"ok": True, "data": data})
                return

            # 无有效数据：再据退出码/错误给出失败原因
            if proc.returncode != 0:
                self._send_json(200, {"ok": False,
                                      "error": "抓取失败：%s" % (err or ("exit %d" % proc.returncode))})
                return
            self._send_json(200, {"ok": False,
                                  "error": "抓取未返回有效数据（可能该股票暂无真实研报）。"})
            return

            self._send_json(200, {"ok": True, "symbol": symbol, "data": data})

        except subprocess.TimeoutExpired:
            self._send_json(200, {"ok": False, "error": "抓取超时（>300s）。"})
        except Exception as e:
            import traceback
            traceback.print_exc()
            self._send_json(200, {"ok": False, "error": str(e)})

    def _handle_fetch_news_count(self):
        """新闻量：触发 fetch_news_count.py 抓取单只/全部股票新闻量，回传前端（对齐 _handle_fetch_research）。

        单只模式：fetch_news_count.py 向 stdout 输出 {"symbol":..., "data":...}。
        全量模式：脚本直接写回 js/news_count.js。
        """
        try:
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length)
            params = json.loads(body.decode("utf-8", errors="replace"))
            symbol = (params.get("symbol") or "").strip()
            name = (params.get("name") or "").strip()
            all_mode = bool(params.get("all"))
            if not symbol and not all_mode:
                self._send_json(400, {"ok": False, "error": "Missing symbol parameter"})
                return

            script = os.path.join(ROOT, "fetch_news_count.py")
            if not os.path.exists(script):
                self._send_json(200, {"ok": False, "error": "fetch_news_count.py 不存在"})
                return

            py = _akshare_python()
            if all_mode:
                cmd = [py, script, "--all"]
            else:
                cmd = [py, script, symbol, name] if name else [py, script, symbol, symbol]
            proc = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, timeout=300)
            out = (proc.stdout or "").strip()
            err = (proc.stderr or "").strip()

            if proc.returncode != 0:
                self._send_json(200, {"ok": False,
                                      "error": "抓取失败：%s" % (err or ("exit %d" % proc.returncode))})
                return

            if all_mode:
                self._send_json(200, {"ok": True, "mode": "all"})
                return

            data = None
            try:
                payload = json.loads(out)
                data = payload.get("data")
            except Exception:
                data = None
            if data is None:
                self._send_json(200, {"ok": False,
                                      "error": "抓取未返回有效数据（该股票可能无 EastMoney 新闻覆盖）。"})
                return

            self._send_json(200, {"ok": True, "symbol": symbol, "data": data})

        except subprocess.TimeoutExpired:
            self._send_json(200, {"ok": False, "error": "抓取超时（>300s）。"})
        except Exception as e:
            import traceback
            traceback.print_exc()
            self._send_json(200, {"ok": False, "error": str(e)})

    def _handle_fetch_margin(self):
        """融资融券：触发 fetch_margin.py 抓取单只/全部股票融资融券，回传前端（对齐 _handle_fetch_news_count）。

        单只模式：fetch_margin.py 向 stdout 输出 {"symbol":..., "data":...}（data 可能为 null=已抓取但无数据）。
        全量模式：脚本直接写回 js/margin_data.js。
        外部数据源（东方财富数据中心 / 新浪 rzrq）不可达时，脚本返回 null，绝不伪造数据。
        """
        try:
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length)
            params = json.loads(body.decode("utf-8", errors="replace"))
            symbol = (params.get("symbol") or "").strip()
            name = (params.get("name") or "").strip()
            all_mode = bool(params.get("all"))
            if not symbol and not all_mode:
                self._send_json(400, {"ok": False, "error": "Missing symbol parameter"})
                return

            script = os.path.join(ROOT, "fetch_margin.py")
            if not os.path.exists(script):
                self._send_json(200, {"ok": False, "error": "fetch_margin.py 不存在"})
                return

            py = _akshare_python()
            if all_mode:
                cmd = [py, script, "--all"]
            else:
                cmd = [py, script, symbol, name] if name else [py, script, symbol, symbol]
            # 融资融券为 36 个月末采样（每次 akshare 调用 ~1s + 导入/交易日历开销），
            # 实测常 >30s，放宽到 240s（仍小于研报/新闻量的 300s）以免被超时杀死。
            proc = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, timeout=240)
            out = (proc.stdout or "").strip()
            err = (proc.stderr or "").strip()

            if proc.returncode != 0:
                self._send_json(200, {"ok": False,
                                      "error": "抓取失败：%s" % (err or ("exit %d" % proc.returncode))})
                return

            if all_mode:
                self._send_json(200, {"ok": True, "mode": "all"})
                return

            data = None
            try:
                payload = json.loads(out)
                data = payload.get("data")
            except Exception:
                data = None
            if data is None:
                # 已抓取但无数据（外部源不可达 / 该股票无融资融券），如实回传空，绝不伪造
                self._send_json(200, {"ok": True, "symbol": symbol, "data": None,
                                      "empty": True,
                                      "error": "该股票暂无融资融券数据（外部数据源不可达或无覆盖）。"})
                return

            self._send_json(200, {"ok": True, "symbol": symbol, "data": data})

        except subprocess.TimeoutExpired:
            self._send_json(200, {"ok": False, "error": "抓取超时（>30s）。"})
        except Exception as e:
            import traceback
            traceback.print_exc()
            self._send_json(200, {"ok": False, "error": str(e)})

    def _handle_fetch_csi_dividend(self):
        """中证红利(000922)月线 + 股息率：触发 py-backend/fetch_csi_dividend.py 重新抓取。

        脚本无参数，直接重新生成 js/csi_dividend_data.js（覆盖 CSI_DIVIDEND_DATA）。
        外部数据源（akshare 中证红利指数行情/股息率）不可达时，脚本保留旧数据或返回错误，绝不伪造。
        """
        try:
            script = os.path.join(ROOT, "py-backend", "fetch_csi_dividend.py")
            if not os.path.exists(script):
                self._send_json(200, {"ok": False, "error": "fetch_csi_dividend.py 不存在"})
                return

            py = _akshare_python()
            # 该脚本为纯 akshare 行情抓取（无网络 PDF / 多源聚合），单次运行 <60s，放宽到 120s。
            proc = subprocess.run([py, script], cwd=ROOT, capture_output=True, text=True, timeout=120)
            out = (proc.stdout or "").strip()
            err = (proc.stderr or "").strip()

            if proc.returncode != 0:
                self._send_json(200, {"ok": False,
                                      "error": "抓取失败：%s" % (err or ("exit %d" % proc.returncode))})
                return

            # 脚本已直接重写 js/csi_dividend_data.js；回传成功并携带脚本 stdout 摘要。
            self._send_json(200, {"ok": True, "mode": "csi_dividend", "log": out[-500:] if out else ""})

        except subprocess.TimeoutExpired:
            self._send_json(200, {"ok": False, "error": "抓取超时（>120s）。"})
        except Exception as e:
            import traceback
            traceback.print_exc()
            self._send_json(200, {"ok": False, "error": str(e)})

    def _handle_fetch_financials(self):
        """财报类全量刷新：先 fetch_financials.py（新浪单季利润表，刷新营收/净利），
        再后台启动 fetch_cash_flow.py（akshare 现金流量表补全 FCF/capex/经营净额）。

        —— 关键修正（"FCF 老在掉数据"根因）——
        此前只跑第一步，而新浪现金流量表(xjllb)常返回 null，导致写盘的
        js/quarterly_financials.js 现金流字段全空，自由现金流卡空白。
        设计上的两步管线（fetch_financials → fetch_cash_flow）缺一不可，这里补齐第二步，
        且 fetch_cash_flow 走后台（akshare 逐只较慢，约数分钟）避免阻塞 HTTP 响应；
        营收/净利先即时刷新，FCF 后台补全完成后刷新页面即见。
        走 venv（含 pymysql / akshare）确保落库与补全真正生效。
        """
        try:
            import subprocess
            vpy = _venv_python()
            # Step 1：刷新营收/净利（新浪单季，较快，约 1-3 分钟）
            p1 = subprocess.run(
                [vpy, os.path.join(ROOT, "fetch_financials.py")],
                cwd=ROOT, capture_output=True, text=True, timeout=300,
                env={**os.environ, "PYTHONIOENCODING": "utf-8"}
            )
            if p1.returncode != 0:
                self._send_json(200, {"ok": False,
                                      "error": ("[fetch_financials] " + (p1.stderr or "脚本执行失败")).strip()[-500:]})
                return
            # Step 2：后台补全现金流（FCF 关键）。不等待，避免阻塞；盘中写盘后刷新页面可见。
            subprocess.Popen(
                [vpy, os.path.join(ROOT, "fetch_cash_flow.py")],
                cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                env={**os.environ, "PYTHONIOENCODING": "utf-8"}, close_fds=True
            )
            self._send_json(200, {"ok": True, "mode": "financials",
                                  "msg": "财报类数据已刷新营收/净利；自由现金流(FCF)正在后台补全，稍后刷新页面即可见。"})
        except subprocess.TimeoutExpired:
            self._send_json(200, {"ok": False, "error": "抓取超时（>300s）。"})
        except Exception as e:
            import traceback
            traceback.print_exc()
            self._send_json(200, {"ok": False, "error": str(e)})

    def _handle_fetch_buffett(self):
        """巴菲特指数年度序列重整理：包装根目录 fetch_buffett.py，
        重新生成 js/buffett_data.js（A股）+ js/buffett_us_data.js（美股）并落 MySQL buffett_indicator 表。
        注：年度序列基于公开数据整理（雪球 / Longtermtrends 等逐年披露），非实时 API 直拉；
        本端点做的是「重整理 + 落库」，让前端「🔄 刷新年度序列」按钮真正持久化，
        与观察指标页的「当前实时值」刷新（/api/fetch_observe）区分。
        走 venv（含 pymysql）确保落库成功。
        """
        try:
            import subprocess
            script = os.path.join(ROOT, "fetch_buffett.py")
            proc = subprocess.run(
                [_venv_python(), script],
                cwd=ROOT, capture_output=True, text=True, timeout=120,
                env={**os.environ, "PYTHONIOENCODING": "utf-8"}
            )
            if proc.returncode == 0:
                self._send_json(200, {"ok": True, "mode": "buffett",
                                      "msg": "巴菲特指数年度序列已重整理（A股+美股，落 MySQL buffett_indicator）"})
            else:
                self._send_json(200, {"ok": False, "error": (proc.stderr or "脚本执行失败").strip()[-500:]})
        except subprocess.TimeoutExpired:
            self._send_json(200, {"ok": False, "error": "抓取超时（>120s）。"})
        except Exception as e:
            import traceback
            traceback.print_exc()
            self._send_json(200, {"ok": False, "error": str(e)})

    def _handle_extract_url(self):
        """外链正文抓取：调用 url_extract.py 取回标题/正文/来源，供前端交给 LLM 提炼。

        走子进程（SYSTEM_PYTHON）而非进程内 import：data_server 可能由不带
        requests/bs4 的解释器启动，与既有 fetch_* 处理器口径一致。
        失败一律回 HTTP 200 + ok:false（附 needManual），让前端能弹手动粘贴框降级，
        而不是抛 500 让前端只能报错。
        """
        try:
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length)
            params = json.loads(body.decode("utf-8", errors="replace"))
            url = (params.get("url") or "").strip()
            manual_text = params.get("manualText") or ""
            if not url and not manual_text.strip():
                self._send_json(400, {"ok": False, "error": "缺少 url 参数"})
                return

            script = os.path.join(ROOT, "url_extract.py")
            if not os.path.exists(script):
                self._send_json(200, {"ok": False, "needManual": True,
                                      "error": "url_extract.py 不存在"})
                return

            payload = json.dumps({"url": url, "manualText": manual_text},
                                 ensure_ascii=False).encode("utf-8")
            # 不用 text=True：Windows 下会按 GBK 解码子进程输出，中文正文必然乱码
            proc = subprocess.run([_akshare_python(), script], cwd=ROOT,
                                  input=payload, capture_output=True, timeout=90)
            out = (proc.stdout or b"").decode("utf-8", errors="replace").strip()
            err = (proc.stderr or b"").decode("utf-8", errors="replace").strip()

            if proc.returncode != 0 or not out:
                self._send_json(200, {"ok": False, "needManual": True,
                                      "error": "抓取失败：%s" % (err[-300:] or ("exit %d" % proc.returncode))})
                return
            try:
                result = json.loads(out)
            except Exception:
                self._send_json(200, {"ok": False, "needManual": True,
                                      "error": "抓取结果解析失败"})
                return
            self._send_json(200, result)

        except subprocess.TimeoutExpired:
            self._send_json(200, {"ok": False, "needManual": True,
                                  "error": "抓取超时（>90s），请改用手动粘贴。"})
        except Exception as e:
            import traceback
            traceback.print_exc()
            self._send_json(200, {"ok": False, "needManual": True, "error": str(e)})

    def _handle_archive_store(self):
        """外部观点全文归档（T6 收尾）：把剪贴板之外的长正文落归档仓，前端只留 fullTextRef。

        - symbol 校验：匹配 6 位代码 + .SZ/.SH/.HK（覆盖 A股/港股，一视同仁，不区分来源数据）。
        - text 上限 200KB（超出截断 + note='truncated'）。
        - 参数化 SQL（upsert_external → upsert_document），无 shell、无文件落盘、防注入。
        - 失败走 HTTP 200 + ok:false，前端诚实降级（仅存片段）。
        """
        try:
            import archive_db as adb
            import re as _re
            content_length = int(self.headers.get("Content-Length", 0) or 0)
            raw = self.rfile.read(content_length) if content_length > 0 else b""
            params = json.loads(raw.decode("utf-8", errors="replace")) if raw else {}
            symbol = (params.get("symbol") or "").strip()
            title = (params.get("title") or "").strip() or None
            source = (params.get("source") or "").strip() or None
            source_url = (params.get("sourceUrl") or "").strip() or None
            text = params.get("text") or ""
            doc_id_in = (params.get("docId") or "").strip() or None

            if not symbol or not _re.match(r"^\d{4,6}\.(SZ|SH|HK)$", symbol):
                self._send_json(200, {"ok": False, "error": "symbol 非法（须为 6 位代码.SZ/SH/HK）"})
                return
            if not isinstance(text, str) or not text.strip():
                self._send_json(200, {"ok": False, "error": "text 为空"})
                return

            MAX = 200 * 1024
            note = None
            if len(text.encode("utf-8")) > MAX:
                text = text[:MAX]
                note = "truncated"

            conn = adb.connect()
            adb.init_db(conn)
            doc_id, is_new = adb.upsert_external(
                conn, doc_id=doc_id_in, symbol=symbol, title=title,
                source=source, source_url=source_url, text_content=text, note=note,
            )
            conn.close()
            self._send_json(200, {"ok": True, "docId": doc_id, "isNew": bool(is_new),
                                  "truncated": bool(note)})
        except Exception as e:
            import traceback
            traceback.print_exc()
            self._send_json(200, {"ok": False, "error": str(e)})

    # ---------- 情绪面·关键人物与言论（一视同仁：唯一区别在数据源，港股/A股各走各的免费公开接口） ----------

    def _handle_fetch_key_persons(self):
        """关键人物：触发 fetch_key_persons.py（对齐 _handle_fetch_news_count 的子进程范式）。

        单只模式：脚本 stdout 输出 {"ok":true,"symbol":...,"persons":[...]}。
        全量模式（all=true）：脚本遍历 universe.load_full_universe() 全量输出，供人工检视。
        抓不到就 ok:false，绝不编造人名。
        """
        try:
            content_length = int(self.headers.get("Content-Length", 0) or 0)
            raw = self.rfile.read(content_length) if content_length > 0 else b""
            params = json.loads(raw.decode("utf-8", errors="replace")) if raw else {}
            symbol = (params.get("symbol") or "").strip()
            all_mode = bool(params.get("all"))
            if not symbol and not all_mode:
                self._send_json(400, {"ok": False, "error": "Missing symbol parameter"})
                return

            script = os.path.join(ROOT, "fetch_key_persons.py")
            if not os.path.exists(script):
                self._send_json(200, {"ok": False, "error": "fetch_key_persons.py 不存在"})
                return

            py = _akshare_python()
            cmd = [py, script, "--all"] if all_mode else [py, script, symbol]
            proc = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True,
                                  encoding="utf-8", errors="replace", timeout=180)
            out = (proc.stdout or "").strip()
            err = (proc.stderr or "").strip()
            if proc.returncode != 0:
                self._send_json(200, {"ok": False,
                                      "error": "抓取失败：%s" % (err or ("exit %d" % proc.returncode))})
                return
            try:
                payload = json.loads(out)
            except Exception:
                self._send_json(200, {"ok": False, "error": "抓取未返回有效 JSON（源可能不可达）"})
                return
            self._send_json(200, payload)

        except subprocess.TimeoutExpired:
            self._send_json(200, {"ok": False, "error": "抓取超时（>180s）。"})
        except Exception as e:
            import traceback
            traceback.print_exc()
            self._send_json(200, {"ok": False, "error": str(e)})

    def _handle_fetch_analyst_forecast(self):
        """分析师一致预期净利润增速：触发 fetch_analyst_forecast.py（对齐 _handle_fetch_key_persons 范式）。

        全量宇宙一视同仁，唯一区别在数据源（A股=同花顺一致预期 / 港股=经济通盈利预测）。
        入参 {force: bool} 可选；脚本把结果写入 js/analyst_forecast.js，
        stdout 末行输出 {"ok":true,"count":N,"symbols":[...]}，此处解析并转发。
        抓不到就 ok:false，绝不编造增速。
        """
        try:
            content_length = int(self.headers.get("Content-Length", 0) or 0)
            raw = self.rfile.read(content_length) if content_length > 0 else b""
            params = json.loads(raw.decode("utf-8", errors="replace")) if raw else {}
            force = bool(params.get("force"))

            script = os.path.join(ROOT, "fetch_analyst_forecast.py")
            if not os.path.exists(script):
                self._send_json(200, {"ok": False, "error": "fetch_analyst_forecast.py 不存在"})
                return

            py = _akshare_python()
            cmd = [py, script, "--force"] if force else [py, script]
            proc = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True,
                                  encoding="utf-8", errors="replace", timeout=240)
            out = (proc.stdout or "").strip()
            err = (proc.stderr or "").strip()
            if proc.returncode != 0:
                self._send_json(200, {"ok": False,
                                      "error": "抓取失败：%s" % (err or ("exit %d" % proc.returncode))})
                return
            # 脚本前面的进度行以 [sym] 前缀打印，只有 stdout 末行是 JSON
            last = out.splitlines()[-1].strip() if out else ""
            try:
                payload = json.loads(last)
            except Exception:
                self._send_json(200, {"ok": False, "error": "抓取未返回有效 JSON（源可能不可达）"})
                return
            self._send_json(200, payload)

        except subprocess.TimeoutExpired:
            self._send_json(200, {"ok": False, "error": "抓取超时（>240s）。"})
        except Exception as e:
            import traceback
            traceback.print_exc()
            self._send_json(200, {"ok": False, "error": str(e)})

    def _handle_fetch_jsfile_module(self, module_key):
        """通用：运行单只 fetch 脚本写回 js 数据文件/archive.db，再从文件回读该 symbol 数据返回前端。

        规约对齐：点击「更新完整数据」后个股所有功能数据全量刷新。复用 run_fetch_script
        （禁用代理 + _akshare_python）+ _load_js_object 从 js 文件回读。港股专属模块诚实 GAP。
        """
        try:
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length)
            params = json.loads(body.decode("utf-8", errors="replace"))
            symbol = (params.get("symbol") or "").strip()
            name = (params.get("name") or "").strip()
            market = (params.get("market") or "").strip()
            if not symbol:
                self._send_json(400, {"ok": False, "error": "Missing symbol parameter"})
                return

            spec = _JSFILE_FETCH_SPECS.get(module_key)
            if not spec:
                self._send_json(400, {"ok": False, "error": "Unknown module: %s" % module_key})
                return

            # 港股专属模块诚实 GAP（绝不 A 股冒充港股）
            is_hk = (market == "hk" or symbol.endswith(".HK"))
            if is_hk and not spec.get("hk_ok", True):
                self._send_json(200, {"ok": False, "symbol": symbol,
                                      "gap": True,
                                      "note": "A股专属模块→港股诚实缺口（不冒充）"})
                return

            args = spec["args"](symbol, name, market)
            rc, out, err = run_fetch_script(spec["script"], args, timeout=spec.get("timeout", 180))
            print("  [fetch_jsfile] %s %s -> rc=%d out_len=%d" % (module_key, symbol, rc, len(out)))

            if rc != 0:
                self._send_json(200, {"ok": False, "symbol": symbol,
                                      "error": "%s 失败: %s" % (spec["script"], err or ("rc=%d" % rc))})
                return

            # filings 写 archive.db（不读 js 文件），前端通过 /api/archive/filings 读取
            if spec.get("jsfile") is None:
                self._send_json(200, {"ok": True, "symbol": symbol,
                                      "note": "已抓取写入 archive.db，前端调 /api/archive/filings 读取"})
                return

            # 从 js 文件回读该 symbol 数据（脚本已 merge 写回）
            js_path = os.path.join(ROOT, spec["jsfile"])
            _JS_OBJ_CACHE.pop(js_path, None)  # 失效缓存，强制重读
            data = _datafile_has(spec["jsfile"], spec["var"], symbol, spec.get("keypath"))
            if data is None:
                self._send_json(200, {"ok": False, "symbol": symbol,
                                      "note": "脚本已运行但该股票无数据（可能无此数据源覆盖）"})
                return
            self._send_json(200, {"ok": True, "symbol": symbol, "data": data})

        except subprocess.TimeoutExpired:
            self._send_json(200, {"ok": False, "error": "抓取超时"})
        except Exception as e:
            import traceback
            traceback.print_exc()
            self._send_json(200, {"ok": False, "error": str(e)})

    def _handle_fetch_exec_remarks(self):
        """关键人物言论：触发 fetch_exec_remarks.py，按人名检索东财新闻 + 公司简称共现过滤。

        入参 {symbol, company, persons:[...]}；脚本 stdout 输出
        {"ok":true,"symbol":...,"remarks":{person:[{title,url,date,source,snippet,llm:false}]}}。
        每条均为「新闻提及·原文待核」，带真实链接；无命中返回空数组，绝不编造言论。
        """
        try:
            content_length = int(self.headers.get("Content-Length", 0) or 0)
            raw = self.rfile.read(content_length) if content_length > 0 else b""
            params = json.loads(raw.decode("utf-8", errors="replace")) if raw else {}
            symbol = (params.get("symbol") or "").strip()
            company = (params.get("company") or "").strip()
            persons = params.get("persons") or []
            if not symbol:
                self._send_json(400, {"ok": False, "error": "Missing symbol parameter"})
                return
            if not isinstance(persons, list) or not persons:
                self._send_json(200, {"ok": False, "error": "无关键人物名单，无法检索言论"})
                return
            # 限流：单次最多 8 人，避免一次请求打爆外部源
            persons = [str(p).strip() for p in persons if str(p).strip()][:8]

            script = os.path.join(ROOT, "fetch_exec_remarks.py")
            if not os.path.exists(script):
                self._send_json(200, {"ok": False, "error": "fetch_exec_remarks.py 不存在"})
                return

            payload_in = json.dumps({"symbol": symbol, "company": company, "persons": persons},
                                    ensure_ascii=False)
            proc = subprocess.run([_akshare_python(), script, "--json", payload_in],
                                  cwd=ROOT, capture_output=True, text=True,
                                  encoding="utf-8", errors="replace", timeout=300)
            out = (proc.stdout or "").strip()
            err = (proc.stderr or "").strip()
            if proc.returncode != 0:
                self._send_json(200, {"ok": False,
                                      "error": "抓取失败：%s" % (err or ("exit %d" % proc.returncode))})
                return
            try:
                payload = json.loads(out)
            except Exception:
                self._send_json(200, {"ok": False, "error": "抓取未返回有效 JSON（源可能不可达）"})
                return
            # 仅对「本人言辞」信号条目，用 LLM 从新闻正文抽取本人原话（抽取而非生成）。
            # 未配 key / 抓不到正文 / 调用异常 → 诚实降级：条目照常返回，只是不带 quotes。
            try:
                remarks = payload.get('remarks') if isinstance(payload, dict) else None
                if isinstance(remarks, dict):
                    enrich_remarks_with_quotes(remarks)
            except Exception:
                pass
            self._send_json(200, payload)

        except subprocess.TimeoutExpired:
            self._send_json(200, {"ok": False, "error": "抓取超时（>300s）。"})
        except Exception as e:
            import traceback
            traceback.print_exc()
            self._send_json(200, {"ok": False, "error": str(e)})

    def _handle_llm(self):
        try:
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length)
            params = json.loads(body.decode("utf-8", errors="replace"))

            system = params.get("system", "").strip()
            prompt = params.get("prompt", "").strip()
            want_json = bool(params.get("json", False))
            temperature = float(params.get("temperature", 0.6))
            max_tokens = int(params.get("max_tokens", 1200))

            if not prompt:
                self._send_json(400, {"ok": False, "error": "Missing prompt parameter"})
                return

            # Detect configuration first so we can return a clean, non-500 signal
            if not llm_configured():
                self._send_json(200, {
                    "ok": False,
                    "notConfigured": True,
                    "error": "未配置任何 LLM 通道。请在 .env 中设置 LLM_API_KEY / LLM_BASE_URL / LLM_MODEL"
                             "（主通道，建议填免费额度模型）；可选再配 LLM_FALLBACK_API_KEY / "
                             "LLM_FALLBACK_BASE_URL / LLM_FALLBACK_MODEL 作为收费兜底通道。",
                })
                return

            messages = []
            if system:
                messages.append({"role": "system", "content": system})
            user_content = prompt
            if want_json:
                user_content += "\n\n请仅返回一个合法的 JSON 对象（不要使用 markdown 代码块，不要额外解释）。"
            messages.append({"role": "user", "content": user_content})

            cache_key = _llm_cache_key(system, prompt, temperature, max_tokens)
            cached = _llm_cache_get(cache_key)
            if cached is not None:
                self._send_json(200, {"ok": True, "text": cached, "cached": True})
                return

            chain = "→".join(p["name"] + ":" + p["model"] for p in _llm_providers())
            print(f"[LLM] Request received (json={want_json}, chain={chain})")
            text, meta = call_llm_ex(messages, temperature=temperature, max_tokens=max_tokens)
            _llm_cache_set(cache_key, text)
            if meta.get("fellBack"):
                print(f"[LLM] 主通道不可用，已由备用通道 '{meta.get('provider')}' 完成本次请求")
            self._send_json(200, {
                "ok": True, "text": text,
                "provider": meta.get("provider"),
                "model": meta.get("model"),
                "fellBack": bool(meta.get("fellBack")),
            })

        except Exception as e:
            import traceback
            traceback.print_exc()
            self._send_json(200, {"ok": False, "error": str(e)})

    def _handle_fetch_region_split(self):
        """通过 NeoData API 查询个股分地区收入（主营业务构成），解析后 merge 写回 region_split_real.js。
        规约：能用 API 获取的不要读财报 PDF。NeoData 返回「主营业务构成」markdown 表格含地域维度列。
        """
        try:
            content_length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_length).decode("utf-8") if content_length else ""
            payload = json.loads(body) if body else {}
            symbol = (payload.get("symbol") or "").strip()
            name = (payload.get("name") or "").strip()
            if not symbol:
                self._send_json(200, {"ok": False, "error": "缺少 symbol 参数"})
                return
            result = fetch_region_split_neodata(symbol, name)
            if result.get("ok"):
                # merge 仅落 MySQL（单一真相源）。落库后统一重生成 js/region_split_real.js，
                # 保证前端拿到与 gen_js_from_mysql 完全一致格式的数据，杜绝两套格式互相覆盖。
                try:
                    _rc, _out, _err = run_fetch_script("scripts/gen_js_from_mysql.py", ["region"])
                    if _rc != 0:
                        print("[fetch_region_split] gen_js region 重生成失败 rc=%s: %s" % (_rc, _err[:300]))
                except Exception as _ge:
                    print("[fetch_region_split] gen_js region 重生成异常: %s" % _ge)
                self._send_json(200, {"ok": True, "symbol": symbol, "data": result.get("years", {}),
                                      "regenerated": True,
                                      "note": result.get("note", "")})
            else:
                self._send_json(200, {"ok": False, "error": result.get("error", "查询失败"),
                                      "note": result.get("note", "")})
        except Exception as e:
            import traceback
            traceback.print_exc()
            self._send_json(200, {"ok": False, "error": str(e)})

    def _handle_static_source(self, kind):
        # 宏观经济：实时拉取 akshare 指标；无覆盖的指标前端自动回退 sample。
        if kind == "macro":
            try:
                indicators = fetch_macro_indicators()
                self._send_json(200, {
                    "static": False,
                    "kind": "macro",
                    "indicators": indicators,
                    "fetchedAt": int(time.time() * 1000),
                    "source": "akshare",
                    "coverage": f"{len(indicators)}/{len(_MACRO_MAP)}",
                })
            except Exception as e:
                import traceback
                traceback.print_exc()
                self._send_json(200, {"static": False, "kind": "macro",
                                      "indicators": {}, "error": str(e)})
            return
        # 静态整理模块（政策 / 美国政策 / 名人言论 / 行业增速）：
        # 克隆 buffett 范式，走后端重整理落库，让刷新按钮真正持久化，
        # 消除高频访问页「非实时」盲区。这些模块无公开实时源，刷新 = 重整理 + 落库（诚实标静态快照）。
        STATIC_KINDS = {"policy", "us_policy", "celebrity", "growth"}
        if kind in STATIC_KINDS:
            try:
                import subprocess
                script = os.path.join(ROOT, "static_refresh.py")
                proc = subprocess.run(
                    [_venv_python(), script, kind],
                    cwd=ROOT, capture_output=True, text=True, timeout=60,
                    env={**os.environ, "PYTHONIOENCODING": "utf-8"}
                )
                parsed = None
                for line in (proc.stdout or "").splitlines():
                    if line.startswith("STATIC_REFRESH_RESULT:"):
                        try:
                            parsed = json.loads(line[len("STATIC_REFRESH_RESULT:"):])
                        except Exception:
                            parsed = None
                result = None
                if isinstance(parsed, list):
                    result = next((r for r in parsed
                                   if isinstance(r, dict) and r.get("kind") == kind), None)
                if proc.returncode == 0 and result and result.get("ok"):
                    self._send_json(200, {
                        "ok": True, "static": True, "kind": kind,
                        "module": result.get("module"),
                        "updatedAt": result.get("updatedAt"),
                        "keys": result.get("keys"),
                        "msg": result.get("msg", "静态整理快照已落库"),
                    })
                else:
                    err = (proc.stderr or "").strip()[-500:] or (result or {}).get("error", "脚本执行失败")
                    self._send_json(200, {"ok": False, "static": True, "kind": kind, "error": err})
            except subprocess.TimeoutExpired:
                self._send_json(200, {"ok": False, "static": True, "kind": kind, "error": "抓取超时（>60s）。"})
            except Exception as e:
                import traceback
                traceback.print_exc()
                self._send_json(200, {"ok": False, "static": True, "kind": kind, "error": str(e)})
            return
        # 其他未知 kind：保持 no-op 提示
        self._send_json(200, {
            "static": True,
            "kind": kind,
            "message": "该静态模块为静态快照，尚未接入实时源；重新生成数据文件后刷新本页即可更新。",
        })

    def _handle_fetch_observe(self):
        # 观察指标：创新红利比（创业板/中证红利）+ 巴菲特指数当前值，实时拉取 akshare。
        try:
            data = fetch_observe_data()
            self._send_json(200, data)
        except Exception as e:
            import traceback
            traceback.print_exc()
            self._send_json(200, {"ok": False, "error": str(e)})

    # ----------------------------------------------------------------- #
    # 认证接口（stdlib 版，逻辑移植自 server_fastapi.py，数据源=MySQL db_user.py）
    # ----------------------------------------------------------------- #
    def _session_token(self):
        """从 Cookie 头解析会话 token；无则返回 None。"""
        raw = self.headers.get("Cookie", "")
        for part in raw.split(";"):
            part = part.strip()
            if part.startswith(SESSION_COOKIE + "="):
                return part[len(SESSION_COOKIE) + 1:]
        return None

    def _resolve_uid(self):
        """从会话 Cookie 解析当前用户 id；开发模式（DEPLOY_PUBLIC=0）未登录回退 kandy（零回归）。"""
        u = _get_session_user(self._session_token())
        if u:
            return u["user_id"]
        if not _DEPLOY_PUBLIC:
            import db_user
            conn = db_user.get_user_conn()
            try:
                return db_user.ensure_default_user(conn)
            finally:
                conn.close()
        return None

    def _auth_gate(self, norm):
        """会话网关：仅 DEPLOY_PUBLIC=1 时生效。返回 True=已拦截并响应，False=放行。

        受控 /api/*（白名单 /api/health /api/auth/login 除外）未登录 → 401；
        受控 .html（/login.html 除外）未登录 → 302 跳登录页并带 next。
        """
        if not _DEPLOY_PUBLIC:
            return False
        user = _get_session_user(self._session_token())
        if norm.startswith("/api/"):
            if norm in _PUBLIC_APIS:
                return False
            if not user:
                self._send_json(401, {"ok": False, "error": "unauthorized"})
                return True
            return False
        if norm.endswith(".html"):
            if norm == "/login.html":
                return False
            if not user:
                self.send_response(302)
                self.send_header("Location",
                                 "/login.html?next=" + urllib.parse.quote(norm))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                return True
        return False

    def _send_auth_json(self, status, data, token=None, exp=None, clear_cookie=False):
        """JSON 响应（认证用）：可选写会话 Cookie / 清 Cookie。"""
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        if token:
            _set_session_cookie(self, token, exp)
        if clear_cookie:
            _clear_session_cookie(self)
        self.end_headers()
        self.wfile.write(json.dumps(data, ensure_ascii=False).encode("utf-8"))

    def _read_body_raw(self):
        """读取请求体并返回原始 bytes（认证接口用）。"""
        try:
            length = int(self.headers.get("Content-Length", 0) or 0)
            if length > 0:
                return self.rfile.read(length)
        except Exception:
            pass
        return b""

    def _do_auth_login(self, raw):
        try:
            params = json.loads(raw.decode("utf-8", errors="replace")) if raw else {}
        except Exception:
            params = {}
        username = (params.get("username") or "").strip()
        password = params.get("password") or ""
        ip = self.client_address[0] if self.client_address else ""
        ua = self.headers.get("User-Agent", "")
        if not username or not password:
            self._send_auth_json(400, {"ok": False, "error": "用户名与密码必填"})
            return
        if _check_lock(ip, username):
            self._send_auth_json(429, {"ok": False, "error": "尝试过于频繁，请 15 分钟后再试"})
            return
        if _bcrypt is None:
            self._send_auth_json(500, {"ok": False, "error": "认证模块未初始化（bcrypt 缺失）"})
            return
        import db_user
        conn = db_user.get_user_conn()
        try:
            row = conn.execute(
                "SELECT id,password_hash,role,status FROM users WHERE username=%s",
                (username,)).fetchone()
        finally:
            conn.close()
        if not row or row["status"] != "active":
            _register_fail(ip, username)
            self._send_auth_json(401, {"ok": False, "error": "用户名或密码错误"})
            return
        try:
            ok = _bcrypt.checkpw(password.encode("utf-8"),
                                 row["password_hash"].encode("utf-8"))
        except Exception:
            ok = False
        if not ok:
            _register_fail(ip, username)
            self._send_auth_json(401, {"ok": False, "error": "用户名或密码错误"})
            return
        _clear_fail(ip, username)
        token, exp = _create_session(row["id"], ua, ip)
        conn = db_user.get_user_conn()
        try:
            conn.execute("UPDATE users SET last_login_at=%s WHERE id=%s",
                         (datetime.now().strftime("%Y-%m-%d %H:%M:%S"), row["id"]))
            conn.commit()
        finally:
            conn.close()
        self._send_auth_json(200, {"ok": True, "username": username, "role": row["role"]},
                             token=token, exp=exp)

    def _do_auth_logout(self, raw):
        _delete_session(self._session_token())
        self._send_auth_json(200, {"ok": True}, clear_cookie=True)

    def _do_auth_me(self):
        u = _get_session_user(self._session_token())
        if not u:
            self._send_json(401, {"ok": False, "error": "unauthorized"})
            return
        self._send_json(200, {"ok": True, "username": u["username"],
                              "role": u["role"], "user_id": u["user_id"]})

    def _do_auth_admin_create(self, raw):
        u = _get_session_user(self._session_token())
        if not u:
            self._send_json(401, {"ok": False, "error": "unauthorized"})
            return
        if u["role"] != "admin":
            self._send_json(403, {"ok": False, "error": "仅管理员可开号"})
            return
        if _bcrypt is None:
            self._send_json(500, {"ok": False, "error": "认证模块未初始化（bcrypt 缺失）"})
            return
        try:
            params = json.loads(raw.decode("utf-8", errors="replace")) if raw else {}
        except Exception:
            params = {}
        username = (params.get("username") or "").strip()
        password = params.get("password") or ""
        email = (params.get("email") or "").strip() or None
        if not username or len(password) < 6:
            self._send_json(400, {"ok": False, "error": "用户名必填，密码至少6位"})
            return
        import db_user
        conn = db_user.get_user_conn()
        try:
            if conn.execute("SELECT 1 FROM users WHERE username=%s",
                            (username,)).fetchone():
                self._send_json(409, {"ok": False, "error": "用户名已存在"})
                return
            ph = _bcrypt.hashpw(password.encode("utf-8"),
                                _bcrypt.gensalt()).decode("utf-8")
            conn.execute(
                "INSERT INTO users(username,email,password_hash,role,status,created_at) "
                "VALUES(%s,%s,%s,%s,%s,%s)",
                (username, email, ph, "user", "active", datetime.now().isoformat()))
            conn.commit()
        finally:
            conn.close()
        self._send_json(200, {"ok": True, "username": username})

    def _do_auth_change_password(self, raw):
        u = _get_session_user(self._session_token())
        if not u:
            self._send_json(401, {"ok": False, "error": "unauthorized"})
            return
        if _bcrypt is None:
            self._send_json(500, {"ok": False, "error": "认证模块未初始化（bcrypt 缺失）"})
            return
        try:
            params = json.loads(raw.decode("utf-8", errors="replace")) if raw else {}
        except Exception:
            params = {}
        old = params.get("old_password") or ""
        new = params.get("new_password") or ""
        if len(new) < 6:
            self._send_json(400, {"ok": False, "error": "新密码至少6位"})
            return
        import db_user
        conn = db_user.get_user_conn()
        try:
            row = conn.execute("SELECT password_hash FROM users WHERE id=%s",
                               (u["user_id"],)).fetchone()
            if not row or not _bcrypt.checkpw(old.encode("utf-8"),
                                              row["password_hash"].encode("utf-8")):
                self._send_json(401, {"ok": False, "error": "原密码错误"})
                return
            ph = _bcrypt.hashpw(new.encode("utf-8"), _bcrypt.gensalt()).decode("utf-8")
            conn.execute("UPDATE users SET password_hash=%s WHERE id=%s",
                         (ph, u["user_id"]))
            conn.execute("DELETE FROM sessions WHERE user_id=%s", (u["user_id"],))
            conn.commit()
        finally:
            conn.close()
        self._send_json(200, {"ok": True})

    def _do_admin_users(self):
        """GET /api/admin/users：用户列表（仅 admin）。"""
        u = _get_session_user(self._session_token())
        if not u:
            self._send_json(401, {"ok": False, "error": "unauthorized"})
            return
        if u["role"] != "admin":
            self._send_json(403, {"ok": False, "error": "仅管理员可查看用户列表"})
            return
        import db_user
        conn = db_user.get_user_conn()
        try:
            rows = conn.execute(
                "SELECT id, username, email, role, status, created_at, last_login_at "
                "FROM users ORDER BY id").fetchall()
            items = []
            for r in rows:
                items.append({
                    "id": r["id"], "username": r["username"], "email": r.get("email"),
                    "role": r.get("role"), "status": r.get("status"),
                    "created_at": str(r.get("created_at") or ""),
                    "last_login_at": str(r.get("last_login_at") or ""),
                })
            self._send_json(200, {"ok": True, "users": items})
        finally:
            conn.close()

    def _do_admin_disable(self, raw):
        """POST /api/admin/disable：停用/启用账号（防误删自己）。

        兼容旧调用（无 action 字段 = 停用）；body.action='enable' 时恢复启用。
        阶段C 前端「启用」按钮复用本路由，避免新增接口。
        """
        u = _get_session_user(self._session_token())
        if not u:
            self._send_json(401, {"ok": False, "error": "unauthorized"})
            return
        if u["role"] != "admin":
            self._send_json(403, {"ok": False, "error": "仅管理员可停用账号"})
            return
        try:
            params = json.loads(raw.decode("utf-8", errors="replace")) if raw else {}
        except Exception:
            params = {}
        username = (params.get("username") or "").strip()
        action = (params.get("action") or "disable").strip().lower()
        enable = action == "enable"
        if not username:
            self._send_json(400, {"ok": False, "error": "缺少 username"})
            return
        if username == u["username"]:
            self._send_json(400, {"ok": False, "error": "不能停用自己"})
            return
        import db_user
        conn = db_user.get_user_conn()
        try:
            row = conn.execute("SELECT id FROM users WHERE username=%s",
                               (username,)).fetchone()
            if not row:
                self._send_json(404, {"ok": False, "error": "用户不存在"})
                return
            if enable:
                conn.execute("UPDATE users SET status='active' WHERE id=%s", (row["id"],))
                conn.commit()
                self._send_json(200, {"ok": True, "username": username, "status": "active"})
                return
            conn.execute("UPDATE users SET status='disabled' WHERE id=%s", (row["id"],))
            conn.execute("DELETE FROM sessions WHERE user_id=%s", (row["id"],))
            conn.commit()
            self._send_json(200, {"ok": True, "username": username})
        finally:
            conn.close()

    def _handle_save_user_data(self):
        # 把前端传来的全部持久化键（行情/买卖价/完整数据/笔记/SOTP/宏观等）原子写入磁盘。
        # 这是 file:// 下 localStorage 跨重启丢失的根治手段：数据在服务器本地文件，不在浏览器。
        try:
            length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(length) if length else b"{}"
            data = json.loads(body.decode("utf-8", errors="replace"))
            # 覆盖防护：full_data 与 custom_stocks 两个累积型键与磁盘现有内容按 symbol 取
            # 并集，避免陈旧的浏览器快照把脚本/其它页面补进来的股票静默删掉。其它键仍是整份替换。
            data = _merge_full_data_protected(data, uid=self._resolve_uid())
            # B2 服务端权威保护（股票数口径兜底）：并集合并已保证不退化，这里再按
            # MySQL user_state 校验一道，若仍退化则保留磁盘既有版本（拒收退化写入）。
            try:
                import db_user as _dbu_b2
                _fd = (data.get("state") or {}).get(FULL_DATA_STATE_KEY)
                if _fd is not None:
                    _uid_b2 = self._resolve_uid()
                    _conn_b2 = _dbu_b2.get_user_conn()
                    try:
                        if not _allow_full_data_write(_fd, _uid_b2, _conn_b2):
                            # 方案B：退化拒收后，从「该用户自己的 user_state」取服务端
                            # 已有 full_data 回退（不再读全局 user_data.json）。
                            _row = _conn_b2.execute(
                                "SELECT value FROM user_state WHERE user_id=%s AND `key`='stockinsight_full_data'",
                                (_uid_b2,)).fetchone()
                            if _row and _row.get("value"):
                                data["state"][FULL_DATA_STATE_KEY] = _row["value"]
                    finally:
                        _conn_b2.close()
            except Exception as _e_b2:
                print(f"  [warn] full_data 权威保护校验失败，跳过: {_e_b2}")
            # 写盘：tmp 路径带 pid+线程标识，避免 ThreadingHTTPServer 并发保存时多个请求
            # 写到同一个 USER_DATA_FILE.tmp 互相踩踏（历史上曾导致 os.replace 抛
            # FileNotFoundError / 落盘混合内容）。写盘段用模块级 _save_lock 串行化；读路径不加锁。
            # 全局 user_data.json 保留作为「共享键兜底源」（full_data/custom_stocks/quotes
            # 等非私有全局数据），与方案A隔离逻辑配合：load 时自选只取 user_state、共享键取文件。
            tmp = f"{USER_DATA_FILE}.{os.getpid()}.{threading.get_ident()}.tmp"
            try:
                with _SAVE_LOCK:
                    with open(tmp, "w", encoding="utf-8") as f:
                        json.dump(data, f, ensure_ascii=False)
                    os.replace(tmp, USER_DATA_FILE)  # 原子替换，避免写一半被读
            except Exception:
                try:
                    if os.path.exists(tmp):
                        os.remove(tmp)
                except Exception:
                    pass
                raise
            # T04 双写：把同一份 user_data 镜像进 user_state（按会话用户行级隔离；
            # 开发模式未登录回退 kandy，零回归）。best-effort，失败只打日志不影响保存成功。
            try:
                _persist_user_db(data, uid=self._resolve_uid())
            except Exception:
                import traceback as _tb
                _tb.print_exc()
            # 增量：把「运行时 UI 新增的自选股」同步进受 git 跟踪的基线文件并本地提交。
            # best-effort（函数内部吞掉全部异常），失败不影响本次保存的成功返回。
            persist_runtime_watchlist(data)
            self._send_json(200, {"ok": True, "savedAt": datetime.now().isoformat(), "bytes": os.path.getsize(USER_DATA_FILE)})
        except Exception as e:
            import traceback
            traceback.print_exc()
            self._send_json(500, {"ok": False, "error": str(e)})

    def _handle_load_user_data(self):
        # T04：私有数据真相源 = user_state（按会话用户隔离）；与 user_data.json 合并
        # （共享键以文件为准，私有键以 user_state 为准）后返回，保证前端拿到的数据结构
        # 与旧版完全一致（零回归）。开发模式未登录回退 kandy。
        try:
            db_pair = _load_user_db(uid=self._resolve_uid())  # (private_state_dict, savedAt) 或 None
        except Exception:
            import traceback as _tb
            _tb.print_exc()
            db_pair = None
        # user_data.json 作为完整结构来源（含共享键 full_data/custom_stocks/quotes）
        file_state, file_savedAt = {}, None
        if os.path.exists(USER_DATA_FILE):
            try:
                with open(USER_DATA_FILE, "r", encoding="utf-8") as f:
                    fd = json.load(f)
                file_state = fd.get("state") or {}
                file_savedAt = fd.get("savedAt")
            except Exception:
                pass
        if db_pair is not None:
            db_state, db_savedAt = db_pair
            merged = dict(file_state)
            merged.update(db_state)  # 私有键以 user.db 为准（最新保存）
            saved_at = db_savedAt if db_savedAt is not None else file_savedAt
            self._send_json(200, {"ok": True, "data": {"state": merged, "savedAt": saved_at}})
            return
        # 方案B：废弃全局 user_data.json 兜底。新用户（无 user_state 行）不再读
        # 全局文件（避免串入最后保存者的数据），直接返回空 state；前端会用
        # window.USER_WATCHLIST 种子自选注入首屏。已登录用户走上方 db_pair 分支，
        # 严格按 uid 隔离，不受影响。
        self._send_json(200, {"ok": True, "data": {"state": {}, "savedAt": None}})
        return

    def _read_body(self):
        """读取并丢弃请求体（某些路由不需要 body，但客户端已发送 Content-Length）。"""
        try:
            length = int(self.headers.get("Content-Length", 0) or 0)
            if length > 0:
                self.rfile.read(length)
        except Exception:
            pass

    def _send_json(self, status, data):
        # MySQL DictCursor 返回 datetime.date/datetime，需自定义序列化
        from datetime import date as _date, datetime as _dt
        from decimal import Decimal as _Decimal
        body = json.dumps(data, ensure_ascii=False, default=lambda o: (
            float(o) if isinstance(o, _Decimal) else
            o.isoformat() if isinstance(o, (_date, _dt)) else
            str(o)
        )).encode()
        # gzip 压缩：响应体 >1KB 且客户端支持时压缩，大幅降低大 JSON（如批量 K 线 1.5MB）
        # 的传输耗时。小响应（<1KB）压缩无收益且略增开销，故设阈值跳过。
        accept_encoding = self.headers.get("Accept-Encoding", "") or ""
        if len(body) > 1024 and "gzip" in accept_encoding.lower():
            import gzip
            # compresslevel=1：CPU 仅 ~18ms（vs level=6 的 ~98ms），体积 517KB（vs 443KB），
            # 本地 localhost 传输近乎免费，压缩 CPU 是主要成本，故用最快档把本地开销压到最低；
            # 远程/局域网部署下仍省 ~65% 传输量（1.5MB→517KB）。
            payload = gzip.compress(body, compresslevel=1)
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Vary", "Accept-Encoding")
            self.end_headers()
            self.wfile.write(payload)
        else:
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(body)

    def log_message(self, format, *args):
        # Suppress default log, use custom.
        # 注意：本方法也被 log_error 复用，而 send_error() 走的是
        # log_error("code %d, message %s", code, message)，此时 args[0] 是
        # HTTPStatus 枚举而非 str（如 404 请求 /favicon.ico）。旧写法直接对
        # args[0] 做 in 判断会抛 TypeError 打断请求线程，浏览器侧表现为
        # ERR_EMPTY_RESPONSE。这里先做类型判定再匹配。
        msg = args[0] if args else ""
        if isinstance(msg, str) and "/api/" in msg:
            print(f"  API: {msg}")
        else:
            pass  # Suppress static file logs

    def end_headers(self):
        # 开发预览：禁用静态/接口缓存，避免浏览器长期缓存旧 JS/CSS 导致「改了代码却看不到」
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        super().end_headers()


def _make_server(port):
    """双栈服务器：同时监听 IPv4 与 IPv6，使 localhost（解析到 ::1 或 127.0.0.1）
    及各网卡 IP 均可访问。优先 IPv6 双栈（IPV6_V6ONLY=0），不可用则回退 IPv4 0.0.0.0。"""
    class DualStackServer(http.server.ThreadingHTTPServer):
        address_family = socket.AF_INET6

        def server_bind(self):
            try:
                self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
            except OSError:
                pass
            super().server_bind()

    try:
        return DualStackServer(("::", port), StockInsightNoteHandler)
    except OSError:
        return http.server.ThreadingHTTPServer(("0.0.0.0", port), StockInsightNoteHandler)


def _diagnose_port_occupant(port):
    """跨平台识别占用 port 的进程（PID + 软件名）；查不到返回 None。
    仅用于启动失败（地址已占用）时，明确提示用户该关闭哪个软件。
    注意：Windows 下 netstat/powershell 输出可能是 GBK（非 UTF-8），
    故统一用 errors='replace' 解码，避免子进程读取线程抛 UnicodeDecodeError。"""
    import subprocess, shutil

    def _run(cmd):
        try:
            return subprocess.run(cmd, capture_output=True,
                                  encoding="utf-8", errors="replace",
                                  timeout=8).stdout or ""
        except Exception:
            return ""

    ps = shutil.which("powershell") or shutil.which("pwsh")

    # Windows: netstat 找监听 PID，再用 tasklist 解析软件名（比 Get-NetTCPConnection 更稳）
    if shutil.which("netstat"):
        out = _run(["netstat", "-ano", "-p", "tcp"])
        for line in out.splitlines():
            cols = line.split()
            # 本地地址形如 0.0.0.0:8090 / [::]:8090 / 127.0.0.1:8090；第4列状态、第5列 PID
            if len(cols) >= 5 and (":%d" % port) in cols[1] and cols[3] == "LISTENING":
                pid = cols[4]
                img = ""
                name = _run(["tasklist", "/FI", "PID eq %s" % pid, "/NH", "/FO", "CSV"])
                if name:
                    try:
                        img = name.splitlines()[1].split(",")[0].strip('"')
                    except Exception:
                        img = ""
                # tasklist 解析为空时，用 PowerShell 兜底解析软件名（更可靠）
                if not img and ps:
                    img = _run([ps, "-NoProfile", "-Command",
                                "(Get-Process -Id %s -ErrorAction SilentlyContinue).ProcessName" % pid]).strip()
                return "PID=%s NAME=%s" % (pid, img or "unknown")
    # Windows PowerShell 兜底
    ps = shutil.which("powershell") or shutil.which("pwsh")
    if ps:
        cmd = (
            'p = Get-NetTCPConnection -LocalPort ' + str(port) +
            ' -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty OwningProcess; '
            'if ($p) { $n = (Get-Process -Id $p -ErrorAction SilentlyContinue).ProcessName; '
            '"PID=$p NAME=$n" }'
        )
        out = _run([ps, "-NoProfile", "-Command", cmd])
        if out and "PID=" in out:
            return out.strip()
    # macOS / Linux: lsof
    if shutil.which("lsof"):
        out = _run(["lsof", "-iTCP:%d" % port, "-sTCP:LISTEN", "-t"])
        if out:
            pid = out.splitlines()[0]
            name = _run(["ps", "-p", pid, "-o", "comm="])
            return "PID=%s NAME=%s" % (pid, (name or "unknown").strip())
    return None


def main():
    print("=" * 50)
    print("  StockInsightNote Data Server")
    print("  Data Fetch + Static Files")
    print("=" * 50)
    print(f"  Root: {ROOT}")
    print(f"  Port: {PORT}")
    print(f"  API:  http://localhost:{PORT}/api/fetch")
    print(f"  Home: http://localhost:{PORT}/prototype.html")
    print(f"  DEPLOY_PUBLIC: {'1（强制登录）' if _DEPLOY_PUBLIC else '0（匿名=kandy，开发模式）'}")
    print("\n  Press Ctrl+C to stop\n")

    # 认证基座：users 表空时种子 kandy 管理员（已存在则补齐凭据/角色）。
    # best-effort：MySQL 不可用时仅打印告警，不影响静态服务启动。
    try:
        _ensure_seed_admin()
    except Exception as e:
        print(f"  [warn] _ensure_seed_admin 失败（认证接口将不可用）: {e}")

    os.chdir(ROOT)  # Change to root directory so SimpleHTTPRequestHandler serves from there
    # 多线程服务器：避免浏览器 keep-alive 单连接阻塞后续请求（单线程 HTTPServer 会导致页面偶发打不开）
    try:
        server = _make_server(PORT)
    except OSError as e:
        occ = _diagnose_port_occupant(PORT)
        print("\n  [端口冲突] 无法绑定端口 %d：地址已被占用（%s）。" % (PORT, e))
        if occ:
            print("  占用该端口的进程：%s" % occ)
        else:
            print("  未能自动识别占用进程，请手动排查：netstat -ano | findstr :%d" % PORT)
        print("  解决：① 换端口启动  python data_server.py <其他端口>（如 8091）；② 关闭占用软件后重试。")
        sys.exit(1)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n  Server stopped.")
        server.server_close()


if __name__ == "__main__":
    main()
