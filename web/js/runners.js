/**
 * In-browser code execution for activities. Spec for authors: docs/04-activity-types.md#code-execution
 *
 * Every run happens inside an <iframe sandbox="allow-scripts"> WITHOUT allow-same-origin,
 * so learner code (and AI-written starter code) gets an opaque origin: it cannot read
 * the KeepUp page, its API token, or call the local API.
 *
 * Supported languages:
 *   javascript, typescript, jsx, tsx  - Babel (standalone) strips types / JSX when needed
 *   react                             - React 18 UMD + Babel; renders <App/> into #root
 *   html, css                         - rendered document; tests query the DOM / computed styles
 *   python                            - Pyodide (CPython compiled to WebAssembly)
 *
 * Tests are [{ name, code }]. JS tests are async function bodies with access to the
 * learner's globals plus assert/assert.equal/assert.deepEqual/assert.includes/assert.throws
 * and tick(ms). Python tests are statements run in the learner's namespace (use assert).
 */

export const LIBS = {
  babel: 'https://cdn.jsdelivr.net/npm/@babel/standalone@7.26.10/babel.min.js',
  react: 'https://cdn.jsdelivr.net/npm/react@18.3.1/umd/react.development.js',
  reactDom: 'https://cdn.jsdelivr.net/npm/react-dom@18.3.1/umd/react-dom.development.js',
  pyodide: 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js',
};

const pending = new Map();
let runCounter = 0;

window.addEventListener('message', (e) => {
  const m = e.data;
  if (!m || !m.__keepup || !pending.has(m.runId)) return;
  const p = pending.get(m.runId);
  if (e.source !== p.source()) return;
  if (m.type === 'result') {
    pending.delete(m.runId);
    clearTimeout(p.timer);
    p.resolve({ stdout: m.stdout || [], errors: m.errors || [], tests: m.tests || [], timedOut: false });
  }
});

const enc = (s) => JSON.stringify(String(s ?? '')).replace(/<\/(script)/gi, '<\\/$1');

// Runs inside the sandbox. Kept as a string so it can be injected into srcdoc.
const HARNESS = (runId) => `
(function () {
  var RUN_ID = ${JSON.stringify(runId)};
  var out = [], errors = [];
  function fmt(v) { if (typeof v === 'string') return v; try { return JSON.stringify(v); } catch (e) { return String(v); } }
  ['log', 'info', 'warn', 'error'].forEach(function (k) {
    var orig = console[k];
    console[k] = function () {
      var args = Array.prototype.slice.call(arguments);
      out.push((k === 'log' || k === 'info' ? '' : k + ': ') + args.map(fmt).join(' '));
      try { orig.apply(console, args); } catch (e) {}
    };
  });
  window.addEventListener('error', function (e) {
    errors.push(e.error && e.error.name ? e.error.name + ': ' + e.error.message : String(e.message));
  });
  window.addEventListener('unhandledrejection', function (e) {
    errors.push('Unhandled promise rejection: ' + (e.reason && e.reason.message || e.reason));
  });
  var tests = [];
  window.test = function (name, fn) { tests.push({ name: name, fn: fn }); };
  function fail(msg, dflt) { throw new Error(msg || dflt); }
  var assert = window.assert = function (cond, msg) { if (!cond) fail(msg, 'Assertion failed'); };
  assert.equal = function (a, b, msg) { if (a !== b) fail(msg, 'Expected ' + fmt(b) + ' but got ' + fmt(a)); };
  assert.deepEqual = function (a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) fail(msg, 'Expected ' + fmt(b) + ' but got ' + fmt(a)); };
  assert.includes = function (hay, needle, msg) { if (String(hay).indexOf(needle) === -1) fail(msg, 'Expected ' + fmt(hay) + ' to include ' + fmt(needle)); };
  assert.throws = function (fn, msg) { try { fn(); } catch (e) { return; } fail(msg, 'Expected the function to throw'); };
  assert.rejects = async function (fn, msg) { try { await fn(); } catch (e) { return; } fail(msg, 'Expected the promise to reject'); };
  window.tick = function (ms) { return new Promise(function (r) { setTimeout(r, ms || 0); }); };
  // DOM helpers for HTML/React tests. typeInto works with React controlled inputs.
  window.$ = function (sel) { return document.querySelector(sel); };
  window.$$ = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };
  window.typeInto = async function (el, value) {
    if (typeof el === 'string') el = document.querySelector(el);
    if (!el) throw new Error('typeInto: element not found');
    var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    await window.tick(10);
  };
  window.click = async function (el) {
    if (typeof el === 'string') el = document.querySelector(el);
    if (!el) throw new Error('click: element not found');
    el.click();
    await window.tick(10);
  };
  window.textOf = function (sel) { var el = sel ? document.querySelector(sel) : document.body; return el ? el.textContent.replace(/\\s+/g, ' ').trim() : ''; };
  window.__keepupStrip = function (code) {
    return String(code)
      .replace(/^\\s*import\\s[^;]*?from\\s*['"][^'"]+['"];?[ \\t]*$/gm, '')
      .replace(/^\\s*import\\s*['"][^'"]+['"];?[ \\t]*$/gm, '')
      .replace(/export\\s+default\\s+(?=(async\\s+)?(function|class)\\b)/g, '')
      .replace(/^\\s*export\\s+default\\s+[A-Za-z_$][\\w$]*;?[ \\t]*$/gm, '')
      .replace(/^(\\s*)export\\s+(?=(const|let|var|function|class|async|interface|type|enum)\\b)/gm, '$1');
  };
  window.__keepupTransform = function (code, opts) {
    code = window.__keepupStrip(code);
    if (!opts.ts && !opts.jsx) return code;
    var presets = [];
    if (opts.ts) presets.push(['typescript', { allExtensions: true, isTSX: !!opts.jsx }]);
    if (opts.jsx) presets.push('react');
    return Babel.transform(code, { filename: 'learner.' + (opts.ts ? 'tsx' : 'jsx'), presets: presets, sourceType: 'script' }).code;
  };
  window.__keepupInject = function (code) {
    var s = document.createElement('script');
    s.textContent = code;
    (document.body || document.documentElement).appendChild(s);
  };
  window.__keepupFinish = async function () {
    var results = [];
    for (var i = 0; i < tests.length; i++) {
      try { await tests[i].fn(); results.push({ name: tests[i].name, passed: true }); }
      catch (e) { results.push({ name: tests[i].name, passed: false, error: String(e && e.message || e) }); }
    }
    parent.postMessage({ __keepup: true, runId: RUN_ID, type: 'result', stdout: out, errors: errors, tests: results }, '*');
  };
})();`;

function testsScript(tests) {
  return (tests || [])
    .map((t) => `test(${enc(t.name)}, async function () {\n${t.code}\n});`)
    .join('\n');
}

function libTags(urls) {
  return urls.map((u) => `<script src="${u}"></script>`).join('');
}

/** Build the srcdoc for a JS-family / React / HTML / CSS run. */
function buildDoc(runId, { language, code, tests, fixture }) {
  const lang = String(language || 'javascript').toLowerCase();
  const harness = `<script>${HARNESS(runId).replace(/<\/script/gi, '<\\/script')}</script>`;
  const finish = `<script>window.__keepupInject(${enc(testsScript(tests))}); window.__keepupFinish();</script>`;

  if (lang === 'html') {
    const testRunner = `<script>window.addEventListener('load', function () { window.__keepupInject(${enc(testsScript(tests))}); window.__keepupFinish(); });</script>`;
    const src = String(code || '');
    if (/<head[^>]*>/i.test(src)) return src.replace(/<head[^>]*>/i, (m) => m + harness) + testRunner;
    return `<!doctype html><html><head><meta charset="utf-8">${harness}</head><body>${src}${testRunner}</body></html>`;
  }

  if (lang === 'css') {
    const base = String(fixture || '<div class="demo">Demo</div>');
    const style = `<style id="learner-css">${String(code || '').replace(/<\/style/gi, '')}</style>`;
    const testRunner = `<script>window.addEventListener('load', function () { window.__keepupInject(${enc(testsScript(tests))}); window.__keepupFinish(); });</script>`;
    return `<!doctype html><html><head><meta charset="utf-8">${harness}${style}</head><body>${base}${testRunner}</body></html>`;
  }

  const isReact = lang === 'react' || lang === 'jsx' || lang === 'tsx';
  const ts = lang === 'typescript' || lang === 'ts' || lang === 'tsx';
  const needsBabel = ts || isReact;
  const libs = [needsBabel && LIBS.babel, isReact && LIBS.react, isReact && LIBS.reactDom].filter(Boolean);
  const prelude = isReact
    ? `var { useState, useEffect, useRef, useMemo, useCallback, useReducer, useContext, createContext, Fragment } = React;`
    : '';
  const mount = isReact
    ? `if (typeof App === 'function') { window.__root = ReactDOM.createRoot(document.getElementById('root')); ReactDOM.flushSync(function () { window.__root.render(React.createElement(App)); }); }`
    : '';
  const runner = `<script>
    try {
      window.__keepupInject(${enc(prelude)} + "\\n" + window.__keepupTransform(${enc(code)}, { ts: ${ts}, jsx: ${isReact} }));
    } catch (e) { window.dispatchEvent(new ErrorEvent('error', { error: e, message: e.message })); }
    try { ${mount} } catch (e) { console.error('Render failed: ' + e.message); }
  </script>`;
  return `<!doctype html><html><head><meta charset="utf-8">${harness}${libTags(libs)}<style>body{font-family:system-ui,sans-serif;margin:12px}</style></head><body>${fixture || '<div id="root"></div>'}${runner}${finish}</body></html>`;
}

/**
 * Run code. If `mount` is given, the sandbox iframe is shown there (HTML/CSS/React previews);
 * otherwise it is hidden and removed after the run.
 */
export function runCode(opts) {
  const lang = String(opts.language || 'javascript').toLowerCase();
  if (lang === 'python' || lang === 'py') return runPython(opts);

  const runId = `r${++runCounter}`;
  const iframe = document.createElement('iframe');
  iframe.setAttribute('sandbox', 'allow-scripts');
  iframe.setAttribute('title', 'Code sandbox');
  iframe.className = 'preview-frame';
  if (!opts.mount) Object.assign(iframe.style, { position: 'absolute', width: '1px', height: '1px', left: '-9999px', border: '0' });
  const needsNet = ['typescript', 'ts', 'tsx', 'jsx', 'react'].includes(lang);
  const timeoutMs = opts.timeoutMs || (needsNet ? 25000 : 8000);

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(runId);
      if (!opts.mount) iframe.remove();
      resolve({ stdout: [], errors: [`Timed out after ${timeoutMs / 1000}s (infinite loop, or a library failed to load).`], tests: [], timedOut: true });
    }, timeoutMs);
    pending.set(runId, {
      source: () => iframe.contentWindow,
      timer,
      resolve: (r) => {
        if (!opts.mount) iframe.remove();
        resolve(r);
      },
    });
    iframe.srcdoc = buildDoc(runId, { ...opts, language: lang });
    if (opts.mount) opts.mount.replaceChildren(iframe);
    else document.body.append(iframe);
  });
}

// ---- Python via Pyodide (one long-lived sandbox, reloaded after a timeout) ----

let py = null;

const PY_DOC = `<!doctype html><html><head><meta charset="utf-8"><script src="${LIBS.pyodide}"></script></head><body><script>
  var ready = loadPyodide();
  function lastLine(msg) { var lines = String(msg).trim().split('\\n').filter(Boolean); return lines[lines.length - 1] || String(msg); }
  window.addEventListener('message', async function (e) {
    var m = e.data; if (!m || m.type !== 'run') return;
    var out = [], errors = [], results = [];
    try {
      var pyo = await ready;
      pyo.setStdout({ batched: function (s) { out.push(s); } });
      pyo.setStderr({ batched: function (s) { out.push('stderr: ' + s); } });
      try { await pyo.loadPackagesFromImports(m.code); } catch (err) { out.push('note: ' + err.message); }
      var ns = pyo.globals.get('dict')();
      try { await pyo.runPythonAsync(m.code, { globals: ns }); } catch (err) { errors.push(lastLine(err.message)); }
      for (var i = 0; i < (m.tests || []).length; i++) {
        var t = m.tests[i];
        try { await pyo.runPythonAsync(t.code, { globals: ns }); results.push({ name: t.name, passed: true }); }
        catch (err) { results.push({ name: t.name, passed: false, error: lastLine(err.message) }); }
      }
      ns.destroy();
    } catch (err) { errors.push('Python runtime failed to load: ' + err.message); }
    parent.postMessage({ __keepup: true, runId: m.runId, type: 'result', stdout: out, errors: errors, tests: results }, '*');
  });
</script></body></html>`;

function pythonFrame() {
  if (py) return py;
  const iframe = document.createElement('iframe');
  iframe.setAttribute('sandbox', 'allow-scripts');
  iframe.setAttribute('title', 'Python sandbox');
  Object.assign(iframe.style, { position: 'absolute', width: '1px', height: '1px', left: '-9999px', border: '0' });
  const loaded = new Promise((r) => iframe.addEventListener('load', r, { once: true }));
  iframe.srcdoc = PY_DOC;
  document.body.append(iframe);
  py = { iframe, loaded, warm: false };
  return py;
}

async function runPython(opts) {
  const frame = pythonFrame();
  await frame.loaded;
  const runId = `p${++runCounter}`;
  // First run downloads ~10 MB of WebAssembly, so allow longer.
  const timeoutMs = opts.timeoutMs || (frame.warm ? 12000 : 60000);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(runId);
      frame.iframe.remove();
      py = null;
      resolve({ stdout: [], errors: [`Timed out after ${timeoutMs / 1000}s (infinite loop, or Pyodide failed to load).`], tests: [], timedOut: true });
    }, timeoutMs);
    pending.set(runId, {
      source: () => frame.iframe.contentWindow,
      timer,
      resolve: (r) => {
        frame.warm = true;
        resolve(r);
      },
    });
    frame.iframe.contentWindow.postMessage({ type: 'run', runId, code: String(opts.code || ''), tests: opts.tests || [] }, '*');
  });
}

/** Warm up Pyodide in the background when a lesson contains Python. */
export function preloadPython() {
  pythonFrame();
}
