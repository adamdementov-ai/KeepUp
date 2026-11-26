#!/usr/bin/env node
/**
 * KeepUp local server.
 *
 * Zero dependencies. Serves the browser app from /web, exposes a small JSON API
 * over the files in /workspace, and (optionally) bridges grading/explanation
 * requests to the learner's own local coding-AI CLI.
 *
 * Security model (this runs on a developer's machine):
 *   - Binds to 127.0.0.1 only.
 *   - Rejects requests whose Host header is not localhost/127.0.0.1 (DNS-rebinding guard).
 *   - Every /api request must carry the per-launch token that is injected into
 *     index.html. Other websites open in the browser cannot read it, so they
 *     cannot trigger AI calls or write files (CSRF guard).
 *   - Project slugs and ids are validated; no user-supplied path ever reaches the fs.
 *
 * See docs/08-ai-bridge.md and docs/01-architecture.md.
 */
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { loadConfig } = require('./config');
const workspace = require('./workspace');
const aiBridge = require('./ai-bridge');

const ROOT = path.resolve(__dirname, '..');
const WEB_DIR = path.join(ROOT, 'web');
const config = loadConfig(ROOT);
const TOKEN = crypto.randomBytes(24).toString('hex');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body);
  const payload = isBuf || typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': isBuf || typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(payload);
}

function readBody(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error('Request body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function hostAllowed(req) {
  const host = String(req.headers.host || '').toLowerCase();
  return host === `127.0.0.1:${config.port}` || host === `localhost:${config.port}`;
}

function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath);
  if (rel === '/' || rel === '') rel = '/index.html';
  const filePath = path.normalize(path.join(WEB_DIR, rel));
  if (!filePath.startsWith(WEB_DIR + path.sep)) return send(res, 403, 'Forbidden');
  fs.readFile(filePath, (err, data) => {
    if (err) return send(res, 404, 'Not found');
    const ext = path.extname(filePath);
    if (rel === '/index.html') {
      data = Buffer.from(
        data.toString('utf8').replace('__KEEPUP_TOKEN__', TOKEN),
        'utf8'
      );
    }
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(data);
  });
}

// ---- API routing ---------------------------------------------------------

const routes = [];
function route(method, pattern, handler) {
  const keys = [];
  const re = new RegExp(
    '^' + pattern.replace(/:([a-zA-Z]+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '$'
  );
  routes.push({ method, re, keys, handler });
}

route('GET', '/api/health', async () => ({ ok: true, version: require('../package.json').version }));

route('GET', '/api/projects', async () => workspace.listProjects(config));

route('GET', '/api/projects/:slug', async ({ slug }) => workspace.getProjectBundle(config, slug));

route('GET', '/api/projects/:slug/status', async ({ slug }) => workspace.getStatus(config, slug));

route('GET', '/api/projects/:slug/progress', async ({ slug }) => workspace.readProgress(config, slug));

route('PUT', '/api/projects/:slug/progress', async ({ slug }, body) =>
  workspace.writeProgress(config, slug, body)
);

route('GET', '/api/ai/status', async () => aiBridge.status(config));

// Grade a free-response (or any rubric-based) answer.
route('POST', '/api/projects/:slug/ai/grade', async ({ slug }, body) =>
  aiBridge.request(config, slug, 'grade', body)
);

// Ask for an on-demand explanation (markdown + optional visual).
route('POST', '/api/projects/:slug/ai/explain', async ({ slug }, body) =>
  aiBridge.request(config, slug, 'explain', body)
);

// Poll a queued request (fallback mode: the learner's agent answers it via the keepup-grade skill).
route('GET', '/api/projects/:slug/queue/:id', async ({ slug, id }) =>
  workspace.readQueueItem(config, slug, id)
);

async function handleApi(req, res, urlPath) {
  if (req.headers['x-keepup-token'] !== TOKEN) {
    return send(res, 401, { error: 'Missing or invalid KeepUp token. Reload the page.' });
  }
  for (const r of routes) {
    if (r.method !== req.method) continue;
    const m = r.re.exec(urlPath);
    if (!m) continue;
    const params = {};
    r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
    try {
      const body = req.method === 'GET' ? {} : await readBody(req);
      const result = await r.handler(params, body);
      return send(res, 200, result);
    } catch (err) {
      const status = err.status || 500;
      if (status >= 500) console.error('[keepup]', err);
      return send(res, status, { error: err.message });
    }
  }
  return send(res, 404, { error: 'No such API route' });
}

const server = http.createServer((req, res) => {
  if (!hostAllowed(req)) return send(res, 421, 'KeepUp only answers on localhost.');
  const urlPath = new URL(req.url, 'http://localhost').pathname;
  if (urlPath.startsWith('/api/')) return handleApi(req, res, urlPath);
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
  return serveStatic(req, res, urlPath);
});

server.listen(config.port, '127.0.0.1', () => {
  const ai = aiBridge.status(config);
  console.log('');
  console.log('  KeepUp is running at  http://localhost:' + config.port);
  console.log('  Workspace:            ' + config.workspaceDir);
  console.log(
    '  Live AI:              ' +
      (ai.mode === 'cli'
        ? `${ai.provider} (via local CLI)`
        : 'queue mode - ask your coding AI to run the keepup-grade skill to answer queued requests')
  );
  console.log('');
});
