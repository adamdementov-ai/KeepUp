'use strict';
/**
 * Browser test harness for KeepUp.
 *
 * - Copies the bundled example into a temporary workspace, so tests never touch real progress files.
 * - Starts the real server on a free port (live AI disabled unless a test asks for it).
 * - Serves the pinned CDN libraries from node_modules (npm devDependencies), so tests run offline
 *   and against exactly the versions the page pins. Web fonts are stubbed (system fallbacks).
 * - audit(page, name): screenshot + quality checks that catch polish problems:
 *   console errors, "undefined"/"null"/"NaN" leaking into text, horizontal overflow,
 *   overlapping graph cards, clipped card titles, and axe-core accessibility violations.
 *
 * Requires Playwright (`npm i -D playwright && npx playwright install chromium`).
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn, execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const SHOTS = process.env.KEEPUP_SHOTS || path.join(__dirname, 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

function makeWorkspace({ progress } = {}) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'keepup-e2e-ws-'));
  const src = path.join(ROOT, 'workspace', 'example-waitlist');
  const dst = path.join(ws, 'example-waitlist');
  fs.mkdirSync(dst);
  for (const f of ['inventory.json', 'course.json']) fs.copyFileSync(path.join(src, f), path.join(dst, f));
  if (progress) fs.writeFileSync(path.join(dst, 'progress.json'), JSON.stringify(progress, null, 2));
  return ws;
}

/** A second project backed by a real git repo with commits after the scan, so it reads as "stale". */
function addStaleProject(ws) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'keepup-e2e-repo-'));
  const git = (...a) => execFileSync('git', a, { cwd: repo, stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' } }).toString().trim();
  git('init', '-q');
  fs.writeFileSync(path.join(repo, 'a.txt'), '1');
  git('add', '.');
  git('commit', '-qm', 'first');
  const head = git('rev-parse', 'HEAD');
  fs.writeFileSync(path.join(repo, 'a.txt'), '2');
  git('commit', '-qam', 'second');
  const inv = JSON.parse(fs.readFileSync(path.join(ws, 'example-waitlist', 'inventory.json'), 'utf8'));
  inv.project = { ...inv.project, name: 'Stale test app', slug: 'stale-app', isExample: false, path: path.relative(ROOT, repo) };
  inv.fingerprint.gitHead = head;
  inv.history.push({ id: 'recheck-e2e', scannedAt: '2026-11-25T10:00:00Z', gitHead: head, kind: 'recheck', summary: 'Sign-up now sends email from a background job.', changed: ['js.async-await'], added: [], removed: [] });
  const course = JSON.parse(fs.readFileSync(path.join(ws, 'example-waitlist', 'course.json'), 'utf8'));
  course.project = 'stale-app';
  course.basedOn.gitHead = head;
  const dir = path.join(ws, 'stale-app');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'inventory.json'), JSON.stringify(inv));
  fs.writeFileSync(path.join(dir, 'course.json'), JSON.stringify(course));
  // Assessed before the recheck, so the change decays mastery.
  fs.writeFileSync(path.join(dir, 'progress.json'), JSON.stringify({ schemaVersion: 1, activeTrack: 'mixed', capabilities: { 'js.async-await': { mastery: 0.9, attempts: 2, box: 3, due: '2026-12-20T00:00:00Z' } }, lessons: {}, activities: {}, tracks: {}, path: [], appliedChangeSets: ['scan-2026-11-20'] }));
  return { repo };
}

/** Learner part-way through: lesson 1 aced, lesson 2 failed (remediation pending), one review due. */
async function seededProgress() {
  const A = await import(path.join(ROOT, 'web/js/adaptive.js'));
  const course = JSON.parse(fs.readFileSync(path.join(ROOT, 'workspace/example-waitlist/course.json'), 'utf8'));
  const p = A.emptyProgress();
  p.activeTrack = 'mixed';
  const finish = (id, scores) => {
    const l = A.lessonById(course, id);
    A.gradedActivities(l).forEach((a, i) => A.recordActivity(p, l, a, { score: scores[i] ?? 1 }));
    return A.completeLesson(p, course, l, 'mixed');
  };
  finish('html-css-layout', [1, 1]);
  finish('js-async', [0, 1, 0.25]);
  p.capabilities['html.semantic-structure'].due = new Date(Date.now() - 3600e3).toISOString();
  return p;
}

async function startServer(ws, env = {}) {
  const port = await freePort();
  const child = spawn(process.execPath, ['server/server.js'], { cwd: ROOT, env: { ...process.env, KEEPUP_PORT: String(port), KEEPUP_WORKSPACE: ws, KEEPUP_AI_PROVIDER: 'none', ...env }, stdio: 'pipe' });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (r.status === 401) break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  return { url: `http://localhost:${port}/`, port, child, log: () => log, stop: () => child.kill() };
}

function libFile(url) {
  const u = new URL(url);
  let m = /^\/pyodide\/v[\d.]+\/full\/(.+)$/.exec(u.pathname);
  if (m) return path.join(ROOT, 'node_modules', 'pyodide', m[1]);
  m = /^\/npm\/((?:@[^/]+\/)?[^@/]+)@[^/]+\/(.+)$/.exec(u.pathname);
  if (m) return path.join(ROOT, 'node_modules', m[1], m[2]);
  return null;
}
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.zip': 'application/zip', '.css': 'text/css' };

async function newPage(browser, { viewport = { width: 1280, height: 900 }, colorScheme = 'light', device, apiDelayMs = 0 } = {}) {
  const ctx = await browser.newContext(device ? { ...device, colorScheme } : { viewport, colorScheme, deviceScaleFactor: 1 });
  await ctx.route('https://cdn.jsdelivr.net/**', (route) => {
    const f = libFile(route.request().url());
    if (!f || !fs.existsSync(f)) return route.fulfill({ status: 404, body: `not vendored: ${route.request().url()}` });
    route.fulfill({ status: 200, body: fs.readFileSync(f), headers: { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'access-control-allow-origin': '*' } });
  });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.fulfill({ status: 200, body: '', headers: { 'content-type': 'text/css' } }));
  if (apiDelayMs) await ctx.route('**/api/projects/*', async (route) => (await new Promise((r) => setTimeout(r, apiDelayMs)), route.continue()));
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/favicon/.test(m.text())) page.errors.push(`console: ${m.text()}`);
  });
  page.on('dialog', (d) => d.accept());
  return page;
}

/** Wait until diagrams/graphs that load asynchronously have rendered. */
async function settle(page, ms = 400) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(ms);
}

const AXE = path.join(ROOT, 'node_modules', 'axe-core', 'axe.min.js');

/**
 * Screenshot + polish checks. Returns a list of problems (empty = clean).
 * opts.axe: run axe-core (default true). opts.allowOverflow: skip the horizontal overflow check.
 */
async function audit(page, name, opts = {}) {
  const problems = [];
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: opts.fullPage !== false });
  const r = await page.evaluate(() => {
    const out = {};
    const text = document.getElementById('app')?.innerText || '';
    out.leaks = (text.match(/(^|[\s(“"'])(undefined|null|NaN|\[object Object\])(?=$|[\s).,:;”"'])/gm) || []).map((s) => s.trim());
    out.overflowX = document.documentElement.scrollWidth - window.innerWidth;
    const boxes = [...document.querySelectorAll('.graph .node')].map((el) => ({ el, r: el.getBoundingClientRect(), id: el.dataset.cap || el.dataset.lesson }));
    out.overlaps = [];
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i].r, b = boxes[j].r;
        if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) out.overlaps.push(`${boxes[i].id} × ${boxes[j].id}`);
      }
    out.labelOverlaps = [];
    for (const l of document.querySelectorAll('.graph .edge-label')) {
      const lr = l.getBoundingClientRect();
      for (const b of boxes) if (lr.left < b.r.right && b.r.left < lr.right && lr.top < b.r.bottom && b.r.top < lr.bottom) out.labelOverlaps.push(`"${l.textContent}" over ${b.id}`);
    }
    out.clipped = [...document.querySelectorAll('.graph .node b, .flow-node span')].filter((b) => b.scrollHeight > b.clientHeight + 2).map((b) => b.textContent);
    out.clipped.push(...[...document.querySelectorAll('.flow-label, .graph .edge-label, .node .n-state')].filter((l) => l.scrollWidth > l.clientWidth + 1).map((l) => `label "${l.textContent}"`));
    const fnodes = [...document.querySelectorAll('.flow-node')].map((el) => ({ r: el.getBoundingClientRect(), id: el.dataset.node }));
    for (let i = 0; i < fnodes.length; i++)
      for (let j = i + 1; j < fnodes.length; j++) {
        const a = fnodes[i].r, b = fnodes[j].r;
        if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) out.overlaps.push(`flow ${fnodes[i].id} × ${fnodes[j].id}`);
      }
    const fl = [...document.querySelectorAll('.flow-label, .graph .edge-label')].map((l) => ({ t: l.textContent, r: l.getBoundingClientRect() }));
    for (let i = 0; i < fl.length; i++)
      for (let j = i + 1; j < fl.length; j++) {
        const a = fl[i].r, b = fl[j].r;
        if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) out.labelOverlaps.push(`"${fl[i].t}" over "${fl[j].t}"`);
      }
    for (const l of document.querySelectorAll('.flow-label')) {
      const lr = l.getBoundingClientRect();
      for (const b of fnodes) if (lr.left < b.r.right && b.r.left < lr.right && lr.top < b.r.bottom && b.r.top < lr.bottom) out.labelOverlaps.push(`"${l.textContent}" over ${b.id}`);
    }
    out.cutOff = [...document.querySelectorAll('.flow-scroll')].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.getAttribute('aria-label'));
    out.emptyButtons = [...document.querySelectorAll('button, a[href]')].filter((el) => el.offsetParent !== null && !(el.innerText || '').trim() && !el.getAttribute('aria-label')).map((el) => el.outerHTML.slice(0, 80));
    out.brokenHash = [...document.querySelectorAll('a[href^="#"]')].filter((a) => /undefined|null/.test(a.getAttribute('href'))).map((a) => a.getAttribute('href'));
    return out;
  });
  if (page.errors.length) problems.push(...page.errors.splice(0));
  if (r.leaks.length) problems.push(`text leaks: ${[...new Set(r.leaks)].join(', ')}`);
  if (!opts.allowOverflow && r.overflowX > 1) problems.push(`horizontal page overflow of ${r.overflowX}px`);
  if (r.overlaps.length) problems.push(`overlapping graph cards: ${r.overlaps.join('; ')}`);
  if (r.labelOverlaps.length) problems.push(`edge labels over cards: ${r.labelOverlaps.join('; ')}`);
  if (r.clipped.length) problems.push(`clipped card titles: ${r.clipped.join('; ')}`);
  if (r.cutOff.length) problems.push(`diagram wider than its box (content hidden): ${r.cutOff.join('; ')}`);
  if (r.emptyButtons.length) problems.push(`controls without a name: ${r.emptyButtons.join(' | ')}`);
  if (r.brokenHash.length) problems.push(`broken links: ${r.brokenHash.join(', ')}`);
  if (opts.axe !== false) {
    if (!(await page.evaluate(() => Boolean(window.axe)))) await page.addScriptTag({ path: AXE });
    const res = await page.evaluate(async () => {
      const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] }, resultTypes: ['violations'] });
      return r.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(', ')}${v.nodes.length > 3 ? ` +${v.nodes.length - 3}` : ''}`);
    });
    if (res.length) problems.push(...res.map((x) => `axe ${x}`));
  }
  return problems;
}

module.exports = { ROOT, SHOTS, makeWorkspace, addStaleProject, seededProgress, startServer, newPage, settle, audit };
