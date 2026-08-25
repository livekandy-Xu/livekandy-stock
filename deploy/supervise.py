#!/usr/bin/env python3
"""StockInsight 数据服务进程守护（跨平台看门狗）。

职责：
  - 拉起 data_server.py 子进程；
  - 周期健康巡检（/api/health），连续 N 次不健康则重启子进程（防卡死）；
  - 子进程异常退出自动按退避（1→2→4→...≤15s）重启；
  - 收到 SIGTERM/SIGINT 级联终止子进程并退出。

用法（在已激活 venv 的 shell 中，venv 需含 bcrypt）：
  python deploy/supervise.py 8090
  PORT=8090 python deploy/supervise.py

环境变量：
  PORT               端口（缺省 8090）
  SI_HEALTH_INTERVAL 健康巡检间隔秒（缺省 15）
  SI_MAX_UNHEALTHY   连续不健康上限才重启（缺省 3）
  SI_START_TIMEOUT   视为「稳定启动」的秒数，超过则退避复位（缺省 30）
  SI_STOP_GRACE      停止宽限秒（缺省 10）
"""
import os
import sys
import time
import signal
import logging
import threading
import subprocess
import urllib.request
import urllib.error

logging.basicConfig(level=logging.INFO,
                    format="%(asctime)s [supervise] %(message)s")
log = logging.getLogger("supervise")

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, ".."))
SERVER = os.path.join(REPO, "data_server.py")
PORT = os.environ.get("PORT") or (sys.argv[1] if len(sys.argv) > 1 else "8090")
HEALTH_INTERVAL = int(os.environ.get("SI_HEALTH_INTERVAL", "15"))
MAX_UNHEALTHY = int(os.environ.get("SI_MAX_UNHEALTHY", "3"))
START_TIMEOUT = int(os.environ.get("SI_START_TIMEOUT", "30"))
STOP_GRACE = int(os.environ.get("SI_STOP_GRACE", "10"))
HEALTH_URL = f"http://127.0.0.1:{PORT}/api/health"

_shutdown = threading.Event()
_child = None
_child_lock = threading.Lock()


def _clean_env():
    # akshare 出站请求不能被本机代理劫持（数据诚信铁律：只用公开免费源、代理会让出站失败）
    env = dict(os.environ)
    for k in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy",
              "ALL_PROXY", "all_proxy"):
        env.pop(k, None)
    return env


def _health_ok():
    try:
        with urllib.request.urlopen(HEALTH_URL, timeout=5) as r:
            return r.status == 200
    except Exception:
        return False


def _start_child():
    log.info("启动子进程 (PID 未知): %s %s %s", sys.executable, SERVER, PORT)
    p = subprocess.Popen([sys.executable, SERVER, PORT],
                         cwd=REPO, env=_clean_env())
    log.info("子进程已启动 PID=%s", p.pid)
    return p


def _stop_child(proc):
    if proc is None or proc.poll() is not None:
        return
    proc.terminate()
    try:
        proc.wait(timeout=STOP_GRACE)
    except subprocess.TimeoutExpired:
        log.warning("子进程 %s 未在 %ds 内退出，强制 kill", proc.pid, STOP_GRACE)
        proc.kill()
        try:
            proc.wait(timeout=5)
        except Exception:
            pass


def _health_loop():
    unhealthy = 0
    while not _shutdown.is_set():
        if _shutdown.wait(HEALTH_INTERVAL):
            break
        with _child_lock:
            proc = _child
        if proc is None or proc.poll() is not None:
            unhealthy = 0
            continue
        if _health_ok():
            unhealthy = 0
        else:
            unhealthy += 1
            log.warning("健康检查失败 (%d/%d)", unhealthy, MAX_UNHEALTHY)
            if unhealthy >= MAX_UNHEALTHY:
                log.error("连续不健康达上限，重启子进程")
                _stop_child(proc)
                # 主循环会在子进程退出后自动重启


def _main():
    global _child
    threading.Thread(target=_health_loop, daemon=True).start()
    backoff = 1
    while not _shutdown.is_set():
        with _child_lock:
            _child = _start_child()
            start = time.time()
        # 内层：等待子进程退出（健康巡检在另一线程负责「卡死」重启）
        while not _shutdown.is_set():
            try:
                _child.wait(timeout=0.5)
            except subprocess.TimeoutExpired:
                pass
            if _child.poll() is None:
                if time.time() - start > START_TIMEOUT:
                    backoff = 1  # 稳定活过启动期 → 退避复位
                continue
            break  # 子进程已退出
        code = _child.returncode
        if _shutdown.is_set():
            break
        log.warning("子进程 %s 退出 code=%s，%ss 后按退避重启", _child.pid, code, backoff)
        _shutdown.wait(backoff)
        if _shutdown.is_set():
            break
        backoff = min(backoff * 2, 15)
    log.info("守护主循环退出")


def _on_signal(signum, frame):
    log.info("收到信号 %s，准备级联退出", signum)
    _shutdown.set()
    with _child_lock:
        _stop_child(_child)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, _on_signal)
    signal.signal(signal.SIGINT, _on_signal)
    try:
        _main()
    finally:
        with _child_lock:
            _stop_child(_child)
        log.info("再见")
