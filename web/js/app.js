/**
 * KeepUp browser app: hash router + views.
 *   #/                         projects
 *   #/p/<slug>                 project dashboard (tracks, up next, capabilities, lesson path)
 *   #/p/<slug>/l/<lessonId>    lesson player
 *   #/p/<slug>/c/<capId>       capability detail + AI explanation
 */
import { api } from './api.js';
import { h, md, toast, put, swap } from './markdown.js';
import * as A from './adaptive.js';
import { renderActivity, explainPanel } from './activities.js';
import { renderVisual } from './visuals.js';

const app = document.getElementById('app');
const crumbs = document.getElementById('crumbs');
const cache = new Map(); // slug -> { inventory, course, progress, status }

// ---- theme -------------------------------------------------------------------
const themeBtn = document.getElementById('theme-toggle');
try {
  const t = localStorage.getItem('keepup-theme');
  if (t) document.documentElement.dataset.theme = t;
} catch {}
themeBtn.addEventListener('click', () => {
  const dark = getComputedStyle(document.documentElement).getPropertyValue('color-scheme').trim() === 'dark';
  document.documentElement.dataset.theme = dark ? 'light' : 'dark';
  try {
    localStorage.setItem('keepup-theme', document.documentElement.dataset.theme);
  } catch {}
  route();
});

// ---- AI status pill ------------------------------------------------------------
api
  .aiStatus()
  .then((s) => {
    const pill = document.getElementById('ai-pill');
    pill.textContent = s.mode === 'cli' ? `AI: ${s.provider}` : 'AI: queue mode';
    pill.className = `pill ${s.mode === 'cli' ? 'good' : 'warn'}`;
    pill.title =
      s.mode === 'cli'
        ? `Live grading and explanations run through your local ${s.provider} CLI, on your own subscription.`
        : `${s.reason || ''} Requests are queued; ask your coding AI to run the keepup-grade skill to answer them.`;
  })
  .catch(() => {});

// ---- data ------------------------------------------------------------------------
async function load(slug, { fresh = false } = {}) {
  if (!fresh && cache.has(slug)) return cache.get(slug);
  const b = await api.project(slug);
  const progress = A.normalizeProgress(b.progress);
  const changed = A.applyChangeSets(progress, b.inventory);
  const entry = { ...b, progress, changedNow: changed };
  if (!progress.activeTrack) progress.activeTrack = b.course?.tracks?.[0]?.id || 'mixed';
  cache.set(slug, entry);
  if (changed.length) save(slug);
  return entry;
}

let saveTimer = null;
function save(slug) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    api.saveProgress(slug, cache.get(slug).progress).catch((e) => toast(`Could not save progress: ${e.message}`));
  }, 300);
}

// ---- router -----------------------------------------------------------------------
window.addEventListener('hashchange', route);
route();

async function route() {
  const parts = location.hash.replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean).map(decodeURIComponent);
  swap(app, h('p', { class: 'muted' }, 'Loading…'));
  try {
    if (parts[0] === 'p' && parts[1]) {
      const d = await load(parts[1]);
      if (parts[2] === 'l' && parts[3]) return lessonView(parts[1], d, parts[3]);
      if (parts[2] === 'c' && parts[3]) return capabilityView(parts[1], d, parts[3]);
      return projectView(parts[1], d);
    }
    return homeView();
  } catch (e) {
    swap(app, h('div', { class: 'banner warn' }, h('strong', {}, 'Something went wrong. '), e.message));
  } finally {
    app.focus({ preventScroll: true });
  }
}

function setCrumbs(...items) {
  swap(crumbs, ...items.flatMap((it, i) => [i ? ' / ' : '', it.href ? h('a', { href: it.href }, it.label) : h('span', {}, it.label)]));
  document.title = items.length ? `${items[items.length - 1].label} · KeepUp` : 'KeepUp';
}

// ---- views: home ---------------------------------------------------------------------
async function homeView() {
  setCrumbs();
  const { projects } = await api.projects();
  const cards = projects.map((p) =>
    h(
      'a',
      { class: 'card link stack', href: `#/p/${p.slug}` },
      h('div', { class: 'spread' }, h('h3', { style: { margin: 0 } }, p.name), p.isExample ? h('span', { class: 'pill accent' }, 'example') : statusPill(p.status)),
      p.summary ? h('p', { class: 'muted small', style: { margin: 0 } }, p.summary) : null,
      h('div', { class: 'row' }, p.technologies.slice(0, 8).map((t) => h('span', { class: 'pill' }, t))),
      h('div', { class: 'small muted' }, `${p.capabilityCount} capabilities · ${p.lessonCount} lessons`)
    )
  );
  swap(app, 
    h('h1', {}, 'Your projects'),
    h('p', { class: 'muted' }, 'Each project here was scanned by your own coding AI. KeepUp turns what it found into lessons that adapt to how you do.'),
    projects.length ? h('div', { class: 'grid' }, cards) : null,
    h(
      'div',
      { class: 'card stack', style: { marginTop: '20px' } },
      h('h2', {}, 'Add a project'),
      h(
        'div',
        { class: 'prose', html: md(
          [
            'KeepUp should sit **next to** your project folders, for example `~/code/KeepUp` and `~/code/my-app`.',
            '',
            '1. Open your coding AI (Claude Code, Codex, Gemini CLI, Cursor…) **in the KeepUp folder**.',
            '2. Ask it: `Run the keepup-scan skill on ../my-app` (Claude Code: `/keepup-scan ../my-app`).',
            '3. Then: `Run keepup-build-course for my-app`.',
            '4. Refresh this page.',
            '',
            'When your app changes later, ask for `keepup-recheck` and KeepUp will update your capabilities and lessons and schedule reviews for what changed.',
          ].join('\n')
        ) }
      )
    )
  );
}

function statusPill(st) {
  if (!st) return null;
  const map = { fresh: ['good', 'up to date'], stale: ['warn', 'app changed'], 'course-outdated': ['warn', 'course outdated'], 'project-missing': ['bad', 'project not found'], 'no-inventory': ['warn', 'not scanned'] };
  const [cls, label] = map[st.state] || ['', st.state];
  return h('span', { class: `pill ${cls}`, title: st.message || '' }, label);
}

// ---- views: project -------------------------------------------------------------------
function projectView(slug, d) {
  const { inventory, course, progress, status } = d;
  const name = inventory?.project?.name || slug;
  setCrumbs({ label: 'Projects', href: '#/' }, { label: name });

  const banners = [];
  if (status && !['fresh', 'example'].includes(status.state)) banners.push(h('div', { class: 'banner warn' }, h('strong', {}, 'Heads up: '), status.message));
  if (d.changedNow?.length) {
    banners.push(h('div', { class: 'banner info' }, h('strong', {}, 'Your app changed. '), `${d.changedNow.length} capabilit${d.changedNow.length === 1 ? 'y was' : 'ies were'} affected, and their reviews are due now.`));
    d.changedNow = [];
  }
  const lastChange = inventory?.history?.[inventory.history.length - 1];
  if (lastChange?.summary && inventory.history.length > 1) {
    banners.push(h('div', { class: 'banner info' }, h('strong', {}, `Latest recheck (${(lastChange.scannedAt || '').slice(0, 10)}): `), lastChange.summary));
  }

  if (!course) {
    swap(app, 
      ...banners,
      h('h1', {}, name),
      h('div', { class: 'banner info' }, 'No course yet. Ask your coding AI to run ', h('span', { class: 'kbd' }, 'keepup-build-course'), ` for ${slug}.`),
      inventory ? capabilitiesCard(slug, d, 'mixed') : null
    );
    return;
  }

  const tracks = course.tracks?.length ? course.tracks : [{ id: 'mixed', title: 'Everything' }];
  const trackId = tracks.some((t) => t.id === progress.activeTrack) ? progress.activeTrack : tracks[0].id;
  const track = tracks.find((t) => t.id === trackId);

  const tabs = h(
    'div',
    { class: 'tabs', role: 'tablist' },
    tracks.map((t) => {
      const b = h('button', { class: 'tab', role: 'tab', 'aria-selected': String(t.id === trackId), type: 'button' }, t.title);
      b.addEventListener('click', () => {
        progress.activeTrack = t.id;
        save(slug);
        projectView(slug, d);
      });
      return b;
    })
  );

  const rec = A.recommend(progress, course, trackId);
  const recLesson = rec.lessonId ? A.lessonById(course, rec.lessonId) : null;
  const nextCard = h(
    'div',
    { class: 'card next-card stack' },
    h('div', { class: 'small muted' }, rec.kind === 'review' ? 'Review due' : rec.kind === 'complete' ? 'All caught up' : 'Up next'),
    recLesson ? h('h2', { style: { margin: 0 } }, recLesson.title) : h('h2', { style: { margin: 0 } }, 'Track complete'),
    recLesson?.summary ? h('p', { class: 'muted', style: { margin: 0 } }, recLesson.summary) : null,
    h('div', { class: 'small' }, rec.reason),
    recLesson
      ? h(
          'div',
          { class: 'row' },
          h('a', { class: 'btn primary', href: `#/p/${slug}/l/${recLesson.id}` }, A.isDone(progress, recLesson.id) ? 'Review lesson' : 'Start lesson'),
          h('span', { class: 'small muted' }, `${recLesson.estimatedMinutes || 10} min · ${trackLabel(recLesson.track)}`)
        )
      : null
  );

  const reviews = rec.reviews.filter((r) => r.lessonId !== rec.lessonId).slice(0, 5);
  const reviewCard = reviews.length
    ? h(
        'div',
        { class: 'card stack' },
        h('h3', {}, 'Due for review'),
        h(
          'ul',
          { class: 'cap-list' },
          reviews.map((r) => {
            const cap = inventory?.capabilities?.find((c) => c.id === r.capabilityId);
            return h('li', {}, h('a', { href: `#/p/${slug}/l/${r.lessonId}` }, cap?.title || r.capabilityId), meter(r.mastery));
          })
        )
      )
    : null;

  const seq = A.trackSequence(course, trackId);
  const lessonList = h(
    'ol',
    { class: 'lesson-list' },
    seq.map((id, i) => {
      const l = A.lessonById(course, id);
      const st = progress.lessons[id];
      const cls = st?.status === 'completed' ? 'done' : st?.status === 'skipped' ? 'skipped' : id === rec.lessonId ? 'next' : '';
      return h(
        'li',
        {},
        h('span', { class: `lesson-dot ${cls}` }, st?.status === 'completed' ? '✓' : String(i + 1)),
        h(
          'div',
          { style: { flex: 1, minWidth: 0 } },
          h('a', { href: `#/p/${slug}/l/${id}` }, l.title),
          h('div', { class: 'small muted' }, [l.level, `${l.estimatedMinutes || 10} min`, st?.bestScore !== undefined ? `best ${Math.round(st.bestScore * 100)}%` : null, st?.status === 'skipped' ? 'skipped' : null, l.status === 'new' ? 'new' : l.status === 'updated' ? 'updated after recheck' : null].filter(Boolean).join(' · '))
        )
      );
    })
  );

  const mapCard = h('div', { class: 'card', hidden: true, style: { marginTop: '20px' } });
  swap(app, 
    ...banners,
    h('div', { class: 'spread' }, h('h1', {}, name), h('div', { class: 'row' }, (inventory?.technologies || []).slice(0, 10).map((t) => h('span', { class: 'pill' }, t.name)))),
    inventory?.project?.summary ? h('p', { class: 'muted' }, inventory.project.summary) : null,
    tabs,
    track?.description ? h('p', { class: 'muted small' }, track.description) : null,
    h(
      'div',
      { class: 'two-col' },
      h('div', {}, nextCard, h('div', { class: 'card' }, h('h3', {}, `${track?.title || 'Track'} lessons`), lessonList), pathCard(course, progress, trackId)),
      h('div', {}, reviewCard, statsCard(d, trackId), capabilitiesCard(slug, d, trackId, mapCard))
    ),
    mapCard
  );
}

function trackLabel(t) {
  return t === 'architecture' ? 'Architecture' : t === 'language' ? 'Language & platform' : 'Mixed';
}

function meter(m) {
  const pct = m === null || m === undefined ? 0 : Math.round(m * 100);
  return h('div', { title: m === null || m === undefined ? 'Not assessed yet' : `${pct}% mastery` }, h('div', { class: `meter ${A.masteryClass(m)}` }, h('span', { style: { width: `${pct}%` } })), h('div', { class: 'small muted', style: { textAlign: 'right' } }, m === null || m === undefined ? 'not yet' : `${pct}%`));
}

function capsForTrack(inventory, trackId) {
  return (inventory?.capabilities || []).filter((c) => c.status !== 'removed' && (trackId === 'mixed' || c.track === trackId));
}

function statsCard(d, trackId) {
  const caps = capsForTrack(d.inventory, trackId);
  const assessed = caps.filter((c) => A.mastery(d.progress, c.id) !== null);
  const avg = assessed.length ? assessed.reduce((s, c) => s + A.mastery(d.progress, c.id), 0) / assessed.length : 0;
  const strong = assessed.filter((c) => A.mastery(d.progress, c.id) >= 0.8).length;
  return h(
    'div',
    { class: 'card stack' },
    h('h3', {}, 'Where you stand'),
    h('div', { class: 'small' }, `${assessed.length}/${caps.length} capabilities assessed · ${strong} strong`),
    meter(assessed.length ? avg : null)
  );
}

function capabilitiesCard(slug, d, trackId, mapCard) {
  const caps = capsForTrack(d.inventory, trackId);
  const byTech = {};
  for (const c of caps) (byTech[c.technology || 'general'] ||= []).push(c);
  const techName = (id) => d.inventory?.technologies?.find((t) => t.id === id)?.name || id;
  const listView = h(
    'div',
    {},
    Object.entries(byTech).map(([tech, list]) =>
      h('div', {}, h('h4', { style: { margin: '12px 0 4px' } }, techName(tech)), h('ul', { class: 'cap-list' }, list.map((c) => h('li', {}, h('div', {}, h('a', { href: `#/p/${slug}/c/${encodeURIComponent(c.id)}` }, c.title), c.status === 'new' || c.status === 'changed' ? h('span', { class: 'pill warn', style: { marginLeft: '6px' } }, c.status) : null), meter(A.mastery(d.progress, c.id))))))
    )
  );
  const mapBtn = mapCard ? h('button', { class: 'btn ghost', type: 'button' }, 'Show as map') : null;
  const body = h('div', {}, listView);
  mapBtn?.addEventListener('click', () => {
    const show = mapCard.hidden;
    mapCard.hidden = !show;
    mapBtn.textContent = show ? 'Hide map' : 'Show as map';
    if (!show) return;
    swap(mapCard, 
      h('h3', {}, 'Capability map'),
      renderVisual({
        kind: 'flow',
        direction: 'LR',
        caption: 'Arrows point from a prerequisite to what builds on it. Colour = technology. Drag to pan, scroll to zoom.',
        nodes: caps.map((c) => {
          const m = A.mastery(d.progress, c.id);
          return { id: c.id, label: `${c.title}${m === null ? '' : ` · ${Math.round(m * 100)}%`}`, group: c.technology };
        }),
        edges: caps.flatMap((c) => (c.prerequisites || []).filter((p) => caps.some((x) => x.id === p)).map((p) => ({ source: p, target: c.id }))),
        height: Math.min(640, Math.max(320, caps.length * 34)),
      })
    );
    mapCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  return h('div', { class: 'card' }, h('div', { class: 'spread' }, h('h3', { style: { margin: 0 } }, 'Capabilities'), mapBtn), body);
}

function pathCard(course, progress, trackId) {
  const seq = A.trackSequence(course, trackId);
  const ids = new Set(seq);
  const edges = [];
  for (let i = 0; i < seq.length - 1; i++) edges.push({ source: seq[i], target: seq[i + 1] });
  for (const id of [...ids]) {
    for (const b of A.lessonById(course, id)?.branches || []) {
      if (b.goto && !b.goto.startsWith('$') && A.lessonById(course, b.goto)) {
        ids.add(b.goto);
        edges.push({ source: id, target: b.goto, label: b.kind || 'branch' });
        const back = A.lessonById(course, b.goto);
        if (back?.next && !back.next.startsWith('$') && ids.has(back.next)) edges.push({ source: b.goto, target: back.next, label: 'return' });
      }
    }
  }
  const group = (id) => {
    const s = progress.lessons[id]?.status;
    if (s === 'completed') return 'completed';
    if (!seq.includes(id)) return 'branch-only';
    return 'not started';
  };
  const body = h('div');
  const btn = h('button', { class: 'btn ghost', type: 'button' }, 'Show the branching map');
  btn.addEventListener('click', () => {
    btn.remove();
    put(body, 
      renderVisual({
        kind: 'flow',
        direction: 'TB',
        caption: 'The straight line is the main track. Labelled arrows are branches KeepUp may take depending on your results: refreshers (remediate), deeper dives (deepen) or skips.',
        nodes: [...ids].map((id) => ({ id, label: A.lessonById(course, id).title, group: group(id) })),
        edges,
        height: Math.min(900, ids.size * 62 + 40),
      })
    );
  });
  return h('div', { class: 'card' }, h('div', { class: 'spread' }, h('h3', { style: { margin: 0 } }, 'Learning path'), btn), body);
}

// ---- views: lesson -------------------------------------------------------------------
function lessonView(slug, d, lessonId) {
  const { course, inventory, progress } = d;
  const lesson = A.lessonById(course, lessonId);
  if (!lesson) throw new Error(`Lesson "${lessonId}" not found.`);
  const trackId = progress.activeTrack || 'mixed';
  setCrumbs({ label: 'Projects', href: '#/' }, { label: inventory?.project?.name || slug, href: `#/p/${slug}` }, { label: lesson.title });

  const capPills = (lesson.capabilities || []).map((cid) => {
    const c = inventory?.capabilities?.find((x) => x.id === cid);
    return h('a', { class: `pill ${c?.track === 'architecture' ? 'arch' : 'lang'}`, href: `#/p/${slug}/c/${encodeURIComponent(cid)}`, style: { textDecoration: 'none' } }, c?.title || cid);
  });

  const missing = (lesson.prerequisites || []).filter((p) => !A.isDone(progress, p));
  const finish = h('div');

  const refreshFinish = () => {
    const graded = A.gradedActivities(lesson);
    const answered = graded.filter((a) => progress.activities[`${lesson.id}/${a.id}`]).length;
    const btn = h('button', { class: 'btn primary', type: 'button', disabled: answered < graded.length }, 'Finish lesson');
    btn.addEventListener('click', () => {
      const r = A.completeLesson(progress, course, lesson, trackId);
      save(slug);
      const next = r.nextLessonId ? A.lessonById(course, r.nextLessonId) : null;
      swap(finish, 
        h(
          'div',
          { class: 'card next-card stack' },
          h('h2', { style: { margin: 0 } }, `Lesson score: ${Math.round(r.score * 100)}%`),
          h('div', { class: r.passed ? 'pill good' : 'pill warn' }, r.passed ? 'Passed' : `Below the ${Math.round(r.passScore * 100)}% pass mark`),
          h('div', { class: 'branch-note' }, r.reason),
          h('div', { class: 'row' }, next ? h('a', { class: 'btn primary', href: `#/p/${slug}/l/${next.id}` }, `Next: ${next.title}`) : null, h('a', { class: 'btn', href: `#/p/${slug}` }, 'Back to dashboard'))
        )
      );
      finish.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    swap(finish, 
      h(
        'div',
        { class: 'card spread' },
        h('div', {}, h('strong', {}, `${answered}/${graded.length} activities answered`), h('div', { class: 'small muted' }, graded.length ? 'Answer every activity to finish. Your first attempt is what counts.' : 'No graded activities in this lesson.')),
        btn
      )
    );
  };

  const sections = (lesson.sections || []).map((s) => h('section', { class: 'lesson-section' }, renderSection(s, { slug, lesson, progress, onChange: () => (save(slug), refreshFinish()) })));
  refreshFinish();

  swap(app, 
    h(
      'article',
      { class: 'lesson' },
      h('div', { class: 'small muted' }, `${trackLabel(lesson.track)} · ${lesson.level || ''} · ${lesson.estimatedMinutes || 10} min`),
      h('h1', {}, lesson.title),
      h('div', { class: 'row' }, capPills),
      missing.length ? h('div', { class: 'banner warn', style: { marginTop: '12px' } }, 'Recommended first: ', missing.map((m, i) => [i ? ', ' : '', h('a', { href: `#/p/${slug}/l/${m}` }, A.lessonById(course, m)?.title || m)])) : null,
      lesson.objectives?.length ? h('div', { class: 'card', style: { marginTop: '16px' } }, h('strong', {}, 'By the end you should be able to:'), h('ul', {}, lesson.objectives.map((o) => h('li', {}, o)))) : null,
      sections,
      finish,
      h('div', { style: { marginTop: '20px' } }, explainPanel(slug, { lessonId: lesson.id, capabilityId: lesson.capabilities?.[0], placeholder: 'Stuck on something in this lesson? Ask your coding AI.' }))
    )
  );
  window.scrollTo(0, 0);
}

function renderSection(s, ctx) {
  switch (s.type) {
    case 'markdown':
      return h('div', { class: 'prose', html: md(s.markdown) });
    case 'callout':
      return h('div', { class: `banner ${s.tone === 'warning' ? 'warn' : s.tone === 'success' ? 'good' : 'info'}` }, s.title ? h('strong', {}, s.title + ' ') : null, h('div', { class: 'prose', html: md(s.markdown) }));
    case 'code':
      return h('div', {}, s.file ? h('div', { class: 'code-ref' }, `${s.file}${s.lines ? `:${s.lines}` : ''}`) : null, h('pre', {}, h('code', {}, s.code)), s.caption ? h('div', { class: 'small muted prose', html: md(s.caption) }) : null);
    case 'visual':
      return renderVisual(s.visual);
    case 'activity': {
      const key = `${ctx.lesson.id}/${s.activity.id}`;
      return renderActivity(s.activity, {
        slug: ctx.slug,
        lesson: ctx.lesson,
        saved: ctx.progress.activities[key],
        onResult: (r) => {
          A.recordActivity(ctx.progress, ctx.lesson, s.activity, r);
          ctx.onChange();
        },
      });
    }
    default:
      return h('p', { class: 'muted' }, `Unknown section type "${s.type}".`);
  }
}

// ---- views: capability ------------------------------------------------------------------
function capabilityView(slug, d, capId) {
  const { inventory, course, progress } = d;
  const cap = inventory?.capabilities?.find((c) => c.id === capId);
  if (!cap) throw new Error(`Capability "${capId}" not found.`);
  setCrumbs({ label: 'Projects', href: '#/' }, { label: inventory.project?.name || slug, href: `#/p/${slug}` }, { label: cap.title });
  const st = progress.capabilities[capId];
  const lessons = (course?.lessons || []).filter((l) => (l.capabilities || []).includes(capId));
  const prereqs = (cap.prerequisites || []).map((p) => inventory.capabilities.find((c) => c.id === p)).filter(Boolean);
  const tech = inventory.technologies?.find((t) => t.id === cap.technology);

  swap(app, 
    h('div', { class: 'small muted' }, `${trackLabel(cap.track)} · ${tech?.name || cap.technology || ''} · ${cap.level || ''}`),
    h('h1', {}, cap.title),
    h(
      'div',
      { class: 'two-col' },
      h(
        'div',
        {},
        h('div', { class: 'card stack' }, h('div', { class: 'prose', html: md(cap.description) }), cap.whyItMatters ? h('div', { class: 'banner info' }, h('strong', {}, 'Why it matters in your app: '), cap.whyItMatters) : null),
        cap.evidence?.length
          ? h('div', { class: 'card' }, h('h3', {}, 'Where your app uses this'), h('ul', {}, cap.evidence.map((e) => h('li', {}, h('code', {}, `${e.file}${e.lines ? `:${e.lines}` : ''}`), e.note ? ` - ${e.note}` : ''))))
          : null,
        explainPanel(slug, { capabilityId: capId })
      ),
      h(
        'div',
        {},
        h('div', { class: 'card stack' }, h('h3', {}, 'Your mastery'), meter(st?.mastery ?? null), st?.due ? h('div', { class: 'small muted' }, `Next review: ${new Date(st.due).toLocaleDateString()}`) : null, st?.changedInApp ? h('div', { class: 'pill warn' }, 'changed in your app recently') : null),
        lessons.length ? h('div', { class: 'card' }, h('h3', {}, 'Lessons'), h('ul', {}, lessons.map((l) => h('li', {}, h('a', { href: `#/p/${slug}/l/${l.id}` }, l.title))))) : null,
        prereqs.length ? h('div', { class: 'card' }, h('h3', {}, 'Builds on'), h('ul', {}, prereqs.map((p) => h('li', {}, h('a', { href: `#/p/${slug}/c/${encodeURIComponent(p.id)}` }, p.title))))) : null,
        cap.risk ? h('div', { class: 'card small' }, h('strong', {}, 'Risk if misunderstood: '), cap.risk, cap.riskNote ? ` - ${cap.riskNote}` : '') : null
      )
    )
  );
}
