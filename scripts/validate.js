#!/usr/bin/env node
/**
 * KeepUp validator. Run after every write to a workspace project:
 *
 *   node scripts/validate.js <slug>                  structural + reference checks
 *   node scripts/validate.js <slug> --run-exercises  also run JS/TS (Node) and Python (local python3) exercises
 *   node scripts/validate.js --all                   every project in workspace/
 *
 * Exit code 1 if any errors. Warnings do not fail, but should be fixed.
 * Rules mirror docs/02-capability-inventory.md, docs/03-course-format.md and docs/04-activity-types.md.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const WS = path.join(ROOT, 'workspace');

const TRACKS = ['language', 'architecture'];
const LEVELS = ['foundational', 'intermediate', 'advanced'];
const RISKS = ['low', 'medium', 'high'];
const CAP_STATUS = ['new', 'changed', 'stable', 'removed'];
const SECTION_TYPES = ['markdown', 'callout', 'code', 'visual', 'activity'];
const ACTIVITY_TYPES = ['multiple-choice', 'predict-output', 'code-exercise', 'ordering', 'free-response', 'playground'];
const RUN_LANGS = ['javascript', 'typescript', 'ts', 'jsx', 'tsx', 'react', 'html', 'css', 'python', 'py'];
const VISUAL_KINDS = ['flow', 'concept-map', 'sequence', 'layers', 'comparison', 'chart', 'svg'];
const WHEN_KEYS = ['always', 'scoreBelow', 'scoreAtLeast', 'activityScoreBelow', 'activityScoreAtLeast', 'masteryBelow', 'masteryAtLeast', 'attemptsAtLeast'];
const BRANCH_KINDS = ['remediate', 'deepen', 'skip', 'advance'];
const ID_RE = /^[a-z0-9][a-z0-9._-]*$/;

function loadCatalogIds() {
  const ids = new Set();
  const dir = path.join(ROOT, 'catalog');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    try {
      for (const c of JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).capabilities || []) ids.add(c.id);
    } catch {
      /* reported elsewhere */
    }
  }
  return ids;
}

function validateProject(slug, opts) {
  const errors = [];
  const warnings = [];
  const info = [];
  const E = (m) => errors.push(m);
  const W = (m) => warnings.push(m);
  const dir = path.join(WS, slug);
  if (!fs.existsSync(dir)) return { errors: [`workspace/${slug} does not exist`], warnings, info };

  const read = (name) => {
    const p = path.join(dir, name);
    if (!fs.existsSync(p)) return undefined;
    try {
      return JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch (e) {
      E(`${name}: invalid JSON - ${e.message}`);
      return null;
    }
  };
  const inv = read('inventory.json');
  const course = read('course.json');
  if (inv === undefined) E('inventory.json is missing (run keepup-scan)');

  // ---------------------------------------------------------------- inventory
  const capById = new Map();
  if (inv) {
    if (inv.schemaVersion !== 1) E('inventory.schemaVersion must be 1');
    if (inv.project?.slug !== slug) E(`inventory.project.slug must be "${slug}"`);
    if (!inv.project?.name) E('inventory.project.name is required');
    if (!inv.project?.isExample) {
      if (!inv.project?.path) E('inventory.project.path is required (relative to KeepUp, e.g. ../my-app)');
      else if (!fs.existsSync(path.resolve(ROOT, inv.project.path))) W(`project.path ${inv.project.path} not found from the KeepUp folder`);
    }
    if (!inv.fingerprint?.scannedAt) E('inventory.fingerprint.scannedAt is required');
    if (!('gitHead' in (inv.fingerprint || {}))) E('inventory.fingerprint.gitHead is required (use null for non-git projects)');

    const techIds = new Set();
    for (const t of inv.technologies || []) {
      if (!t.id || !t.name) E(`technology missing id/name: ${JSON.stringify(t)}`);
      if (techIds.has(t.id)) E(`duplicate technology id ${t.id}`);
      techIds.add(t.id);
    }
    if (!techIds.has('architecture')) W('no "architecture" technology entry; every app has architecture capabilities');

    const catalogIds = loadCatalogIds();
    for (const c of inv.capabilities || []) {
      const where = `capability ${c.id || '(no id)'}`;
      if (!c.id || !ID_RE.test(c.id)) E(`${where}: id must be lowercase dotted kebab-case`);
      if (capById.has(c.id)) E(`${where}: duplicate id`);
      capById.set(c.id, c);
      if (!c.title) E(`${where}: title required`);
      if (!TRACKS.includes(c.track)) E(`${where}: track must be ${TRACKS.join('|')}`);
      if (!LEVELS.includes(c.level)) E(`${where}: level must be ${LEVELS.join('|')}`);
      if (!RISKS.includes(c.risk)) E(`${where}: risk must be ${RISKS.join('|')}`);
      if (c.status && !CAP_STATUS.includes(c.status)) E(`${where}: status must be ${CAP_STATUS.join('|')}`);
      if (!techIds.has(c.technology)) E(`${where}: technology "${c.technology}" is not in technologies[]`);
      if (!c.description) E(`${where}: description required`);
      if (!c.whyItMatters) W(`${where}: whyItMatters is empty - this is what makes the lesson personal`);
      if (!Array.isArray(c.evidence) || !c.evidence.length) E(`${where}: needs at least one evidence entry`);
      else for (const ev of c.evidence) if (!ev.file) E(`${where}: evidence entry without file`);
      if (!Array.isArray(c.prerequisites)) E(`${where}: prerequisites must be an array`);
      if (c.catalogRef && !catalogIds.has(c.catalogRef)) W(`${where}: catalogRef "${c.catalogRef}" not found in catalog/`);
    }
    for (const c of inv.capabilities || []) {
      for (const p of c.prerequisites || []) if (!capById.has(p)) E(`capability ${c.id}: unknown prerequisite ${p}`);
    }
    const cyc = findCycle([...capById.values()].map((c) => [c.id, c.prerequisites || []]));
    if (cyc) E(`capability prerequisites form a cycle: ${cyc.join(' -> ')}`);

    const histIds = new Set();
    if (!Array.isArray(inv.history) || !inv.history.length) E('inventory.history needs at least the initial scan entry');
    for (const h of inv.history || []) {
      if (!h.id) E('history entry without id');
      if (histIds.has(h.id)) E(`duplicate history id ${h.id}`);
      histIds.add(h.id);
      for (const k of ['added', 'changed', 'removed']) for (const id of h[k] || []) if (!capById.has(id)) W(`history ${h.id}: ${k} lists unknown capability ${id}`);
    }
    const n = capById.size;
    info.push(`inventory: ${(inv.technologies || []).length} technologies, ${n} capabilities (${count(inv.capabilities, (c) => c.track === 'language')} language / ${count(inv.capabilities, (c) => c.track === 'architecture')} architecture, ${count(inv.capabilities, (c) => c.risk === 'high')} high-risk)`);
    if (n < 8) W(`only ${n} capabilities - a typical app needs 15-60`);
    if (n > 80) W(`${n} capabilities - consider merging trivia`);
  }

  // ---------------------------------------------------------------- course
  const exercises = [];
  if (course === undefined) {
    info.push('course.json not written yet (run keepup-build-course)');
  } else if (course) {
    if (course.schemaVersion !== 1) E('course.schemaVersion must be 1');
    if (course.project !== slug) E(`course.project must be "${slug}"`);
    if (inv && course.basedOn?.gitHead !== inv.fingerprint?.gitHead) W('course.basedOn.gitHead differs from inventory.fingerprint.gitHead - the dashboard will show "course outdated"');

    const lessons = course.lessons || [];
    const lessonById = new Map();
    for (const l of lessons) {
      if (!l.id || !ID_RE.test(l.id)) E(`lesson ${l.id}: id must be kebab-case`);
      if (lessonById.has(l.id)) E(`duplicate lesson id ${l.id}`);
      lessonById.set(l.id, l);
    }

    const trackIds = (course.tracks || []).map((t) => t.id);
    for (const req of ['mixed', 'language', 'architecture']) if (!trackIds.includes(req)) W(`track "${req}" is missing`);
    const inSequence = new Set();
    for (const t of course.tracks || []) {
      if (!Array.isArray(t.sequence) || !t.sequence.length) E(`track ${t.id}: sequence must be a non-empty array`);
      for (const id of t.sequence || []) {
        const l = lessonById.get(id);
        if (!l) E(`track ${t.id}: unknown lesson ${id}`);
        else {
          if (l.optional) E(`track ${t.id}: optional lesson ${id} must not be in a sequence (reach it via branches)`);
          if (l.retired) E(`track ${t.id}: retired lesson ${id} must not be in a sequence`);
          if (t.id !== 'mixed' && l.track !== t.id) W(`track ${t.id}: lesson ${id} has track "${l.track}"`);
        }
        inSequence.add(id);
      }
      if (new Set(t.sequence || []).size !== (t.sequence || []).length) E(`track ${t.id}: duplicate lessons in sequence`);
    }

    const branchTargets = new Set();
    const covered = new Set();
    for (const l of lessons) {
      const where = `lesson ${l.id}`;
      if (!l.title) E(`${where}: title required`);
      if (!TRACKS.includes(l.track)) E(`${where}: track must be ${TRACKS.join('|')}`);
      if (l.level && !LEVELS.includes(l.level)) E(`${where}: invalid level`);
      if (!Array.isArray(l.capabilities) || !l.capabilities.length) E(`${where}: capabilities must list at least one capability`);
      for (const c of l.capabilities || []) {
        if (inv && !capById.has(c)) E(`${where}: unknown capability ${c}`);
        if (!l.retired) covered.add(c);
      }
      for (const p of l.prerequisites || []) if (!lessonById.has(p)) E(`${where}: unknown prerequisite lesson ${p}`);
      if (!Array.isArray(l.sections) || !l.sections.length) E(`${where}: sections required`);
      if (l.estimatedMinutes && (l.estimatedMinutes < 3 || l.estimatedMinutes > 40)) W(`${where}: estimatedMinutes ${l.estimatedMinutes} is outside 3-40`);

      const actIds = new Set();
      let graded = 0;
      for (const [i, s] of (l.sections || []).entries()) {
        const sw = `${where} section ${i}`;
        if (!SECTION_TYPES.includes(s.type)) {
          E(`${sw}: unknown type ${s.type}`);
          continue;
        }
        if (s.type === 'markdown' && !s.markdown) E(`${sw}: markdown is empty`);
        if (s.type === 'callout' && !s.markdown) E(`${sw}: callout needs markdown`);
        if (s.type === 'code' && !s.code) E(`${sw}: code is empty`);
        if (s.type === 'visual') checkVisual(s.visual, sw, E, W);
        if (s.type === 'activity') {
          const a = s.activity || {};
          const aw = `${where} activity ${a.id}`;
          if (!a.id || !ID_RE.test(a.id)) E(`${sw}: activity id must be kebab-case`);
          if (actIds.has(a.id)) E(`${aw}: duplicate activity id in lesson`);
          actIds.add(a.id);
          if (!ACTIVITY_TYPES.includes(a.type)) {
            E(`${aw}: unknown type ${a.type}`);
            continue;
          }
          for (const c of a.capabilities || []) {
            if (inv && !capById.has(c)) E(`${aw}: unknown capability ${c}`);
            covered.add(c);
          }
          if (a.type !== 'playground' && (a.weight ?? 1) > 0) graded++;
          checkActivity(a, aw, E, W);
          if (a.type === 'code-exercise') exercises.push({ lesson: l.id, activity: a });
        }
      }
      if (!graded && !l.retired) W(`${where}: no graded activities`);

      for (const b of l.branches || []) {
        const bw = `${where} branch ${b.id || '(no id)'}`;
        if (!b.id) W(`${bw}: give branches an id`);
        if (!b.goto) E(`${bw}: goto required`);
        else if (b.goto.startsWith('$')) {
          if (!['$next', '$return', '$end'].includes(b.goto)) E(`${bw}: goto ${b.goto} must be $next, $return or $end`);
        } else if (!lessonById.has(b.goto)) E(`${bw}: goto unknown lesson ${b.goto}`);
        else branchTargets.add(b.goto);
        if (b.goto === l.id && !b.when?.attemptsAtLeast) W(`${bw}: branches back to itself without an attemptsAtLeast guard (possible loop)`);
        if (b.kind && !BRANCH_KINDS.includes(b.kind)) E(`${bw}: kind must be ${BRANCH_KINDS.join('|')}`);
        for (const k of Object.keys(b.when || {})) if (!WHEN_KEYS.includes(k)) E(`${bw}: unknown condition ${k}`);
        const w = b.when || {};
        for (const k of ['activityScoreBelow', 'activityScoreAtLeast']) if (w[k] && !actIds.has(w[k].activity)) E(`${bw}: ${k} refers to unknown activity ${w[k].activity}`);
        for (const k of ['masteryBelow', 'masteryAtLeast']) if (w[k] && inv && !capById.has(w[k].capability)) E(`${bw}: ${k} refers to unknown capability ${w[k].capability}`);
        if (b.kind === 'skip') {
          const seqs = (course.tracks || []).filter((t) => t.sequence?.includes(l.id));
          if (!seqs.some((t) => t.sequence.indexOf(b.goto) > t.sequence.indexOf(l.id))) W(`${bw}: skip target should be later in the same sequence`);
        }
      }
      if (l.next && !l.next.startsWith('$')) {
        if (!lessonById.has(l.next)) E(`${where}: next refers to unknown lesson ${l.next}`);
        else branchTargets.add(l.next);
      } else if (l.next && !['$next', '$return', '$end'].includes(l.next)) E(`${where}: next must be a lesson id, $next, $return or $end`);
      if (l.optional && l.next !== '$return' && l.next !== '$end' && !(l.next && lessonById.has(l.next))) W(`${where}: optional lessons usually end with "next": "$return"`);
    }

    for (const l of lessons) {
      if (l.optional && !l.retired && !branchTargets.has(l.id)) W(`lesson ${l.id} is optional but no branch reaches it`);
      if (!l.optional && !l.retired && !inSequence.has(l.id)) W(`lesson ${l.id} is not optional but is in no track sequence`);
    }
    if (inv) {
      for (const c of inv.capabilities || []) {
        if (c.status === 'removed' || covered.has(c.id)) continue;
        (c.risk === 'high' ? E : W)(`capability ${c.id} (${c.risk} risk) is not covered by any lesson`);
      }
    }
    const remediations = lessons.flatMap((l) => (l.branches || []).filter((b) => b.kind === 'remediate')).length;
    const deepens = lessons.flatMap((l) => (l.branches || []).filter((b) => b.kind === 'deepen')).length;
    if (!remediations) W('no remediate branches - the course is not adaptive for struggling learners');
    if (!deepens) W('no deepen branches - strong learners have nowhere to go');
    const minutes = lessons.filter((l) => !l.optional && !l.retired).reduce((s, l) => s + (l.estimatedMinutes || 10), 0);
    info.push(`course: ${lessons.length} lessons (${count(lessons, (l) => l.optional)} optional), ${remediations} remediate / ${deepens} deepen / ${lessons.flatMap((l) => l.branches || []).filter((b) => b.kind === 'skip').length} skip branches, ~${minutes} min core`);
  }

  return { errors, warnings, info, exercises };
}

function checkActivity(a, aw, E, W) {
  if (a.type !== 'playground' && !a.prompt) E(`${aw}: prompt required`);
  switch (a.type) {
    case 'multiple-choice': {
      const opts = a.options || [];
      if (opts.length < 2) E(`${aw}: needs at least 2 options`);
      if (!opts.some((o) => o.correct)) E(`${aw}: no option is marked correct`);
      if (new Set(opts.map((o) => o.id)).size !== opts.length) E(`${aw}: option ids must be unique`);
      if (opts.filter((o) => !o.correct && !o.feedback).length && !a.explanation) W(`${aw}: distractors without feedback and no explanation`);
      break;
    }
    case 'predict-output':
      if (!a.code) E(`${aw}: code required`);
      if (typeof a.answer !== 'string' || !a.answer) E(`${aw}: answer required (string)`);
      if (a.language && !RUN_LANGS.includes(a.language)) W(`${aw}: language ${a.language} cannot be run in the browser`);
      break;
    case 'code-exercise':
      if (!RUN_LANGS.includes(a.language)) E(`${aw}: language must be one of ${RUN_LANGS.join(', ')}`);
      if (typeof a.starter !== 'string') E(`${aw}: starter required`);
      if (!a.solution) E(`${aw}: solution required`);
      if (!Array.isArray(a.tests) || !a.tests.length) E(`${aw}: tests required`);
      for (const t of a.tests || []) if (!t.name || !t.code) E(`${aw}: every test needs name and code`);
      if ((a.tests || []).length > 8) W(`${aw}: ${a.tests.length} tests - keep it to 3-6`);
      if (a.language === 'css' && !a.fixture) W(`${aw}: css exercises should provide fixture HTML`);
      break;
    case 'ordering': {
      const ids = (a.items || []).map((i) => i.id);
      if (ids.length < 3) E(`${aw}: needs at least 3 items`);
      const co = a.correctOrder || [];
      if (co.length !== ids.length || !co.every((id) => ids.includes(id)) || new Set(co).size !== co.length) E(`${aw}: correctOrder must be a permutation of item ids`);
      break;
    }
    case 'free-response':
      if (!Array.isArray(a.rubric) || a.rubric.length < 2) E(`${aw}: rubric needs at least 2 points`);
      if (!a.modelAnswer) W(`${aw}: modelAnswer missing (used for self-assessment and grading)`);
      break;
    case 'playground':
      if (!RUN_LANGS.includes(a.language)) E(`${aw}: language must be one of ${RUN_LANGS.join(', ')}`);
      break;
  }
}

function checkVisual(v, where, E, W) {
  if (!v || !VISUAL_KINDS.includes(v.kind)) return E(`${where}: visual.kind must be ${VISUAL_KINDS.join('|')}`);
  if (v.kind === 'flow' || v.kind === 'concept-map') {
    const ids = new Set((v.nodes || []).map((n) => String(n.id)));
    if (!ids.size) E(`${where}: ${v.kind} needs nodes`);
    for (const e of v.edges || []) if (!ids.has(String(e.source)) || !ids.has(String(e.target))) E(`${where}: edge ${e.source}->${e.target} refers to an unknown node`);
    if (ids.size > 16) W(`${where}: ${ids.size} nodes - diagrams over ~12 nodes get hard to read`);
  }
  if (v.kind === 'sequence') {
    const actors = new Set(v.actors || []);
    if (!actors.size) E(`${where}: sequence needs actors`);
    for (const s of v.steps || []) if (!actors.has(s.from) || !actors.has(s.to)) E(`${where}: step "${s.label}" uses an unknown actor`);
  }
  if (v.kind === 'layers' && !(v.layers || []).length) E(`${where}: layers needs layers`);
  if (v.kind === 'comparison' && (!(v.columns || []).length || !(v.rows || []).length)) E(`${where}: comparison needs columns and rows`);
  if (v.kind === 'chart' && !v.spec) E(`${where}: chart needs a G2 spec`);
  if (v.kind === 'svg' && !/^\s*<svg[\s>]/i.test(v.svg || '')) E(`${where}: svg must start with <svg`);
}

function findCycle(edges) {
  const graph = new Map(edges);
  const state = new Map();
  const stack = [];
  const visit = (n) => {
    if (state.get(n) === 1) return [...stack.slice(stack.indexOf(n)), n];
    if (state.get(n) === 2) return null;
    state.set(n, 1);
    stack.push(n);
    for (const m of graph.get(n) || []) {
      if (!graph.has(m)) continue;
      const c = visit(m);
      if (c) return c;
    }
    stack.pop();
    state.set(n, 2);
    return null;
  };
  for (const n of graph.keys()) {
    const c = visit(n);
    if (c) return c;
  }
  return null;
}

const count = (arr, f) => (arr || []).filter(f).length;

// ---------------------------------------------------------------- exercise runner (JS / TS in Node)

function stripModules(code) {
  return String(code)
    .replace(/^\s*import\s[^;]*?from\s*['"][^'"]+['"];?[ \t]*$/gm, '')
    .replace(/^\s*import\s*['"][^'"]+['"];?[ \t]*$/gm, '')
    .replace(/export\s+default\s+(?=(async\s+)?(function|class)\b)/g, '')
    .replace(/^\s*export\s+default\s+[A-Za-z_$][\w$]*;?[ \t]*$/gm, '')
    .replace(/^(\s*)export\s+(?=(const|let|var|function|class|async|interface|type|enum)\b)/gm, '$1');
}

function stripTypes(code) {
  const mod = require('node:module');
  if (typeof mod.stripTypeScriptTypes !== 'function') return null;
  const emit = process.emitWarning;
  process.emitWarning = () => {}; // silence the "experimental feature" warning
  try {
    return mod.stripTypeScriptTypes(code, { mode: 'strip' });
  } finally {
    process.emitWarning = emit;
  }
}

const PY_HARNESS = `
import json, sys, traceback
src = json.loads(sys.stdin.read())
ns = {}
out = {"loadError": None, "results": []}
try:
    exec(compile(src["code"], "<exercise>", "exec"), ns)
except Exception as e:
    out["loadError"] = f"{type(e).__name__}: {e}"
for t in src["tests"]:
    try:
        exec(compile(t["code"], "<test>", "exec"), ns)
        out["results"].append({"name": t["name"], "passed": True})
    except Exception as e:
        out["results"].append({"name": t["name"], "passed": False, "error": f"{type(e).__name__}: {e}"})
print(json.dumps(out))
`;

function runPyExercise(code, tests) {
  const { spawnSync } = require('node:child_process');
  for (const bin of ['python3', 'python']) {
    const r = spawnSync(bin, ['-I', '-c', PY_HARNESS], { input: JSON.stringify({ code, tests }), encoding: 'utf8', timeout: 15000 });
    if (r.error && r.error.code === 'ENOENT') continue;
    if (r.status !== 0) return { loadError: (r.stderr || 'python failed').slice(0, 300), results: tests.map((t) => ({ name: t.name, passed: false })) };
    try {
      return JSON.parse(r.stdout.trim().split('\n').pop());
    } catch {
      return { loadError: 'could not parse python output', results: [] };
    }
  }
  return { skipped: 'python3 not found on PATH' };
}

async function runJsExercise(language, code, tests) {
  let src = stripModules(code);
  if (language === 'typescript' || language === 'ts') {
    src = stripTypes(src);
    if (src === null) return { skipped: 'TypeScript stripping needs Node >= 22.13' };
  }
  const fmt = (v) => {
    try {
      return typeof v === 'string' ? v : JSON.stringify(v);
    } catch {
      return String(v);
    }
  };
  const fail = (m, d) => {
    throw new Error(m || d);
  };
  const assert = (c, m) => c || fail(m, 'Assertion failed');
  assert.equal = (a, b, m) => a === b || fail(m, `Expected ${fmt(b)} but got ${fmt(a)}`);
  assert.deepEqual = (a, b, m) => JSON.stringify(a) === JSON.stringify(b) || fail(m, `Expected ${fmt(b)} but got ${fmt(a)}`);
  assert.includes = (h, n, m) => String(h).includes(n) || fail(m, `Expected ${fmt(h)} to include ${fmt(n)}`);
  assert.throws = (fn, m) => {
    try {
      fn();
    } catch {
      return;
    }
    fail(m, 'Expected the function to throw');
  };
  assert.rejects = async (fn, m) => {
    try {
      await fn();
    } catch {
      return;
    }
    fail(m, 'Expected the promise to reject');
  };
  const context = vm.createContext({ assert, tick: (ms) => new Promise((r) => setTimeout(r, ms || 0)), console: { log() {}, info() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Promise });
  const results = [];
  try {
    vm.runInContext(src, context, { timeout: 2000 });
  } catch (e) {
    return { loadError: e.message, results: tests.map((t) => ({ name: t.name, passed: false })) };
  }
  for (const t of tests) {
    try {
      const fn = vm.runInContext(`(async function () {\n${t.code}\n})`, context);
      await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('test timed out')), 3000))]);
      results.push({ name: t.name, passed: true });
    } catch (e) {
      results.push({ name: t.name, passed: false, error: e.message });
    }
  }
  return { results };
}

async function runExercises(exercises) {
  const lines = [];
  const errors = [];
  for (const { lesson, activity: a } of exercises) {
    const label = `${lesson}/${a.id} (${a.language})`;
    const isPy = a.language === 'python' || a.language === 'py';
    if (!isPy && !['javascript', 'typescript', 'ts'].includes(a.language)) {
      lines.push(`  -  ${label}: not run (needs a browser DOM; check by reading, then try it in the app)`);
      continue;
    }
    const run = (code) => (isPy ? runPyExercise(code, a.tests) : runJsExercise(a.language, code, a.tests));
    const sol = await run(a.solution);
    if (sol.skipped) {
      lines.push(`  -  ${label}: not run (${sol.skipped})`);
      continue;
    }
    const st = await run(a.starter);
    const solFails = sol.results.filter((r) => !r.passed);
    const stFails = st.results.filter((r) => !r.passed);
    if (sol.loadError) errors.push(`${label}: solution failed to load - ${sol.loadError}`);
    if (solFails.length) errors.push(`${label}: solution fails ${solFails.map((r) => `"${r.name}"${r.error ? ` (${r.error})` : ''}`).join(', ')}`);
    if (!stFails.length) errors.push(`${label}: starter passes every test - the exercise asks for nothing`);
    lines.push(`  ${solFails.length || !stFails.length ? '✗' : '✓'}  ${label}: solution ${sol.results.length - solFails.length}/${sol.results.length}, starter fails ${stFails.length}`);
  }
  return { lines, errors };
}

// ---------------------------------------------------------------- CLI

async function main() {
  const args = process.argv.slice(2);
  const runEx = args.includes('--run-exercises');
  const slugs = args.includes('--all')
    ? fs.readdirSync(WS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
    : args.filter((a) => !a.startsWith('--'));
  if (!slugs.length) {
    console.error('usage: node scripts/validate.js <slug> [--run-exercises] | --all');
    process.exit(2);
  }
  let failed = false;
  for (const slug of slugs) {
    const r = validateProject(slug);
    console.log(`\n${slug}`);
    for (const m of r.info) console.log(`  ·  ${m}`);
    if (runEx && r.exercises?.length) {
      const ex = await runExercises(r.exercises);
      console.log('  exercises:');
      for (const l of ex.lines) console.log('  ' + l);
      r.errors.push(...ex.errors);
    }
    for (const m of r.errors) console.log(`  ERROR    ${m}`);
    for (const m of r.warnings) console.log(`  warning  ${m}`);
    console.log(`  ${r.errors.length} error(s), ${r.warnings.length} warning(s)`);
    if (r.errors.length) failed = true;
  }
  process.exit(failed ? 1 : 0);
}

if (require.main === module) main();
module.exports = { validateProject, runJsExercise, findCycle };
