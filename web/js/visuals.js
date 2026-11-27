/**
 * Visual renderers for lesson sections and AI explanations.
 * Spec reference for authors (and the coding AI): docs/05-visuals.md
 *
 * Kinds:
 *   flow         layered directed graph (built-in, offline) - request flows, data flow, deploy pipelines
 *   concept-map  undirected/radial graph (AntV G6)           - how concepts relate
 *   sequence     sequence diagram (built-in SVG)             - who calls whom, in order
 *   layers       stacked layers (built-in HTML)              - architecture tiers
 *   comparison   table (built-in HTML)                       - X vs Y trade-offs
 *   chart        any AntV G2 v5 spec                         - numbers, trends, distributions
 *   svg          raw SVG, sanitized                          - anything else
 */
import { h, escapeHtml, md } from './markdown.js';

const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const isDark = () => cssVar('color-scheme') === 'dark';

const GROUP_COLORS = ['#5b8ff9', '#61ddaa', '#f6bd16', '#7262fd', '#78d3f8', '#9661bc', '#f6903d', '#008685', '#f08bb4'];

export function renderVisual(spec) {
  const wrap = h('figure', { class: 'visual', style: { margin: 0 } });
  if (spec?.title) wrap.append(h('div', { class: 'visual-title' }, spec.title));
  const body = h('div');
  wrap.append(body);
  if (spec?.caption) wrap.append(h('figcaption', { class: 'visual-caption', html: md(spec.caption) }));

  try {
    switch (spec?.kind) {
      case 'flow':
        body.append(responsiveFlow(spec));
        break;
      case 'concept-map':
        renderGraph(body, spec);
        break;
      case 'sequence':
        body.append(renderSequence(spec));
        break;
      case 'layers':
        body.append(renderLayers(spec));
        break;
      case 'comparison':
        body.append(renderComparison(spec));
        break;
      case 'chart':
        renderChart(body, spec);
        break;
      case 'svg':
        body.innerHTML = window.DOMPurify
          ? window.DOMPurify.sanitize(spec.svg || '', { USE_PROFILES: { svg: true, svgFilters: true } })
          : '';
        break;
      default:
        body.append(h('div', { class: 'visual-fallback' }, `Unknown visual kind "${spec?.kind}".`));
    }
  } catch (e) {
    body.append(h('div', { class: 'visual-fallback' }, `Could not render visual: ${e.message}`));
  }
  return wrap;
}

// ---- flow: built-in layered layout -----------------------------------------------
// Full-size cards in rank columns (LR) or rows (TB), joined by SVG arrows with labels.
// Deterministic, readable at any zoom, follows the theme, and needs no CDN library.

const FLOW_GROUPS = 7;

export function layoutFlow(spec) {
  const nodes = (spec.nodes || []).map((n) => ({ id: String(n.id), label: n.label || String(n.id), group: n.group || 'default' }));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edges = (spec.edges || []).filter((e) => byId.has(String(e.source)) && byId.has(String(e.target))).map((e) => ({ from: String(e.source), to: String(e.target), label: e.label || '' }));
  const out = new Map(nodes.map((n) => [n.id, []]));
  const indeg = new Map(nodes.map((n) => [n.id, 0]));
  for (const e of edges) out.get(e.from).push(e.to), indeg.set(e.to, indeg.get(e.to) + 1);
  // Longest-path ranks over a DAG (edges that close a cycle are treated as back edges).
  const rank = new Map();
  const order = [];
  const deg = new Map(indeg);
  const queue = nodes.filter((n) => deg.get(n.id) === 0).map((n) => n.id);
  while (queue.length) {
    const id = queue.shift();
    order.push(id);
    for (const t of out.get(id)) {
      deg.set(t, deg.get(t) - 1);
      if (deg.get(t) === 0) queue.push(t);
    }
  }
  for (const n of nodes) if (!order.includes(n.id)) order.push(n.id); // cycle members
  for (const id of order) rank.set(id, rank.get(id) ?? 0);
  for (const id of order) for (const t of out.get(id)) if (order.indexOf(t) > order.indexOf(id)) rank.set(t, Math.max(rank.get(t) ?? 0, rank.get(id) + 1));
  // Pull pure sources right, next to the first thing they feed (e.g. a cron job beside the server it queries).
  for (const id of order) {
    if (indeg.get(id) === 0 && out.get(id).length) rank.set(id, Math.max(rank.get(id), Math.min(...out.get(id).map((t) => rank.get(t))) - 1));
  }
  const ranks = [];
  for (const n of nodes) (ranks[rank.get(n.id)] ||= []).push(n);
  // Order within a rank by the average position of predecessors (reduces crossings).
  const posIn = new Map();
  ranks.forEach((col, r) => {
    if (r > 0) {
      const pred = (id) => edges.filter((e) => e.to === id && posIn.has(e.from)).map((e) => posIn.get(e.from));
      col.sort((a, b) => avg(pred(a.id), Infinity) - avg(pred(b.id), Infinity));
    }
    col.forEach((n, i) => posIn.set(n.id, i));
  });
  return { nodes, edges, ranks, rank };
}
const avg = (xs, d) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : d);

/**
 * Use the author's direction when it fits the available width; otherwise flip LR <-> TB so
 * the whole diagram stays visible instead of hiding half of it behind a sideways scroll.
 */
function responsiveFlow(spec) {
  const holder = h('div', { class: 'flow-holder' });
  let lastWidth = -1;
  const draw = () => {
    const avail = holder.clientWidth || 800;
    if (Math.abs(avail - lastWidth) < 8) return;
    lastWidth = avail;
    const preferred = spec.direction || 'LR';
    const vertical = preferred === 'TB' || preferred === 'BT';
    let out = renderFlow({ ...spec, direction: preferred });
    if (!vertical && out.naturalWidth > avail) out = renderFlow({ ...spec, direction: 'TB' });
    if (out.naturalWidth > avail) out = renderFlow({ ...spec, direction: 'TB' }, avail);
    holder.replaceChildren(out);
  };
  if (typeof ResizeObserver === 'function') new ResizeObserver(draw).observe(holder);
  requestAnimationFrame(draw);
  return holder;
}

function renderFlow(spec, fitWidth) {
  const { nodes, edges, ranks } = layoutFlow(spec);
  const vertical = spec.direction === 'TB' || spec.direction === 'BT';
  const maxPer = Math.max(1, ...ranks.map((c) => (c ? c.length : 0)));
  const GAP = fitWidth ? 16 : 28, PAD = fitWidth ? 4 : 16;
  // Narrow screens: shrink cards so a top-to-bottom diagram fits instead of scrolling.
  const W = fitWidth && vertical ? Math.max(112, Math.min(168, Math.floor((fitWidth - PAD * 2 - (maxPer - 1) * GAP) / maxPer))) : 168;
  const H = W < 150 ? 64 : 56, RANKGAP = vertical ? 96 : 144;
  const groups = [...new Set(nodes.map((n) => n.group))];
  const cross = maxPer * (vertical ? W : H) + (maxPer - 1) * GAP;
  const pos = new Map();
  ranks.forEach((col, r) => {
    if (!col) return;
    const span = col.length * (vertical ? W : H) + (col.length - 1) * GAP;
    const start = PAD + (cross - span) / 2;
    col.forEach((n, i) => {
      const a = PAD + r * ((vertical ? H : W) + RANKGAP);
      const b = start + i * ((vertical ? W : H) + GAP);
      pos.set(n.id, vertical ? { x: b, y: a } : { x: a, y: b });
    });
  });
  const nRanks = ranks.length;
  const width = vertical ? cross + PAD * 2 : PAD * 2 + nRanks * W + (nRanks - 1) * RANKGAP;
  const height = vertical ? PAD * 2 + nRanks * H + (nRanks - 1) * RANKGAP : cross + PAD * 2;

  const graph = h('div', { class: 'flow', style: { width: `${width}px`, height: `${height}px` }, role: 'img', 'aria-label': flowDescription(spec, nodes, edges) });
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ class: 'flow-edges', width, height, viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  const mid = `flow-arrow-${Math.random().toString(36).slice(2, 8)}`;
  svg.innerHTML = `<defs><marker id="${mid}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" style="fill:var(--edge)"/></marker></defs>`;
  graph.append(svg);
  const labels = [];
  const placed = [];
  for (const e of edges) {
    const a = pos.get(e.from), b = pos.get(e.to);
    let d, lx, ly;
    if (vertical) {
      const x1 = a.x + W / 2, y1 = a.y + H, x2 = b.x + W / 2, y2 = b.y - 2;
      const dy = Math.max(24, (y2 - y1) / 2);
      d = `M ${x1} ${y1} C ${x1} ${y1 + dy}, ${x2} ${y2 - dy}, ${x2} ${y2}`;
      lx = (x1 + x2) / 2 + 8; ly = (y1 + y2) / 2 - 8;
    } else if (b.x > a.x) {
      const x1 = a.x + W, y1 = a.y + H / 2, x2 = b.x - 2, y2 = b.y + H / 2;
      const dx = Math.max(30, (x2 - x1) / 2);
      d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
      lx = (x1 + x2) / 2; ly = (y1 + y2) / 2 - 18;
    } else {
      // back edge: loop under the cards
      const x1 = a.x + W / 2, y1 = a.y + H, x2 = b.x + W / 2, y2 = b.y + H + 2;
      const low = Math.max(y1, y2) + 34;
      d = `M ${x1} ${y1} C ${x1} ${low}, ${x2} ${low}, ${x2} ${y2}`;
      lx = (x1 + x2) / 2; ly = low - 6;
    }
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    p.setAttribute('class', 'flow-edge');
    p.setAttribute('marker-end', `url(#${mid})`);
    svg.append(p);
    if (e.label) placed.push({ text: e.label, x: lx, y: ly, w: Math.min(136, e.label.length * 7 + 10) });
  }
  // Nudge labels apart when two would overlap (labels are centred on x).
  placed.sort((p, q) => p.y - q.y || p.x - q.x);
  for (let i = 0; i < placed.length; i++) {
    for (let j = 0; j < i; j++) {
      const p = placed[i], q = placed[j];
      if (Math.abs(p.x - q.x) < (p.w + q.w) / 2 + 6 && Math.abs(p.y - q.y) < 18) {
        p.y = q.y + 18;
        j = -1; // re-check against everything placed so far
      }
    }
  }
  for (const l of placed) labels.push(h('span', { class: 'flow-label', style: { left: `${l.x}px`, top: `${l.y}px` } }, l.text));
  for (const n of nodes) {
    const p = pos.get(n.id);
    graph.append(h('div', { class: `flow-node g${groups.indexOf(n.group) % FLOW_GROUPS}`, style: { left: `${p.x}px`, top: `${p.y}px`, width: `${W}px`, height: `${H}px` }, title: n.label, 'data-node': n.id }, h('span', {}, n.label)));
  }
  for (const l of labels) graph.append(l);
  const legend = groups.length > 1 && groups.some((g) => g !== 'default') ? h('div', { class: 'flow-legend', 'aria-hidden': 'true' }, groups.map((g, i) => h('span', {}, h('i', { class: `g${i % FLOW_GROUPS}` }), g))) : null;
  const el = h('div', {}, h('div', { class: 'flow-scroll', tabindex: '0', role: 'region', 'aria-label': `${spec.title || 'Diagram'} (scrollable)` }, graph), legend);
  el.naturalWidth = width;
  return el;
}

function flowDescription(spec, nodes, edges) {
  const name = new Map(nodes.map((n) => [n.id, n.label]));
  return `${spec.title || 'Diagram'}: ${edges.map((e) => `${name.get(e.from)} to ${name.get(e.to)}${e.label ? ` (${e.label})` : ''}`).join('; ')}.`;
}

// ---- AntV G6 graphs (concept maps) -------------------------------------------

function whenLib(name, cb, el, fallback) {
  let tries = 0;
  const go = () => {
    if (window[name]) return cb();
    if (++tries > 50) {
      el.replaceChildren(fallback());
      return;
    }
    setTimeout(go, 100);
  };
  go();
}

function graphFallback(spec) {
  const labels = Object.fromEntries((spec.nodes || []).map((n) => [n.id, n.label || n.id]));
  return h(
    'div',
    { class: 'visual-fallback' },
    h('p', {}, 'Diagram library unavailable (offline?). Connections:'),
    h('ul', {}, (spec.edges || []).map((e) => h('li', {}, `${labels[e.source] || e.source} → ${labels[e.target] || e.target}${e.label ? ` (${e.label})` : ''}`)))
  );
}

function renderGraph(body, spec) {
  const height = spec.height || Math.min(520, Math.max(240, (spec.nodes?.length || 4) * 46));
  const canvas = h('div', { class: 'visual-canvas', style: { height: height + 'px' } });
  body.append(canvas);
  whenLib('G6', () => drawGraph(canvas, spec), canvas, () => graphFallback(spec));
}

function drawGraph(container, spec) {
  const groups = [...new Set((spec.nodes || []).map((n) => n.group || 'default'))];
  const colorOf = (g) => GROUP_COLORS[groups.indexOf(g || 'default') % GROUP_COLORS.length];
  const text = cssVar('--text');
  const muted = cssVar('--muted');
  const surface = cssVar('--surface');
  const isFlow = spec.kind === 'flow';
  const layout = isFlow
    ? { type: 'antv-dagre', rankdir: spec.direction || 'LR', nodesep: 18, ranksep: 46 }
    : { type: spec.layout || 'radial', unitRadius: 110, linkDistance: 140, preventOverlap: true, nodeSize: 60 };

  const graph = new window.G6.Graph({
    container,
    autoFit: 'view',
    padding: 16,
    data: {
      nodes: (spec.nodes || []).map((n) => ({ id: String(n.id), data: { label: n.label || n.id, group: n.group, note: n.note } })),
      edges: (spec.edges || []).map((e, i) => ({
        id: `e${i}`,
        source: String(e.source),
        target: String(e.target),
        data: { label: e.label || '' },
      })),
    },
    node: {
      type: isFlow ? 'rect' : 'circle',
      style: {
        size: isFlow ? (d) => [Math.max(90, String(d.data.label).length * 7.5 + 24), 34] : 26,
        radius: 6,
        fill: (d) => (isFlow ? surface : colorOf(d.data.group)),
        stroke: (d) => colorOf(d.data.group),
        lineWidth: 2,
        labelText: (d) => d.data.label,
        labelPlacement: isFlow ? 'center' : 'bottom',
        labelFill: text,
        labelFontSize: 12,
        labelMaxWidth: 200,
      },
    },
    edge: {
      type: isFlow ? (['TB', 'BT'].includes(spec.direction) ? 'cubic-vertical' : 'cubic-horizontal') : 'line',
      style: {
        stroke: muted,
        lineWidth: 1.4,
        endArrow: isFlow || spec.directed,
        labelText: (d) => d.data.label,
        labelFill: muted,
        labelFontSize: 11,
        labelBackground: true,
        labelBackgroundFill: surface,
        labelBackgroundOpacity: 0.9,
      },
    },
    layout,
    behaviors: ['drag-canvas', 'zoom-canvas', 'drag-element'],
  });
  graph
    .render()
    .then(() => {
      // autoFit shrinks wide graphs until labels are unreadable; keep a floor and let people pan.
      const MIN_ZOOM = 0.7;
      if (graph.getZoom() < MIN_ZOOM) {
        graph.zoomTo(MIN_ZOOM, false);
        graph.fitCenter(false);
        container.title = 'Drag to pan, scroll to zoom';
      }
    })
    .catch((e) => container.replaceChildren(h('div', { class: 'visual-fallback' }, e.message)));
}

// ---- AntV G2 charts -------------------------------------------------------

function renderChart(body, spec) {
  const canvas = h('div', { class: 'visual-canvas', style: { height: (spec.height || 300) + 'px', overflow: 'hidden' } });
  body.append(canvas);
  whenLib(
    'G2',
    () => {
      const chart = new window.G2.Chart({ container: canvas, autoFit: true, height: spec.height || 300 });
      chart.options({ theme: isDark() ? 'classicDark' : 'classic', ...(spec.spec || {}) });
      chart.render();
    },
    canvas,
    () => h('pre', {}, JSON.stringify(spec.spec?.data ?? spec.spec, null, 2))
  );
}

// ---- Built-in renderers (no library needed) -------------------------------

function renderSequence(spec) {
  const actors = spec.actors || [];
  const steps = spec.steps || [];
  const colW = 170;
  const top = 46;
  const rowH = 38;
  const width = Math.max(320, actors.length * colW);
  const height = top + steps.length * rowH + 30;
  const x = (name) => actors.indexOf(name) * colW + colW / 2;
  const parts = [];
  parts.push(`<defs><marker id="seq-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="currentColor"/></marker></defs>`);
  actors.forEach((a) => {
    const cx = x(a);
    parts.push(`<g class="actor"><rect x="${cx - 70}" y="6" width="140" height="28" rx="6"/><text x="${cx}" y="25" text-anchor="middle">${escapeHtml(a)}</text></g>`);
    parts.push(`<line class="lifeline" x1="${cx}" y1="34" x2="${cx}" y2="${height - 6}"/>`);
  });
  steps.forEach((s, i) => {
    const y = top + i * rowH + 18;
    const x1 = x(s.from);
    const x2 = x(s.to);
    const dash = s.reply ? ' stroke-dasharray="5 4"' : '';
    if (x1 === x2) {
      parts.push(`<path class="msg" d="M${x1},${y - 8} h36 v16 h-34" marker-end="url(#seq-arrow)"${dash} style="color:var(--muted)"/>`);
      parts.push(`<text class="msg-label" x="${x1 + 42}" y="${y + 4}">${i + 1}. ${escapeHtml(s.label)}</text>`);
    } else {
      parts.push(`<line class="msg" x1="${x1}" y1="${y}" x2="${x2 + (x2 > x1 ? -3 : 3)}" y2="${y}" marker-end="url(#seq-arrow)"${dash} style="color:var(--muted)"/>`);
      parts.push(`<text class="msg-label" x="${(x1 + x2) / 2}" y="${y - 6}" text-anchor="middle">${i + 1}. ${escapeHtml(s.label)}</text>`);
    }
  });
  const wrap = h('div', { style: { overflowX: 'auto' } });
  wrap.innerHTML = `<svg class="seq-svg" viewBox="0 0 ${width} ${height}" style="min-width:${Math.min(width, 640)}px" role="img" aria-label="${escapeHtml(spec.title || 'Sequence diagram')}">${parts.join('')}</svg>`;
  return wrap;
}

function renderLayers(spec) {
  return h(
    'div',
    { class: 'layers' },
    (spec.layers || []).map((l) =>
      h(
        'div',
        { class: 'layer', style: l.highlight ? { borderColor: 'var(--accent)', borderWidth: '2px' } : {} },
        h('div', { class: 'layer-title' }, l.title),
        l.note ? h('div', { class: 'small muted' }, l.note) : null,
        h('div', { class: 'layer-items' }, (l.items || []).map((it) => h('span', {}, it)))
      )
    )
  );
}

function renderComparison(spec) {
  const cols = spec.columns || [];
  return h(
    'div',
    { class: 'prose' },
    h(
      'table',
      {},
      h('thead', {}, h('tr', {}, h('th', {}, spec.rowHeader || ''), cols.map((c) => h('th', {}, c)))),
      h(
        'tbody',
        {},
        (spec.rows || []).map((r) => h('tr', {}, h('th', {}, r.label), (r.values || []).map((v) => h('td', { html: md(String(v)) }))))
      )
    )
  );
}
