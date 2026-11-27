/**
 * Skill tree and learning path renderers (docs/10-ui-design.md#visibility).
 *
 * Both are laid out deterministically (no physics) so cards stay full-size and readable:
 *   skill tree:    lanes = tracks (language, architecture), columns = prerequisite depth
 *   learning path: row 1 = the track's sequence (spine), row 2 = optional lessons reached by branches
 * Edges are SVG curves drawn under absolutely positioned card links. Hover or focus a card to
 * highlight what it depends on and what depends on it.
 */
import { h, put } from './markdown.js';
import * as A from './adaptive.js';

const SVGNS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

function curve(x1, y1, x2, y2) {
  const dx = Math.max(40, Math.abs(x2 - x1) / 2);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

function vcurve(x1, y1, x2, y2) {
  const dy = Math.max(30, Math.abs(y2 - y1) / 2);
  return `M ${x1} ${y1} C ${x1} ${y1 + dy}, ${x2} ${y2 - dy}, ${x2} ${y2}`;
}

function arc(x1, y1, x2, y2, lift) {
  const top = Math.min(y1, y2) - lift;
  return `M ${x1} ${y1} C ${x1} ${top}, ${x2} ${top}, ${x2} ${y2}`;
}

function arrowDefs(svg) {
  const defs = svgEl('defs', {});
  for (const [id, color] of [
    ['arrow', 'var(--edge)'],
    ['arrow-remediate', 'var(--bad)'],
    ['arrow-deepen', 'var(--arch)'],
    ['arrow-skip', 'var(--lang)'],
    ['arrow-return', 'var(--good)'],
    ['arrow-hl', 'var(--text)'],
  ]) {
    const m = svgEl('marker', { id: `kg-${id}`, viewBox: '0 0 10 10', refX: '9', refY: '5', markerWidth: '7', markerHeight: '7', orient: 'auto-start-reverse' });
    m.append(svgEl('path', { d: 'M0,0 L10,5 L0,10 z', style: `fill:${color}` }));
    defs.append(m);
  }
  svg.append(defs);
}

/** Wire hover/focus highlighting over a rendered graph. */
function interactive(graphEl, nodes, edges) {
  const up = new Map(); // id -> ids it depends on
  const down = new Map();
  for (const e of edges) {
    (up.get(e.to) || up.set(e.to, []).get(e.to)).push(e.from);
    (down.get(e.from) || down.set(e.from, []).get(e.from)).push(e.to);
  }
  const walk = (start, map) => {
    const seen = new Set();
    const stack = [start];
    while (stack.length) for (const n of map.get(stack.pop()) || []) if (!seen.has(n)) seen.add(n), stack.push(n);
    return seen;
  };
  const clear = () => {
    graphEl.classList.remove('focus');
    graphEl.querySelectorAll('.hl, .hl-self').forEach((el) => el.classList.remove('hl', 'hl-self'));
    graphEl.querySelectorAll('path.edge.hl').forEach((p) => {
      p.classList.remove('hl');
      p.setAttribute('marker-end', p.dataset.marker);
    });
  };
  const focus = (id) => {
    clear();
    const related = new Set([...walk(id, up), ...walk(id, down), id]);
    graphEl.classList.add('focus');
    for (const n of nodes) {
      const el = n.el;
      if (n.id === id) el.classList.add('hl-self');
      else if (related.has(n.id)) el.classList.add('hl');
    }
    for (const e of edges) {
      if (related.has(e.from) && related.has(e.to)) {
        e.path.classList.add('hl');
        e.path.setAttribute('marker-end', 'url(#kg-arrow-hl)');
      }
    }
  };
  for (const n of nodes) {
    n.el.addEventListener('mouseenter', () => focus(n.id));
    n.el.addEventListener('focus', () => focus(n.id));
    n.el.addEventListener('mouseleave', clear);
    n.el.addEventListener('blur', clear);
  }
}

// ---------------------------------------------------------------------------
// Skill tree
// ---------------------------------------------------------------------------

export function masteryState(progress, capId) {
  const c = progress.capabilities[capId];
  if (!c || c.mastery === null || c.mastery === undefined) return { cls: 'unseen', label: 'Not yet' };
  const pct = Math.round(c.mastery * 100);
  const due = c.due && Date.parse(c.due) <= Date.now();
  if (c.changedInApp && due) return { cls: 'developing', label: `Review due · app changed` };
  if (c.mastery >= 0.8) return { cls: due ? 'developing' : 'strong', label: due ? `Review due · ${pct}%` : `Strong · ${pct}%` };
  if (c.mastery >= 0.5) return { cls: 'developing', label: `Developing · ${pct}%` };
  return { cls: 'weak', label: `Weak · ${pct}%` };
}

export function renderSkillTree({ slug, inventory, course, progress, techFilter }) {
  const caps = (inventory?.capabilities || []).filter((c) => c.status !== 'removed');
  const byId = new Map(caps.map((c) => [c.id, c]));
  const depthMemo = new Map();
  const depth = (id, trail = new Set()) => {
    if (depthMemo.has(id)) return depthMemo.get(id);
    if (trail.has(id)) return 0; // cycle guard (the validator reports cycles)
    trail.add(id);
    const pre = (byId.get(id)?.prerequisites || []).filter((p) => byId.has(p));
    const d = pre.length ? 1 + Math.max(...pre.map((p) => depth(p, trail))) : 0;
    depthMemo.set(id, d);
    return d;
  };
  caps.forEach((c) => depth(c.id));
  // Number lessons the way the dashboard does: by position in the learner's active track.
  const seq = course ? A.trackSequence(course, progress.activeTrack || 'mixed') : [];
  const firstLesson = (capId) => {
    const i = seq.findIndex((id) => (A.lessonById(course, id)?.capabilities || []).includes(capId));
    return i === -1 ? null : i + 1;
  };
  const techName = (id) => inventory.technologies?.find((t) => t.id === id)?.name || id;

  const W = 232, H = 100, COLGAP = 64, ROWGAP = 16, PADX = 20, LANE_TOP = 40, LANE_BOTTOM = 20, LANEGAP = 16, LEFT = 12, HEADER = 30;
  const maxDepth = Math.max(0, ...caps.map((c) => depthMemo.get(c.id)));
  const lanes = [
    { id: 'language', title: 'Languages & platforms' },
    { id: 'architecture', title: 'Architecture' },
  ].map((l) => ({ ...l, caps: caps.filter((c) => c.track === l.id) })).filter((l) => l.caps.length);

  const nodes = [];
  let y = HEADER;
  const laneEls = [];
  for (const lane of lanes) {
    const cols = Array.from({ length: maxDepth + 1 }, () => []);
    for (const c of lane.caps) cols[depthMemo.get(c.id)].push(c);
    for (const col of cols) col.sort((a, b) => techName(a.technology).localeCompare(techName(b.technology)) || a.title.localeCompare(b.title));
    const rows = Math.max(1, ...cols.map((c) => c.length));
    const laneH = LANE_TOP + rows * H + (rows - 1) * ROWGAP + LANE_BOTTOM;
    laneEls.push({ lane, top: y, height: laneH });
    cols.forEach((col, d) =>
      col.forEach((c, r) => nodes.push({ id: c.id, cap: c, x: LEFT + PADX + d * (W + COLGAP), y: y + LANE_TOP + r * (H + ROWGAP) }))
    );
    y += laneH + LANEGAP;
  }
  const width = LEFT + PADX * 2 + (maxDepth + 1) * W + maxDepth * COLGAP + LEFT;
  const height = y;
  const pos = new Map(nodes.map((n) => [n.id, n]));

  const graph = h('div', { class: 'graph', style: { width: `${width}px`, height: `${height}px` }, 'data-testid': 'skill-tree' });
  for (const { lane, top, height: lh } of laneEls) {
    put(graph, h('div', { class: `lane ${lane.id}`, style: { left: `${LEFT}px`, top: `${top}px`, width: `${width - LEFT * 2}px`, height: `${lh}px` } }));
    put(graph, h('div', { class: `lane-label ${lane.id}`, style: { left: `${LEFT + PADX}px`, top: `${top + 12}px` } }, lane.title));
  }
  for (let d = 0; d <= maxDepth && laneEls.length; d++) {
    put(graph, h('div', { class: 'col-label', style: { left: `${LEFT + PADX + d * (W + COLGAP)}px`, top: '8px', width: `${W}px` } }, d === 0 ? 'Start here' : `Then, step ${d + 1}`));
  }

  const svg = svgEl('svg', { class: 'edges', width, height, viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' });
  arrowDefs(svg);
  graph.append(svg);
  const edges = [];
  for (const n of nodes) {
    for (const p of n.cap.prerequisites || []) {
      const from = pos.get(p);
      if (!from) continue;
      const cross = from.cap.track !== n.cap.track;
      const path = svgEl('path', { class: `edge${cross ? ' cross' : ''}`, d: curve(from.x + W, from.y + H / 2, n.x - 2, n.y + H / 2), 'marker-end': 'url(#kg-arrow)', 'data-marker': 'url(#kg-arrow)' });
      svg.append(path);
      edges.push({ from: p, to: n.id, path });
    }
  }

  const filtering = techFilter && techFilter.size;
  for (const n of nodes) {
    const st = masteryState(progress, n.id);
    const lessonNo = firstLesson(n.id);
    const sub = st.cls === 'unseen' ? `Not yet${lessonNo ? ` · lesson ${lessonNo}` : ''}` : st.label;
    const match = !filtering || techFilter.has(n.cap.technology);
    const el = h(
      'a',
      {
        class: `node ${st.cls}`,
        href: `#/p/${slug}/c/${encodeURIComponent(n.id)}`,
        style: { left: `${n.x}px`, top: `${n.y}px`, width: `${W}px`, height: `${H}px`, opacity: match ? null : '0.28' },
        'data-cap': n.id,
        'data-state': st.cls,
        'aria-label': `${n.cap.title}: ${sub}. ${techName(n.cap.technology)}.`,
      },
      n.cap.status === 'new' || n.cap.status === 'changed' ? h('span', { class: 'n-flag' }, n.cap.status) : null,
      h('b', {}, n.cap.title),
      h('span', { class: 'n-sub' }, techName(n.cap.technology)),
      h('span', { class: `n-state ${st.cls}` }, sub)
    );
    n.el = el;
    graph.append(el);
  }
  interactive(graph, nodes, edges);
  return graph;
}

// ---------------------------------------------------------------------------
// Learning path
// ---------------------------------------------------------------------------

export function describeWhen(when, inventory) {
  if (!when || when.always) return 'always';
  const pct = (v) => `${Math.round(v * 100)}%`;
  const cap = (id) => inventory?.capabilities?.find((c) => c.id === id)?.title || id;
  const parts = [];
  if (when.scoreBelow !== undefined) parts.push(`score below ${pct(when.scoreBelow)}`);
  if (when.scoreAtLeast !== undefined) parts.push(`score ${pct(when.scoreAtLeast)}+`);
  if (when.activityScoreBelow) parts.push(`an activity below ${pct(when.activityScoreBelow.value)}`);
  if (when.activityScoreAtLeast) parts.push(`an activity ${pct(when.activityScoreAtLeast.value)}+`);
  if (when.masteryBelow) parts.push(`${cap(when.masteryBelow.capability)} below ${pct(when.masteryBelow.value)}`);
  if (when.masteryAtLeast) parts.push(`${cap(when.masteryAtLeast.capability)} ${pct(when.masteryAtLeast.value)}+`);
  if (when.attemptsAtLeast) parts.push(`after ${when.attemptsAtLeast} attempts`);
  return parts.join(' and ');
}

export function lessonState(progress, course, lessonId, nextId) {
  const ls = progress.lessons[lessonId];
  const lesson = A.lessonById(course, lessonId);
  const pass = lesson?.passScore ?? course.defaults?.passScore ?? 0.7;
  if (ls?.status === 'completed') {
    const pct = Math.round((ls.bestScore ?? ls.lastScore ?? 0) * 100);
    return (ls.bestScore ?? 0) >= pass ? { cls: 'done', label: `Completed · ${pct}%` } : { cls: 'partial', label: `Completed · ${pct}%` };
  }
  if (ls?.status === 'skipped') return { cls: 'skipped', label: 'Skipped' };
  if (lessonId === nextId) return { cls: 'next', label: 'Up next' };
  if (ls?.status === 'in-progress') return { cls: 'unseen', label: 'In progress' };
  return { cls: 'unseen', label: lesson?.optional ? 'Optional' : `${lesson?.estimatedMinutes || 10} min` };
}

export function renderLearningPath({ slug, inventory, course, progress, trackId }) {
  const seq = A.trackSequence(course, trackId);
  const next = A.recommend(progress, course, trackId).lessonId;
  const W = 208, H = 100, GAP = 60, LEFT = 28, ROW1 = 96, ROWGAP = 150;
  const ROW2 = ROW1 + H + ROWGAP;
  const nodes = seq.map((id, i) => ({ id, row: 0, col: i, x: LEFT + i * (W + GAP), y: ROW1 }));
  const at = new Map(nodes.map((n) => [n.id, n]));
  const taken = new Set();
  const branchEdges = [];
  const returnEdges = [];

  for (const src of [...nodes]) {
    for (const b of A.lessonById(course, src.id)?.branches || []) {
      if (!b.goto || b.goto.startsWith('$')) continue;
      const target = A.lessonById(course, b.goto);
      if (!target) continue;
      if (!at.has(b.goto)) {
        let col = src.col;
        while (taken.has(col)) col++;
        taken.add(col);
        const n = { id: b.goto, row: 1, col, x: LEFT + col * (W + GAP), y: ROW2, optional: true };
        nodes.push(n);
        at.set(n.id, n);
        if (target.next === '$return' || !target.next || target.next === '$next') {
          const back = seq[src.col + 1];
          if (back) returnEdges.push({ from: n.id, to: back });
        } else if (at.has(target.next)) returnEdges.push({ from: n.id, to: target.next });
      }
      branchEdges.push({ from: src.id, to: b.goto, kind: b.kind || 'advance', label: describeWhen(b.when, inventory) });
    }
  }
  const cols = Math.max(seq.length, ...nodes.map((n) => n.col + 1));
  const hasRow2 = nodes.some((n) => n.row === 1);
  const width = LEFT * 2 + cols * W + (cols - 1) * GAP;
  const height = (hasRow2 ? ROW2 + H : ROW1 + H) + 40;

  const graph = h('div', { class: 'graph', style: { width: `${width}px`, height: `${height}px` }, 'data-testid': 'learning-path' });
  put(graph, h('div', { class: 'lane', style: { left: '8px', top: `${ROW1 - 44}px`, width: `${width - 16}px`, height: `${H + 64}px` } }));
  put(graph, h('div', { class: 'lane-label', style: { left: `${LEFT}px`, top: `${ROW1 - 32}px` } }, 'Main track'));
  if (hasRow2) {
    put(graph, h('div', { class: 'lane optional', style: { left: '8px', top: `${ROW2 - 44}px`, width: `${width - 16}px`, height: `${H + 64}px` } }));
    put(graph, h('div', { class: 'lane-label', style: { left: `${LEFT}px`, top: `${ROW2 - 32}px` } }, 'Optional lessons (reached by branches)'));
  }

  const svg = svgEl('svg', { class: 'edges', width, height, viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' });
  arrowDefs(svg);
  graph.append(svg);
  const edges = [];
  const labels = [];
  const addEdge = (from, to, d, kind, label, lx, ly) => {
    const marker = `url(#kg-arrow${['remediate', 'deepen', 'skip', 'return'].includes(kind) ? '-' + kind : ''})`;
    const path = svgEl('path', { class: `edge ${kind}`, d, 'marker-end': marker, 'data-marker': marker });
    svg.append(path);
    edges.push({ from, to, path });
    if (label) labels.push(h('div', { class: `edge-label ${kind}`, style: { left: `${lx}px`, top: `${ly}px` } }, label));
  };
  for (let i = 0; i < seq.length - 1; i++) {
    const a = at.get(seq[i]);
    const b = at.get(seq[i + 1]);
    addEdge(a.id, b.id, `M ${a.x + W} ${a.y + H / 2} L ${b.x - 2} ${b.y + H / 2}`, 'spine');
  }
  let arcLift = 46;
  for (const e of branchEdges) {
    const a = at.get(e.from);
    const b = at.get(e.to);
    if (b.row === 1) {
      const x1 = a.x + W / 2 - (b.col === a.col ? 0 : 0);
      addEdge(e.from, e.to, vcurve(x1, a.y + H, b.x + W / 2, b.y - 2), e.kind, e.label, Math.min(x1, b.x + W / 2) + 10, a.y + H + ROWGAP / 2 - 18);
    } else {
      const forward = b.x > a.x;
      const x1 = a.x + W / 2 + (forward ? 20 : -20);
      const x2 = b.x + W / 2 + (forward ? -20 : 20);
      addEdge(e.from, e.to, arc(x1, a.y - 2, x2, b.y - 2, arcLift), e.kind, e.label, (x1 + x2) / 2 - 60, a.y - arcLift - 4);
      arcLift += 14;
    }
  }
  for (const e of returnEdges) {
    const a = at.get(e.from);
    const b = at.get(e.to);
    // Out of the detour's right side, then up into the bottom of the lesson it returns to.
    const x1 = a.x + W, y1 = a.y + H / 2, x2 = b.x + W / 2, y2 = b.y + H + 2;
    addEdge(e.from, e.to, `M ${x1} ${y1} C ${x2} ${y1}, ${x2} ${y1}, ${x2} ${y2}`, 'return', 'then back on track', x1 + 10, y1 + 8);
  }

  for (const n of nodes) {
    const lesson = A.lessonById(course, n.id);
    const st = lessonState(progress, course, n.id, next);
    const idx = seq.indexOf(n.id);
    const el = h(
      'a',
      {
        class: `node ${st.cls}${n.optional ? ' optional' : ''}`,
        href: `#/p/${slug}/l/${n.id}`,
        style: { left: `${n.x}px`, top: `${n.y}px`, width: `${W}px`, height: `${H}px` },
        'data-lesson': n.id,
        'data-state': st.cls,
        'aria-label': `${idx >= 0 ? `Lesson ${idx + 1}: ` : 'Optional lesson: '}${lesson.title}. ${st.label}.`,
      },
      st.cls === 'next' ? h('span', { class: 'n-flag next' }, 'Up next') : null,
      h('b', {}, `${idx >= 0 ? `${idx + 1}. ` : ''}${lesson.title}`),
      h('span', { class: 'n-sub' }, st.cls === 'next' ? `${lesson.estimatedMinutes || 10} min · ${lesson.track === 'architecture' ? 'Architecture' : 'Language'}` : st.label)
    );
    n.el = el;
    graph.append(el);
  }
  for (const l of labels) graph.append(l);
  interactive(graph, nodes, edges);
  return graph;
}
