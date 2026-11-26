// Integration tests for the local server: security guards, progress, AI bridge (fake CLI) and queue fallback.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const SLUG = 'example-waitlist';
const PROGRESS = path.join(ROOT, 'workspace', SLUG, 'progress.json');
const QUEUE = path.join(ROOT, 'workspace', SLUG, 'queue');

async function startServer(port, env) {
  const child = spawn(process.execPath, ['server/server.js'], { cwd: ROOT, env: { ...process.env, KEEPUP_PORT: String(port), ...env }, stdio: 'pipe' });
  for (let i = 0; i < 50; i++) {
    try {
      const html = await (await fetch(`http://127.0.0.1:${port}/`)).text();
      const token = /name="keepup-token" content="([0-9a-f]+)"/.exec(html)[1];
      const api = async (method, url, body) => {
        const res = await fetch(`http://127.0.0.1:${port}${url}`, { method, headers: { 'X-KeepUp-Token': token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
        return { status: res.status, body: await res.json() };
      };
      return { child, api, token };
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  child.kill();
  throw new Error('server did not start');
}

function backup(file) {
  const had = fs.existsSync(file);
  const data = had ? fs.readFileSync(file) : null;
  return () => (had ? fs.writeFileSync(file, data) : fs.rmSync(file, { force: true }));
}

test('security guards: token required, foreign Host rejected, bad slugs rejected', async (t) => {
  const { child, api } = await startServer(4561, { KEEPUP_AI_PROVIDER: 'none' });
  t.after(() => child.kill());
  assert.equal((await fetch('http://127.0.0.1:4561/api/projects')).status, 401);
  // fetch() ignores a custom Host header, so use http.request for the DNS-rebinding case.
  const status = await new Promise((resolve, reject) => {
    require('node:http').get({ host: '127.0.0.1', port: 4561, path: '/api/projects', headers: { Host: 'evil.example:4561' } }, (res) => resolve(res.statusCode)).on('error', reject);
  });
  assert.equal(status, 421);
  assert.equal((await api('GET', '/api/projects/..%2F..%2Fetc')).status, 400);
  const list = await api('GET', '/api/projects');
  assert.ok(list.body.projects.some((p) => p.slug === SLUG));
});

test('progress round-trips and is validated', async (t) => {
  const restore = backup(PROGRESS);
  const { child, api } = await startServer(4562, { KEEPUP_AI_PROVIDER: 'none' });
  t.after(() => (child.kill(), restore()));
  assert.equal((await api('PUT', `/api/projects/${SLUG}/progress`, { nope: 1 })).status, 400);
  assert.equal((await api('PUT', `/api/projects/${SLUG}/progress`, { schemaVersion: 1, lessons: { x: 1 } })).status, 200);
  const bundle = await api('GET', `/api/projects/${SLUG}`);
  assert.deepEqual(bundle.body.progress.lessons, { x: 1 });
});

test('queue mode: grade request is queued, and a done file resolves it', async (t) => {
  const { child, api } = await startServer(4563, { KEEPUP_AI_PROVIDER: 'none' });
  t.after(() => (child.kill(), fs.rmSync(QUEUE, { recursive: true, force: true })));
  const r = await api('POST', `/api/projects/${SLUG}/ai/grade`, { lessonId: 'arch-secrets', activityId: 'secret-plan', response: 'Rotate the credentials first, then update Secret Manager.' });
  assert.equal(r.body.state, 'pending');
  const pending = JSON.parse(fs.readFileSync(path.join(QUEUE, 'pending', r.body.id + '.json'), 'utf8'));
  assert.match(pending.prompt, /LEARNER_ANSWER/);
  assert.equal((await api('GET', `/api/projects/${SLUG}/queue/${r.body.id}`)).body.state, 'pending');
  fs.mkdirSync(path.join(QUEUE, 'done'), { recursive: true });
  fs.writeFileSync(path.join(QUEUE, 'done', r.body.id + '.json'), JSON.stringify({ id: r.body.id, result: { score: 0.5, feedback: 'ok' } }));
  const done = await api('GET', `/api/projects/${SLUG}/queue/${r.body.id}`);
  assert.equal(done.body.state, 'done');
  assert.equal(done.body.result.score, 0.5);
});

test('CLI mode: the configured coding-AI CLI is called and its JSON parsed', async (t) => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'keepup-fakecli-'));
  const fake = path.join(bin, 'claude');
  fs.writeFileSync(fake, `#!/bin/sh\ncat > /dev/null\necho 'Here you go:'\necho '\`\`\`json'\necho '{"score": 1.7, "verdict": "excellent", "feedback": "Great."}'\necho '\`\`\`'\n`);
  fs.chmodSync(fake, 0o755);
  const { child, api } = await startServer(4564, { KEEPUP_AI_PROVIDER: 'claude', PATH: `${bin}${path.delimiter}${process.env.PATH}` });
  t.after(() => (child.kill(), fs.rmSync(bin, { recursive: true, force: true })));
  assert.equal((await api('GET', '/api/ai/status')).body.mode, 'cli');
  const r = await api('POST', `/api/projects/${SLUG}/ai/grade`, { lessonId: 'arch-secrets', activityId: 'secret-plan', response: 'Rotate the credentials first, then update Secret Manager.' });
  assert.equal(r.body.state, 'done');
  assert.equal(r.body.via, 'claude');
  assert.equal(r.body.result.score, 1, 'score is clamped to 0..1');
});
