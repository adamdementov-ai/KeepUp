/**
 * Visual renderers for lesson sections and AI explanations.
 * Spec reference for authors (and the coding AI): docs/05-visuals.md
 *
 * Kinds:
 *   flow         directed graph (AntV G6, dagre layout)     - request flows, data flow, deploy pipelines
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

// ---- AntV G6 graphs --------------------------------------------------------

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
