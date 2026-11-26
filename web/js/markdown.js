// Markdown rendering. All course content is AI-generated, so everything is sanitized.
export function md(text) {
  const raw = window.marked ? window.marked.parse(String(text ?? ''), { gfm: true, breaks: false }) : escapeHtml(text);
  return window.DOMPurify ? window.DOMPurify.sanitize(raw) : escapeHtml(text);
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/** Tiny hyperscript helper: h('div', {class: 'x', onclick}, child, 'text') */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function toast(msg, ms = 2600) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), ms);
}

// DOM append()/replaceChildren() turn null into the text "null". These skip empty children.
const clean = (kids) => kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false);
export function put(el, ...kids) {
  el.append(...clean(kids));
  return el;
}
export function swap(el, ...kids) {
  el.replaceChildren(...clean(kids));
  return el;
}
