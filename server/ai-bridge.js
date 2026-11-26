'use strict';
/**
 * AI bridge: routes "live" AI work from the browser to the learner's own coding AI.
 *
 * KeepUp has no hosted backend and holds no API keys. When the browser needs AI
 * help while a lesson is open (grading a free-text answer, generating an extra
 * explanation), there are two ways to get it:
 *
 *   1. CLI mode - if a supported coding-AI CLI is installed (claude, codex, gemini),
 *      the server runs it non-interactively with a self-contained prompt and parses
 *      the JSON it prints. Usage counts against the learner's own subscription.
 *      The CLI runs in an empty temporary directory so it has no project files
 *      to touch; the prompt carries all the context it needs.
 *
 *   2. Queue mode - otherwise the request is written to
 *      workspace/<slug>/queue/pending/<id>.json. The learner tells their coding AI
 *      to run the keepup-grade skill, which answers every pending request into
 *      queue/done/<id>.json. The browser polls and picks up the answer.
 *
 * Full contract: docs/08-ai-bridge.md. Prompt text: server/prompts.js.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const workspace = require('./workspace');
const prompts = require('./prompts');

const ORDER = ['claude', 'codex', 'gemini'];
let detected = null;
let running = 0;
const MAX_CONCURRENT = 2;

function commandExists(bin) {
  const probe = process.platform === 'win32' ? 'where' : 'which';
  const r = spawnSync(probe, [bin], { stdio: 'ignore' });
  return r.status === 0;
}

function status(cfg) {
  const want = cfg.ai.provider;
  if (want === 'none') return { mode: 'queue', provider: null, reason: 'Live AI disabled in config.' };
  if (detected === null) {
    detected = {};
    for (const p of ORDER) detected[p] = commandExists(cfg.ai.commands[p]?.[0] || p);
  }
  if (want !== 'auto') {
    return detected[want]
      ? { mode: 'cli', provider: want }
      : { mode: 'queue', provider: null, reason: `Configured provider "${want}" was not found on PATH.` };
  }
  const found = ORDER.find((p) => detected[p]);
  return found
    ? { mode: 'cli', provider: found, available: ORDER.filter((p) => detected[p]) }
    : { mode: 'queue', provider: null, reason: 'No supported coding-AI CLI found on PATH.' };
}

function runCli(cfg, provider, promptText) {
  return new Promise((resolve, reject) => {
    const argvTemplate = cfg.ai.commands[provider];
    if (!Array.isArray(argvTemplate) || !argvTemplate.length) {
      return reject(new Error(`No command configured for ${provider}`));
    }
    const usesArg = argvTemplate.some((a) => a.includes('{prompt}'));
    const argv = argvTemplate.map((a) => a.split('{prompt}').join(promptText));
    // Empty scratch dir: the CLI gets no repository to read or modify.
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'keepup-ai-'));
    const child = spawn(argv[0], argv.slice(1), {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, KEEPUP_BRIDGE: '1' },
      shell: process.platform === 'win32',
    });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`${provider} timed out after ${cfg.ai.timeoutMs} ms`));
    }, cfg.ai.timeoutMs);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      fs.rm(cwd, { recursive: true, force: true }, () => {});
      if (code !== 0) return reject(new Error(`${provider} exited with ${code}: ${err.slice(0, 500)}`));
      resolve(out);
    });
    if (!usesArg) child.stdin.write(promptText);
    child.stdin.end();
  });
}

/** Pull the first JSON object out of model output (tolerates ```json fences and chatter). */
function extractJson(text) {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidates = [];
  if (fenced) candidates.push(fenced[1]);
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first !== -1 && last > first) candidates.push(text.slice(first, last + 1));
  for (const c of candidates) {
    try {
      return JSON.parse(c);
    } catch {
      /* try next */
    }
  }
  throw new Error('The AI response did not contain valid JSON.');
}

function findActivity(course, lessonId, activityId) {
  const lesson = course?.lessons?.find((l) => l.id === lessonId);
  if (!lesson) throw workspace.httpError(404, 'Unknown lesson');
  for (const s of lesson.sections || []) {
    if (s.type === 'activity' && s.activity?.id === activityId) return { lesson, activity: s.activity };
  }
  throw workspace.httpError(404, 'Unknown activity');
}

function buildRequest(cfg, slug, kind, body) {
  const inventory = workspace.readInventory(cfg, slug);
  const course = workspace.readCourse(cfg, slug);
  const id = `${kind}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const base = { id, kind, project: slug, createdAt: new Date().toISOString() };

  if (kind === 'grade') {
    const { lessonId, activityId, response } = body || {};
    if (typeof response !== 'string' || !response.trim()) throw workspace.httpError(400, 'response is required');
    if (response.length > 20000) throw workspace.httpError(400, 'response is too long');
    const { lesson, activity } = findActivity(course, lessonId, activityId);
    const capabilities = (activity.capabilities || lesson.capabilities || [])
      .map((cid) => inventory?.capabilities?.find((c) => c.id === cid))
      .filter(Boolean);
    const request = { ...base, lessonId, activityId, response, activity, capabilities, lessonTitle: lesson.title };
    return { request, prompt: prompts.grade(request, inventory) };
  }

  if (kind === 'explain') {
    const { capabilityId, question, lessonId } = body || {};
    if (question && (typeof question !== 'string' || question.length > 4000)) {
      throw workspace.httpError(400, 'question must be a string under 4000 chars');
    }
    const capability = inventory?.capabilities?.find((c) => c.id === capabilityId) || null;
    if (!capability && !question) throw workspace.httpError(400, 'capabilityId or question is required');
    const request = { ...base, capabilityId: capability?.id || null, lessonId: lessonId || null, question: question || null, capability };
    return { request, prompt: prompts.explain(request, inventory) };
  }

  throw workspace.httpError(400, 'Unknown request kind');
}

function validateResult(kind, result) {
  if (kind === 'grade') {
    const score = Number(result.score);
    if (!Number.isFinite(score)) throw new Error('Grade result is missing a numeric score.');
    result.score = Math.max(0, Math.min(1, score));
    result.feedback = String(result.feedback || '');
    result.missedPoints = Array.isArray(result.missedPoints) ? result.missedPoints.map(String) : [];
    result.strengths = Array.isArray(result.strengths) ? result.strengths.map(String) : [];
  } else if (kind === 'explain') {
    if (typeof result.markdown !== 'string') throw new Error('Explain result is missing markdown.');
    result.title = String(result.title || 'Explanation');
    if (result.visual && typeof result.visual !== 'object') delete result.visual;
  }
  return result;
}

async function request(cfg, slug, kind, body) {
  const { request: req, prompt } = buildRequest(cfg, slug, kind, body);
  const st = status(cfg);

  if (st.mode === 'cli' && running < MAX_CONCURRENT) {
    running++;
    try {
      const raw = await runCli(cfg, st.provider, prompt);
      const result = validateResult(kind, extractJson(raw));
      return { state: 'done', id: req.id, via: st.provider, result };
    } catch (e) {
      console.warn(`[keepup] ${st.provider} failed, falling back to queue:`, e.message);
      workspace.enqueue(cfg, slug, { ...req, prompt, cliError: e.message });
      return { state: 'pending', id: req.id, via: 'queue', warning: e.message };
    } finally {
      running--;
    }
  }

  workspace.enqueue(cfg, slug, { ...req, prompt });
  return { state: 'pending', id: req.id, via: 'queue', reason: st.reason || 'CLI busy' };
}

module.exports = { status, request, extractJson, validateResult };
