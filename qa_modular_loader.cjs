'use strict';
/*
 * qa_modular_loader.cjs
 * Reusable loader for StockInsight modular (no-build) prototype.
 *
 * Concatenates real_data.js + business_segments.js + js/*.js (in the exact
 * browser <script> load order) into ONE string and runs it ONCE via
 * vm.runInContext. Node's vm gives each runInContext call an independent
 * lexical scope, so top-level `let`/`const` do NOT survive across separate
 * calls — only concatenating everything into a SINGLE call reproduces the
 * browser's shared-global behaviour (where all classic <script> tags share one
 * global scope). The trailing `init();` is neutralized with a try/catch so a
 * rendering error during init() cannot abort the epilogue (which exposes test
 * hooks). Functions/state are still reachable from the epilogue because it runs
 * in the same realm.
 *
 * Usage:
 *   const { loadModular } = require('./qa_modular_loader.cjs');
 *   const { context, runErr, combined } = loadModular(DIR, {
 *     epilogue: 'globalThis.__QA__ = {...}',  // in-scope code appended after app.js
 *     neutralizeInit: true
 *   });
 *   const QA = context.__QA__;
 *
 * `combined` is the full concatenated source string (useful for static-source
 * checks, e.g. verifying a feature was removed from the JS, replacing the old
 * "extract inline <script> from prototype.html" approach).
 */

const fs = require('fs');
const vm = require('vm');
const path = require('path');

// Exact browser load order (real_data.js + business_segments.js loaded in <head>,
// then the js/*.js files in <body> order).
const LOAD_ORDER = [
  'real_data.js', 'business_segments.js',
  'js/state.js', 'js/data.js', 'js/sidebar.js', 'js/list.js',
  'js/detail.js', 'js/intrinsic.js', 'js/sixgate.js', 'js/sotp.js', 'js/app.js'
];

function makeEl(id) {
  const el = {
    id: id || '',
    innerHTML: '',
    textContent: '',
    value: '',
    className: '',
    style: {},
    dataset: {},
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); },
      remove(c) { this._s.delete(c); },
      toggle(c, f) {
        if (f === undefined) { this._s.has(c) ? this._s.delete(c) : this._s.add(c); }
        else { f ? this._s.add(c) : this._s.delete(c); }
      },
      contains(c) { return this._s.has(c); }
    },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    appendChild() { return null; },
    removeChild() {},
    remove() {},
    addEventListener() {},
    setAttribute() {},
    getAttribute() { return null; },
    getContext() { return null; }
  };
  return el;
}

function buildSandbox() {
  const elCache = {};
  const documentStub = {
    getElementById(id) { if (!elCache[id]) elCache[id] = makeEl(id); return elCache[id]; },
    createElement() { return makeEl(); },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener() {},
    body: makeEl('body')
  };

  const lsMap = new Map();
  const localStorageStub = {
    getItem(k) { return lsMap.has(k) ? lsMap.get(k) : null; },
    setItem(k, v) { lsMap.set(k, String(v)); },
    removeItem(k) { lsMap.delete(k); },
    clear() { lsMap.clear(); },
    key(i) { return Array.from(lsMap.keys())[i] ?? null; },
    get length() { return lsMap.size; }
  };

  const sandbox = {
    document: documentStub,
    localStorage: localStorageStub,
    console: console,
    setTimeout: function () { return 0; },   // no-op: avoid async side-effects (SOTP canvas, etc.)
    clearTimeout: function () {},
    fetch: function () {
      return Promise.resolve({
        ok: true, status: 200,
        json: function () { return Promise.resolve({}); },
        text: function () { return Promise.resolve(''); }
      });
    },
    alert: function () {},
    confirm: function () { return true; },
    prompt: function () { return null; },
    requestAnimationFrame: function () { return 0; },
    cancelAnimationFrame: function () {},
    navigator: { userAgent: 'node-qa' },
    _sortConfig: { field: 'buydev', asc: true }
  };

  const context = vm.createContext(sandbox);
  sandbox.window = sandbox; // window points to the global, so window._sortConfig works
  return { sandbox, context };
}

/**
 * Concatenate all source files and run ONCE in a vm context.
 * @param {string} dir  StockInsight project root.
 * @param {object} opts { epilogue:string, neutralizeInit:bool }
 *   epilogue: extra JS appended after app.js (in-realm); typically exposes
 *             hooks via globalThis.__api / globalThis.__QA__ / etc.
 * @returns { context, sandbox, runErr }
 */
function loadModular(dir, opts) {
  opts = opts || {};
  const epilogue = typeof opts.epilogue === 'string' ? opts.epilogue : '';
  const neutralizeInit = opts.neutralizeInit !== false;

  let combined = LOAD_ORDER.map(function (f) {
    try {
      return fs.readFileSync(path.join(dir, f), 'utf8');
    } catch (e) {
      throw new Error('无法读取源文件 ' + f + ': ' + e.message);
    }
  }).join('\n;\n');

  if (neutralizeInit) {
    combined = combined.replace(/\ninit\(\);\s*$/,
      '\ntry { init(); } catch(e) { globalThis.__initErr = (e && e.message) || String(e); }\n');
  }

  combined += '\n;\n' + epilogue;

  const built = buildSandbox();
  let runErr = null;
  try {
    vm.runInContext(combined, built.context, { filename: 'stockinsight_modular_combined.js' });
  } catch (e) {
    runErr = e;
  }
  return { context: built.context, sandbox: built.sandbox, runErr: runErr, combined: combined };
}

module.exports = { loadModular, buildSandbox, LOAD_ORDER, makeEl };
