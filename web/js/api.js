// Thin client for the local KeepUp server. Every call carries the per-launch token.
const TOKEN = document.querySelector('meta[name="keepup-token"]')?.content || '';

async function call(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-KeepUp-Token': TOKEN },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `${method} ${url} failed (${res.status})`);
  return data;
}

const enc = encodeURIComponent;

export const api = {
  projects: () => call('GET', '/api/projects'),
  project: (slug) => call('GET', `/api/projects/${enc(slug)}`),
  status: (slug) => call('GET', `/api/projects/${enc(slug)}/status`),
  saveProgress: (slug, progress) => call('PUT', `/api/projects/${enc(slug)}/progress`, progress),
  aiStatus: () => call('GET', '/api/ai/status'),
  grade: (slug, body) => call('POST', `/api/projects/${enc(slug)}/ai/grade`, body),
  explain: (slug, body) => call('POST', `/api/projects/${enc(slug)}/ai/explain`, body),
  queueItem: (slug, id) => call('GET', `/api/projects/${enc(slug)}/queue/${enc(id)}`),
};

/**
 * Resolve an AI request: CLI mode returns immediately; queue mode is polled until the
 * learner's coding AI answers it (keepup-grade skill). onPending lets the UI show instructions.
 */
export async function resolveAi(slug, initial, { onPending, signal, intervalMs = 3000 } = {}) {
  if (initial.state === 'done') return initial.result;
  onPending?.(initial);
  for (;;) {
    if (signal?.aborted) throw new Error('cancelled');
    await new Promise((r) => setTimeout(r, intervalMs));
    const item = await api.queueItem(slug, initial.id);
    if (item.state === 'done') {
      if (item.error) throw new Error(item.error);
      return item.result;
    }
  }
}
