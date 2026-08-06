'use strict';
/*
 * qa/run-holistic-regression.cjs
 * ─────────────────────────────────────────────────────────────────────────────
 * 整体化数据「一条命令」真实浏览器回归 runner（T01~T04）。
 *
 * 用法：
 *     npm run test:holistic
 *   等价于：
 *     node qa/run-holistic-regression.cjs
 *
 * 它做三件事：
 *   1) 探活 127.0.0.1:8090。已有数据服务在跑 → 直接复用（不重复 spawn）；
 *      否则用托管 python 后台拉起 `data_server.py 8090`，轮询等待最多 ~15s。
 *   2) 依次跑 qa/qa_holistic_t01t02.cjs 与 qa/qa_holistic_t03t04.cjs
 *      （用 process.execPath，即当前托管 node，保证与手动跑一致）。
 *   3) 汇总两套件退出码；任一非 0 → 整体 exit 1，否则 exit 0。
 *      若数据服务是本 runner 起的，结束时一并关掉；复用的外部服务不动。
 *
 * 依赖（本机已具备，无需额外安装）：
 *   - 托管 Python 3.13.12：跑 data_server.py
 *   - playwright-core（绝对路径，qa 套件内部 require）
 *   - 本机 Microsoft Edge（Chromium 内核），由套件以 channel/executablePath 驱动
 *
 * 退出码：0 = 两套件全绿；1 = 有套件失败 / 数据服务起不来。
 * 注意：本文件只做编排，不改动 qa/ 下任何既有套件，也不碰应用 js。
 */

const { spawn, spawnSync } = require('child_process');
const net = require('net');
const fs = require('fs');
const path = require('path');

// ── 常量 ─────────────────────────────────────────────────────────────────────
const ROOT = 'D:/WorkBuddy/StockInsight';
const PYTHON = 'C:/Users/honor/.workbuddy/binaries/python/versions/3.13.12/python.exe';
const HOST = '127.0.0.1';
const PORT = 8090;
const BOOT_TIMEOUT_MS = 15000; // 数据服务启动等待上限
const POLL_INTERVAL_MS = 400;  // 轮询间隔
const PROBE_TIMEOUT_MS = 800;  // 单次探活超时

const SUITES = [
  { label: 't01t02', script: 'qa/qa_holistic_t01t02.cjs' },
  { label: 't03t04', script: 'qa/qa_holistic_t03t04.cjs' },
];

// ── 工具 ─────────────────────────────────────────────────────────────────────

/**
 * 探测 TCP 端口是否可连接。
 * @param {string} host 主机
 * @param {number} port 端口
 * @param {number} timeoutMs 超时毫秒
 * @returns {Promise<boolean>} 可连接为 true
 */
function probePort(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const done = (result) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
    socket.connect(port, host);
  });
}

/**
 * 简单 sleep。
 * @param {number} ms 毫秒
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 轮询等待端口可用。
 * @param {string} host 主机
 * @param {number} port 端口
 * @param {number} timeoutMs 总超时
 * @returns {Promise<boolean>} 超时前可连接为 true
 */
async function waitForPort(host, port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await probePort(host, port, PROBE_TIMEOUT_MS)) return true;
    await sleep(POLL_INTERVAL_MS);
  }
  return false;
}

/**
 * 关闭由本 runner 拉起的数据服务（detached 进程组）。
 * POSIX 走 process.kill(-pid)；Windows 无同名进程组语义，回退 taskkill /T /F。
 * @param {import('child_process').ChildProcess|null} child 子进程
 * @returns {void}
 */
function stopServer(child) {
  if (!child || typeof child.pid !== 'number') return;
  try {
    process.kill(-child.pid);
    return;
  } catch (e) {
    // Windows 上 -pid 不受支持（EINVAL/ESRCH），回退到 taskkill 杀整棵进程树。
  }
  try {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } catch (e) {
    try { child.kill(); } catch (e2) { /* 已退出，忽略 */ }
  }
}

// ── 主流程 ───────────────────────────────────────────────────────────────────

/**
 * 编排：起服务 → 跑两套件 → 汇总 → 收尾。
 * @returns {Promise<number>} 进程退出码
 */
async function main() {
  console.log('================ 整体化数据回归 runner ================');
  console.log('目标服务: http://' + HOST + ':' + PORT + '/prototype.html');

  if (!fs.existsSync(path.join(ROOT, 'data_server.py'))) {
    console.error('[runner] 找不到 data_server.py，仓库根应为 ' + ROOT);
    return 1;
  }

  let serverChild = null;
  let spawned = false;

  // 1) 先探活：已有服务则复用，避免重复起端口冲突。
  const alive = await probePort(HOST, PORT, PROBE_TIMEOUT_MS);
  if (alive) {
    console.log('[runner] 检测到 ' + HOST + ':' + PORT + ' 已有服务在跑 → 复用，跳过 spawn');
  } else {
    console.log('[runner] 端口空闲，拉起数据服务: python data_server.py ' + PORT);
    serverChild = spawn(PYTHON, ['data_server.py', String(PORT)], {
      cwd: ROOT,
      stdio: 'ignore',
      detached: true,
    });
    spawned = true;
    serverChild.unref();

    const ready = await waitForPort(HOST, PORT, BOOT_TIMEOUT_MS);
    if (!ready) {
      console.error('[runner] 数据服务在 ' + (BOOT_TIMEOUT_MS / 1000) + 's 内未就绪，放弃。');
      console.error('[runner] 可手动排查: "' + PYTHON + '" data_server.py ' + PORT);
      stopServer(serverChild);
      return 1;
    }
    console.log('[runner] 数据服务已就绪 (pid=' + serverChild.pid + ')');
  }

  // 2) 依次跑两套件（继承 stdio，实时看到套件自己的明细输出）。
  const results = [];
  try {
    for (const suite of SUITES) {
      console.log('\n---------------- ' + suite.label + ' : ' + suite.script + ' ----------------');
      const r = spawnSync(process.execPath, [suite.script], {
        cwd: ROOT,
        stdio: 'inherit',
      });
      // signal 终止时 status 为 null，按失败计。
      const code = (typeof r.status === 'number') ? r.status : 1;
      results.push({ label: suite.label, code });
    }
  } finally {
    // 3) 收尾：只关自己起的服务。
    if (spawned) {
      console.log('\n[runner] 关闭本次拉起的数据服务 (pid=' + serverChild.pid + ')');
      stopServer(serverChild);
    } else {
      console.log('\n[runner] 数据服务为外部已有实例，保持运行。');
    }
  }

  // 4) 汇总。
  console.log('\n================ runner 汇总 ================');
  let failed = 0;
  for (const r of results) {
    console.log(r.label + ': exit=' + r.code);
    if (r.code !== 0) failed++;
  }
  const overall = failed === 0 ? 0 : 1;
  console.log('整体: ' + (overall === 0 ? '全绿 ✅' : failed + ' 个套件失败 ❌') + ' (exit=' + overall + ')');
  return overall;
}

main()
  .then((code) => process.exit(code))
  .catch((e) => {
    console.error('[runner] 异常: ' + (e && e.stack ? e.stack : e));
    process.exit(1);
  });
