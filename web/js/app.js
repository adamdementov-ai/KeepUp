/**
 * KeepUp browser app: hash router + views. Layout: docs/10-ui-design.md
 *   #/                         projects
 *   #/p/<slug>                 dashboard (tracks, up next, lessons, skills, filters)
 *   #/p/<slug>/tree            skill tree
 *   #/p/<slug>/path            learning path (lessons and branches)
 *   #/p/<slug>/reviews         reviews due and the review schedule
 *   #/p/<slug>/l/<lessonId>    lesson player
 *   #/p/<slug>/c/<capId>       capability detail + AI explanation
 */
import { api } from './api.js';
import { h, md, toast, put, swap } from './markdown.js';
import * as A from './adaptive.js';
import { renderActivity, explainPanel } from './activities.js';
import { renderVisual } from './visuals.js';
import { renderSkillTree, renderLearningPath, masteryState, lessonState, describeWhen } from './graph.js';

const app = document.getElementById('app');
const nav = document.getElementById('mainnav');
const switcher = document.getElementById('project-switch');
const menuBtn = document.getElementById('menu-btn');
const cache = new Map(); // slug -> { inventory, course, progress, status }
const ui = new Map(); // slug -> { filters, techFilter }
let projectsList = null;

function svgIcon(d, sw) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) s.setAttribute(k, String(v));
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', d);
  s.append(p);
  return s;
}
const icon = {
  check: () => svgIcon('M5 12l5 5 9-10', 3),
  circleCheck: () => svgIcon('M7 12l3.5 3.5L17 9M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z', 2.2),
  sun: () => svgIcon('M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z', 2),
  moon: () => svgIcon('M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z', 2),
  alert: () => svgIcon('M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z', 2),
};

// ---- theme -------------------------------------------------------------------------
const themeBtn = document.getElementById('theme-toggle');
const isDark = () => getComputedStyle(document.documentElement).getPropertyValue('color-scheme').trim() === 'dark';
function syncThemeButton() {
  const dark = isDark();
  themeBtn.replaceChildren(dark ? icon.sun() : icon.moon());
  themeBtn.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
}
try {
  const t = localStorage.getItem('keepup-theme');
  if (t) document.documentElement.dataset.theme = t;
} catch {}
syncThemeButton();
themeBtn.addEventListener('click', () => {
  document.documentElement.dataset.theme = isDark() ? 'light' : 'dark';
  try {
    localStorage.setItem('keepup-theme', document.documentElement.dataset.theme);
  } catch {}
  syncThemeButton();
  route();
});

// ---- mobile menu ---------------------------------------------------------------------
menuBtn.addEventListener('click', () => {
  const open = !nav.classList.contains('open');
  nav.classList.toggle('open', open);
  menuBtn.setAttribute('aria-expanded', String(open));
  menuBtn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
});
function closeMenu() {
  nav.classList.remove('open');
  menuBtn.setAttribute('aria-expanded', 'false');
  menuBtn.setAttribute('aria-label', 'Open menu');
}

// ---- AI status pill ------------------------------------------------------------------
let aiStatus = null;
api
  .aiStatus()
  .then((s) => {
    aiStatus = s;
    paintAiPills();
  })
  .catch(() => {});
function paintAiPills() {
  if (!aiStatus) return;
  for (const pill of document.querySelectorAll('.ai-pill')) {
    pill.textContent = aiStatus.mode === 'cli' ? `AI: ${aiStatus.provider}` : 'AI: queue mode';
    pill.className = `ai-pill ${aiStatus.mode === 'cli' ? 'cli' : 'queue'}`;
    pill.title =
      aiStatus.mode === 'cli'
        ? `Live grading and explanations run through your local ${aiStatus.provider} CLI, on your own subscription.`
        : `${aiStatus.reason || ''} Requests are queued; ask your coding AI to run the keepup-grade skill to answer them.`;
  }
}

// ---- project switcher ----------------------------------------------------------------
switcher.addEventListener('change', () => {
  if (switcher.value) location.hash = `#/p/${switcher.value}`;
});
async function loadProjects() {
  if (!projectsList) projectsList = (await api.projects()).projects;
  return projectsList;
}
function paintSwitcher(slug) {
  const list = projectsList || [];
  for (const sel of document.querySelectorAll('.project-switch')) {
    sel.hidden = !slug || list.length === 0;
    swap(sel, list.map((p) => h('option', { value: p.slug, selected: p.slug === slug }, p.name)));
  }
}

// ---- navigation -------------------------------------------------------------------------
function setNav(slug, active) {
  if (!slug) {
    swap(nav, h('a', { href: '#/', 'aria-current': 'page' }, 'Projects'));
    paintSwitcher(null);
    return;
  }
  const tabs = [
    ['dashboard', 'Dashboard', `#/p/${slug}`],
    ['tree', 'Skill tree', `#/p/${slug}/tree`],
    ['path', 'Learning path', `#/p/${slug}/path`],
    ['reviews', 'Reviews', `#/p/${slug}/reviews`],
  ];
  const d = cache.get(slug);
  const due = d?.course ? A.dueReviews(d.progress, d.course, 'mixed').length : 0;
  const extra = h('div', { class: 'nav-extra' }, h('span', { class: 'ai-pill' }, 'AI: …'), h('select', { class: 'project-switch', 'aria-label': 'Project', onchange: (e) => (location.hash = `#/p/${e.target.value}`) }));
  swap(
    nav,
    tabs.map(([id, label, href]) => h('a', { href, 'aria-current': id === active ? 'page' : null }, label, id === 'reviews' && due ? h('span', { class: 'pill warn', style: { marginLeft: '8px', padding: '0 7px' }, 'aria-label': `${due} due` }, String(due)) : null)),
    extra
  );
  paintSwitcher(slug);
  paintAiPills();
}

// ---- data ----------------------------------------------------------------------------
async function load(slug) {
  if (cache.has(slug)) return cache.get(slug);
  const b = await api.project(slug);
  const progress = A.normalizeProgress(b.progress);
  const changed = A.applyChangeSets(progress, b.inventory);
  const entry = { ...b, progress };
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
  }, 250);
}

function uiState(slug) {
  if (!ui.has(slug)) ui.set(slug, { filters: { status: new Set(), level: new Set(), tech: new Set() }, techFilter: new Set() });
  return ui.get(slug);
}

// ---- router ---------------------------------------------------------------------------
let routeSeq = 0;
window.addEventListener('hashchange', () => route({ scrollTop: true }));
route();

async function route({ scrollTop = false } = {}) {
  const seq = ++routeSeq;
  closeMenu();
  const parts = location.hash.replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean).map(decodeURIComponent);
  try {
    await loadProjects().catch(() => []);
    if (parts[0] === 'p' && parts[1]) {
      const slug = parts[1];
      if (!cache.has(slug)) swap(app, loadingView());
      const d = await load(slug);
      if (seq !== routeSeq) return; // a newer navigation won
      if (parts[2] === 'l' && parts[3]) lessonView(slug, d, parts[3]);
      else if (parts[2] === 'c' && parts[3]) capabilityView(slug, d, parts[3]);
      else if (parts[2] === 'tree') treeView(slug, d);
      else if (parts[2] === 'path') pathView(slug, d);
      else if (parts[2] === 'reviews') reviewsView(slug, d);
      else if (!parts[2]) projectView(slug, d);
      else notFound(`There is no page called "${parts[2]}".`, slug);
    } else if (!parts.length) {
      await homeView();
    } else notFound('That page does not exist.');
  } catch (e) {
    if (seq !== routeSeq) return;
    setNav(null);
    document.title = 'Error · KeepUp';
    swap(app, h('div', { class: 'wrap' }, h('div', { class: 'banner bad', role: 'alert' }, icon.alert(), h('div', {}, h('strong', {}, 'Something went wrong. '), e.message, ' ', h('a', { href: '#/' }, 'Back to projects')))));
  } finally {
    if (seq === routeSeq) {
      if (scrollTop) window.scrollTo(0, 0);
      app.focus({ preventScroll: true });
    }
  }
}

function loadingView() {
  return h('div', { class: 'wrap', 'aria-busy': 'true' }, h('div', { class: 'skeleton', style: { height: '32px', width: '40%', marginBottom: '16px' } }), h('div', { class: 'skeleton', style: { height: '140px', marginBottom: '16px' } }), h('div', { class: 'skeleton', style: { height: '320px' } }));
}

function notFound(msg, slug) {
  setNav(slug || null, null);
  document.title = 'Not found · KeepUp';
  swap(app, h('div', { class: 'wrap' }, h('div', { class: 'card not-found stack' }, h('h1', {}, 'Page not found'), h('p', { class: 'muted' }, msg), h('a', { class: 'btn primary', href: slug ? `#/p/${slug}` : '#/' }, slug ? 'Back to the dashboard' : 'Back to projects'))));
}

function pageHead({ crumbs, title, summary, aside, below }) {
  document.title = `${title} · KeepUp`;
  return h(
    'div',
    { class: 'page-head' },
    h(
      'div',
      { class: 'page-head-inner' },
      crumbs ? h('nav', { class: 'crumbs', 'aria-label': 'Breadcrumb' }, crumbs.flatMap((c, i) => [i ? h('span', { 'aria-hidden': 'true' }, '/') : null, c.href ? h('a', { href: c.href }, c.label) : h('span', { 'aria-current': 'page' }, c.label)])) : null,
      h('div', { class: 'spread', style: { alignItems: 'flex-end' } }, h('div', { class: 'stack', style: { minWidth: 0, flex: '1 1 420px' } }, h('h1', {}, title), summary ? h('p', {}, summary) : null), aside || null),
      below || null
    )
  );
}

const trackLabel = (t) => (t === 'architecture' ? 'Architecture' : t === 'language' ? 'Language' : 'Mixed');
const levelLabel = (l) => (l ? l[0].toUpperCase() + l.slice(1) : '');
const pct = (x) => `${Math.round((x || 0) * 100)}%`;

function statusPill(st) {
  if (!st) return null;
  const map = { fresh: ['good', 'Up to date with your app'], stale: ['warn', 'Your app changed'], 'course-outdated': ['warn', 'Course needs an update'], 'project-missing': ['bad', 'Project folder not found'], 'no-inventory': ['warn', 'Not scanned yet'], example: ['accent', 'Bundled example'] };
  const [cls, label] = map[st.state] || ['', st.state];
  return h('span', { class: `pill ${cls}`, title: st.message || '' }, cls === 'good' ? icon.check() : null, label);
}

function projectBanners(d) {
  const out = [];
  const { status, inventory } = d;
  if (status && !['fresh', 'example'].includes(status.state)) out.push(h('div', { class: 'banner warn', role: 'status' }, icon.alert(), h('div', {}, h('strong', {}, 'Heads up: '), status.message)));
  // Stays up while skills that changed in the app are still waiting for review (not just once).
  const changed = Object.entries(d.progress.capabilities).filter(([, c]) => c.changedInApp && c.due && Date.parse(c.due) <= Date.now());
  if (changed.length) {
    out.push(h('div', { class: 'banner info', role: 'status' }, h('div', {}, h('strong', {}, 'Your app changed. '), `${changed.length} skill${changed.length === 1 ? ' you had practised was' : 's you had practised were'} affected and ${changed.length === 1 ? 'is' : 'are'} due for review. `, h('a', { href: `#/p/${d.slug}/reviews` }, 'Review now'))));
  }
  const last = inventory?.history?.[inventory.history.length - 1];
  if (last?.summary && inventory.history.length > 1) out.push(h('div', { class: 'banner info' }, h('div', {}, h('strong', {}, `Latest recheck (${(last.scannedAt || '').slice(0, 10)}): `), last.summary)));
  return out;
}

// ---- views: home -------------------------------------------------------------------------
async function homeView() {
  setNav(null);
  const projects = await loadProjects();
  const cards = projects.map((p) =>
    h(
      'a',
      { class: 'card project-card', href: `#/p/${p.slug}` },
      h('div', { class: 'spread' }, h('h3', {}, p.name), p.isExample ? h('span', { class: 'pill accent' }, 'Example') : statusPill(p.status)),
      p.summary ? h('p', { class: 'muted small', style: { margin: 0 } }, p.summary) : null,
      h('div', { class: 'row' }, p.technologies.slice(0, 8).map((t) => h('span', { class: 'chip' }, t))),
      h('div', { class: 'small muted' }, `${p.capabilityCount} skills · ${p.lessonCount} lessons`)
    )
  );
  swap(
    app,
    pageHead({ title: 'Your projects', summary: 'Each project was scanned by your own coding AI. KeepUp turns what it found into lessons that adapt to how you do.' }),
    h(
      'div',
      { class: 'wrap stack' },
      projects.length ? h('div', { class: 'grid' }, cards) : h('div', { class: 'card empty' }, h('h2', {}, 'No projects yet'), h('p', { class: 'muted' }, 'Follow the steps below to add your first one.')),
      h(
        'div',
        { class: 'card' },
        h('h2', { style: { marginTop: 0 } }, 'Add a project'),
        h('div', {
          class: 'prose',
          html: md(
            [
              'Keep KeepUp **next to** your project folders, for example `~/code/KeepUp` and `~/code/my-app`.',
              '',
              '1. Open your coding AI (Claude Code, Codex, Gemini CLI, Cursor…) **in the KeepUp folder**.',
              '2. Ask it: `Run the keepup-scan skill on ../my-app` (Claude Code: `/keepup-scan ../my-app`).',
              '3. Then: `Run keepup-build-course for my-app`.',
              '4. Refresh this page.',
              '',
              'When your app changes later, ask for `keepup-recheck`. KeepUp updates your skills and lessons and schedules reviews for what changed.',
            ].join('\n')
          ),
        })
      )
    )
  );
}

// ---- views: dashboard ------------------------------------------------------------------------
function projectView(slug, d) {
  const { inventory, course, progress, status } = d;
  const name = inventory?.project?.name || slug;
  setNav(slug, 'dashboard');
  const head = pageHead({
    crumbs: [{ label: 'Projects', href: '#/' }, { label: name }],
    title: name,
    summary: inventory?.project?.summary,
    aside: statusPill(status),
    below: h('div', { class: 'row' }, (inventory?.technologies || []).filter((t) => t.id !== 'architecture').map((t) => h('span', { class: 'chip' }, t.name))),
  });

  if (!course) {
    swap(app, head, h('div', { class: 'wrap' }, ...projectBanners(d), h('div', { class: 'card empty' }, h('h2', {}, 'No course yet'), h('p', { class: 'muted' }, 'Ask your coding AI to run ', h('span', { class: 'kbd' }, 'keepup-build-course'), ` for ${slug}.`), inventory ? h('a', { class: 'btn outline', href: `#/p/${slug}/tree` }, 'See the skills it found') : null)));
    return;
  }

  const tracks = course.tracks?.length ? course.tracks : [{ id: 'mixed', title: 'Everything' }];
  const trackId = tracks.some((t) => t.id === progress.activeTrack) ? progress.activeTrack : tracks[0].id;
  const st = uiState(slug);

  const trackCards = h(
    'div',
    { class: 'tracks', role: 'group', 'aria-label': 'Tracks' },
    tracks.map((t) => {
      const seq = A.trackSequence(course, t.id);
      const done = seq.filter((id) => A.isDone(progress, id)).length;
      const frac = seq.length ? done / seq.length : 0;
      return h(
        'button',
        {
          type: 'button',
          class: 'track-card',
          'aria-pressed': String(t.id === trackId),
          'data-track': t.id,
          onclick: () => {
            progress.activeTrack = t.id;
            save(slug);
            projectView(slug, d);
            document.querySelector(`.track-card[data-track="${t.id}"]`)?.focus();
          },
        },
        h('span', { class: 't-title' }, t.title, t.id === trackId ? h('span', { class: 'badge-current' }, 'CURRENT') : null),
        h('span', { class: 't-desc' }, t.description || ''),
        h('span', { class: 't-progress' }, h('span', { class: 'meter-label' }, h('span', {}, `${done} of ${seq.length} lessons`), h('span', {}, pct(frac))), h('span', { class: 'meter', 'aria-hidden': 'true' }, h('span', { style: { width: pct(frac) } })))
      );
    })
  );

  const rec = A.recommend(progress, course, trackId);
  const recLesson = rec.lessonId ? A.lessonById(course, rec.lessonId) : null;
  const lastPath = progress.path[progress.path.length - 1];
  const nextCard = h(
    'section',
    { class: 'card next-card', 'aria-labelledby': 'next-title', 'data-testid': 'up-next' },
    h(
      'div',
      { class: 'n-body' },
      h('span', { class: 'eyebrow' }, rec.kind === 'branch' ? 'Up next · chosen by your last result' : rec.kind === 'review' ? 'Review due' : rec.kind === 'complete' ? 'All caught up' : 'Up next'),
      h('span', { class: 'n-title', id: 'next-title' }, recLesson ? recLesson.title : 'Track complete'),
      h('span', { class: 'muted' }, recLesson ? (rec.kind === 'branch' && lastPath ? branchReason(course, lastPath) : recLesson.summary || rec.reason) : rec.reason)
    ),
    recLesson ? h('a', { class: 'btn primary', href: `#/p/${slug}/l/${recLesson.id}` }, A.isDone(progress, recLesson.id) ? 'Review lesson' : 'Start lesson') : h('a', { class: 'btn outline', href: `#/p/${slug}/tree` }, 'Open the skill tree')
  );

  // lessons + filters
  const seq = A.trackSequence(course, trackId);
  const techOf = (l) => [...new Set((l.capabilities || []).map((c) => inventory?.capabilities?.find((x) => x.id === c)?.technology).filter(Boolean))];
  const statusOf = (id) => {
    const s = progress.lessons[id]?.status;
    return s === 'completed' ? 'completed' : s === 'skipped' ? 'skipped' : s === 'in-progress' ? 'in-progress' : 'not-started';
  };
  const matches = (l) => {
    const f = st.filters;
    if (f.status.size && !f.status.has(statusOf(l.id))) return false;
    if (f.level.size && !f.level.has(l.level)) return false;
    if (f.tech.size && !techOf(l).some((t) => f.tech.has(t))) return false;
    return true;
  };
  const rows = seq.map((id, i) => ({ l: A.lessonById(course, id), n: i + 1 })).filter(({ l }) => matches(l)).map(({ l, n }) => lessonRow(slug, d, l, n, rec.lessonId));
  const minutes = seq.reduce((s, id) => s + (A.lessonById(course, id).estimatedMinutes || 10), 0);
  const done = seq.filter((id) => A.isDone(progress, id)).length;
  const activeFilters = st.filters.status.size + st.filters.level.size + st.filters.tech.size;
  const lessonsSection = h(
    'section',
    { 'aria-labelledby': 'lessons-h', class: 'stack' },
    h('div', { class: 'section-head' }, h('h2', { id: 'lessons-h' }, `${tracks.find((t) => t.id === trackId)?.title || 'Track'} lessons`), h('span', { class: 'small muted' }, activeFilters ? `Showing ${rows.length} of ${seq.length}` : `${done} of ${seq.length} complete · about ${fmtMinutes(minutes)} in total`)),
    rows.length
      ? h('div', { class: 'lesson-rows', 'data-testid': 'lesson-rows' }, rows)
      : h('div', { class: 'card empty-filter' }, 'No lessons match these filters. ', h('button', { type: 'button', class: 'linkish', onclick: () => (clearFilters(st), projectView(slug, d)) }, 'Clear filters'))
  );

  // rail
  const caps = (inventory?.capabilities || []).filter((c) => c.status !== 'removed');
  const states = caps.map((c) => masteryState(progress, c.id).cls);
  const strong = states.filter((s) => s === 'strong').length;
  const developing = states.filter((s) => s === 'developing').length;
  const weak = states.filter((s) => s === 'weak').length;
  const assessed = strong + developing + weak;
  const total = caps.length || 1;
  const skillsCard = h(
    'section',
    { class: 'card', 'aria-labelledby': 'skills-h', 'data-testid': 'skills-card' },
    h('h3', { id: 'skills-h' }, 'Your skills'),
    h('div', { class: 'row', style: { gap: '14px', marginBottom: '12px', flexWrap: 'nowrap' } }, h('span', { class: 'stat-big' }, String(assessed), h('span', {}, ` / ${caps.length}`)), h('span', { class: 'small muted', style: { lineHeight: 1.35 } }, 'skills assessed', h('br'), assessed ? [strong && `${strong} strong`, developing && `${developing} developing`, weak && `${weak} weak`].filter(Boolean).join(', ') : 'Finish a lesson to start')),
    h('div', { class: 'meter', role: 'img', 'aria-label': `${strong} strong, ${developing} developing, ${weak} weak, ${caps.length - assessed} not yet assessed` }, h('span', { class: 'good', style: { width: pct(strong / total) } }), h('span', { class: 'warn', style: { width: pct(developing / total) } }), h('span', { class: 'bad', style: { width: pct(weak / total) } })),
    h('div', { style: { marginTop: '12px' } }, h('a', { href: `#/p/${slug}/tree`, style: { fontWeight: 600, fontSize: '14px' } }, 'Open the skill tree'))
  );
  const reviews = A.dueReviews(progress, course, trackId).slice(0, 4);
  const upcoming = Object.entries(progress.capabilities)
    .filter(([, c]) => c.due && Date.parse(c.due) > Date.now())
    .sort((a, b) => Date.parse(a[1].due) - Date.parse(b[1].due))
    .slice(0, Math.max(0, 3 - reviews.length));
  const capTitle = (id) => inventory?.capabilities?.find((c) => c.id === id)?.title || id;
  const reviewCard = h(
    'section',
    { class: 'card', 'aria-labelledby': 'review-h' },
    h('h3', { id: 'review-h' }, 'Due for review'),
    reviews.length || upcoming.length
      ? h(
          'ul',
          { class: 'rail-list' },
          reviews.map((r) => h('li', {}, h('a', { href: `#/p/${slug}/l/${r.lessonId}` }, h('span', {}, capTitle(r.capabilityId)), h('span', { style: { color: 'var(--bad)', fontWeight: 600, flex: 'none' } }, 'now')))),
          upcoming.map(([id, c]) => h('li', {}, h('a', { href: `#/p/${slug}/c/${encodeURIComponent(id)}` }, h('span', {}, capTitle(id)), h('span', { class: 'muted', style: { flex: 'none' } }, relDays(c.due)))))
        )
      : h('p', { class: 'small muted', style: { margin: 0 } }, 'Nothing yet. Skills you practise come back here on a spaced schedule.')
  );

  const lessonsAll = seq.map((id) => A.lessonById(course, id));
  const count = (pred) => lessonsAll.filter(pred).length;
  const box = (group, value, label, n) =>
    h(
      'label',
      {},
      h('input', {
        type: 'checkbox',
        checked: st.filters[group].has(value),
        'data-filter': `${group}:${value}`,
        onchange: (e) => {
          e.target.checked ? st.filters[group].add(value) : st.filters[group].delete(value);
          projectView(slug, d);
          document.querySelector(`input[data-filter="${group}:${value}"]`)?.focus();
        },
      }),
      label,
      h('span', { class: 'count' }, String(n))
    );
  const techs = [...new Set(lessonsAll.flatMap(techOf))];
  const techName = (id) => inventory?.technologies?.find((t) => t.id === id)?.name || id;
  const filterCard = h(
    'section',
    { class: 'card filters', 'aria-labelledby': 'filter-h', 'data-testid': 'filters' },
    h('div', { class: 'spread', style: { marginBottom: '10px' } }, h('h3', { id: 'filter-h', style: { margin: 0, fontFamily: 'var(--font)', fontSize: '15px' } }, 'Filter lessons'), activeFilters ? h('button', { type: 'button', class: 'linkish small', onclick: () => (clearFilters(st), projectView(slug, d)) }, 'Clear') : null),
    h('fieldset', {}, h('legend', { class: 'eyebrow' }, 'Status'), [['not-started', 'Not started'], ['in-progress', 'In progress'], ['completed', 'Completed'], ['skipped', 'Skipped']].map(([v, l]) => box('status', v, l, count((x) => statusOf(x.id) === v)))),
    h('fieldset', {}, h('legend', { class: 'eyebrow' }, 'Level'), ['foundational', 'intermediate', 'advanced'].map((v) => box('level', v, levelLabel(v), count((x) => x.level === v)))),
    techs.length ? h('fieldset', {}, h('legend', { class: 'eyebrow' }, 'Technology'), techs.map((t) => box('tech', t, techName(t), count((x) => techOf(x).includes(t))))) : null
  );

  swap(
    app,
    head,
    h(
      'div',
      { class: 'wrap' },
      ...projectBanners(d),
      h('section', { 'aria-labelledby': 'tracks-h', class: 'stack' }, h('h2', { id: 'tracks-h', style: { margin: 0, fontSize: '1.2rem' } }, 'Choose a track'), trackCards),
      h('div', { class: 'layout', style: { marginTop: '28px' } }, h('div', { class: 'main-col' }, nextCard, lessonsSection), h('aside', { class: 'rail', 'aria-label': 'Progress and filters' }, skillsCard, reviewCard, filterCard))
    )
  );
}

function clearFilters(st) {
  st.filters.status.clear();
  st.filters.level.clear();
  st.filters.tech.clear();
}

function branchReason(course, last) {
  const lesson = A.lessonById(course, last.lessonId);
  const b = lesson?.branches?.find((x) => x.id === last.branch);
  if (!b) return 'Chosen by your last lesson result.';
  return `${b.label || 'Chosen by your last lesson result.'} (You scored ${pct(last.score)} on “${lesson.title}”.)`;
}

function fmtMinutes(m) {
  if (m < 60) return `${m} min`;
  const hrs = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${hrs} h ${rest} min` : `${hrs} h`;
}

function relDays(iso) {
  const days = Math.round((Date.parse(iso) - Date.now()) / 86400000);
  if (days <= 0) return 'today';
  if (days === 1) return 'tomorrow';
  return `in ${days} days`;
}

function lessonRow(slug, d, l, n, nextId) {
  const { progress, inventory } = d;
  const ls = progress.lessons[l.id];
  const state = lessonState(progress, d.course, l.id, nextId);
  const skills = (l.capabilities || []).length;
  const numCls = state.cls === 'done' || state.cls === 'partial' ? state.cls : state.cls === 'next' ? 'next' : state.cls === 'skipped' ? 'skipped' : '';
  let action;
  if (ls?.status === 'completed') action = h('span', { class: `l-status${state.cls === 'partial' ? ' partial' : ''}` }, icon.circleCheck(), state.label);
  else if (ls?.status === 'skipped') action = h('span', { class: 'l-status skipped' }, 'Skipped · ', h('a', { href: `#/p/${slug}/l/${l.id}` }, 'open'));
  else action = h('a', { class: `btn ${l.id === nextId ? 'primary' : 'outline'}`, href: `#/p/${slug}/l/${l.id}`, 'aria-label': `${ls?.status === 'in-progress' ? 'Continue' : 'Start'}: ${l.title}` }, ls?.status === 'in-progress' ? 'Continue' : 'Start lesson');
  const capNames = (l.capabilities || []).map((c) => inventory?.capabilities?.find((x) => x.id === c)?.title).filter(Boolean);
  return h(
    'article',
    { class: `lesson-row${l.id === nextId ? ' is-next' : ''}`, 'data-lesson': l.id },
    h('span', { class: `l-num ${numCls}`, 'aria-hidden': 'true' }, numCls === 'done' || numCls === 'partial' ? icon.check() : String(n)),
    h(
      'div',
      { class: 'l-body' },
      h('a', { class: 'l-title', href: `#/p/${slug}/l/${l.id}` }, l.title),
      h(
        'div',
        { class: 'l-meta' },
        h('span', { class: `lvl ${l.level}` }, levelLabel(l.level)),
        h('span', {}, trackLabel(l.track)),
        h('span', {}, `${l.estimatedMinutes || 10} min`),
        h('span', { title: capNames.join(', ') }, `${skills} skill${skills === 1 ? '' : 's'}`),
        l.status === 'new' ? h('span', { class: 'pill accent' }, 'New') : l.status === 'updated' ? h('span', { class: 'pill warn' }, 'Updated') : null
      )
    ),
    h('div', { class: 'l-action' }, action)
  );
}

// ---- views: skill tree --------------------------------------------------------------------
function treeView(slug, d) {
  const { inventory, course, progress } = d;
  setNav(slug, 'tree');
  if (!inventory) return notFound('This project has not been scanned yet.', slug);
  const st = uiState(slug);
  const caps = inventory.capabilities.filter((c) => c.status !== 'removed');
  const techs = [...new Set(caps.map((c) => c.technology))];
  const techName = (id) => inventory.technologies?.find((t) => t.id === id)?.name || id;
  const holder = h('div', { class: 'graph-scroll', tabindex: '0', role: 'region', 'aria-label': 'Skill tree (scrollable)' });
  const treeHint = h('p', { class: 'graph-hint', hidden: true }, 'Scroll sideways to see every step.');
  const draw = () => swap(holder, renderSkillTree({ slug, inventory, course, progress, techFilter: st.techFilter }));
  const filterBar = h(
    'div',
    { class: 'tech-filter', role: 'group', 'aria-label': 'Highlight a technology' },
    techs.map((t) =>
      h(
        'button',
        {
          type: 'button',
          'aria-pressed': String(st.techFilter.has(t)),
          onclick: (e) => {
            st.techFilter.has(t) ? st.techFilter.delete(t) : st.techFilter.add(t);
            e.currentTarget.setAttribute('aria-pressed', String(st.techFilter.has(t)));
            draw();
          },
        },
        techName(t)
      )
    )
  );
  draw();
  const assessed = caps.filter((c) => masteryState(progress, c.id).cls !== 'unseen').length;
  swap(
    app,
    pageHead({ crumbs: [{ label: 'Projects', href: '#/' }, { label: inventory.project?.name || slug, href: `#/p/${slug}` }, { label: 'Skill tree' }], title: 'Skill tree', summary: `${caps.length} skills this app needs, ${assessed} assessed so far. Arrows point from a prerequisite to what builds on it.` }),
    h(
      'div',
      { class: 'wrap' },
      h('div', { class: 'graph-toolbar' }, h('div', { class: 'legend', role: 'list', 'aria-label': 'Legend' }, legendItem('strong', 'Strong'), legendItem('developing', 'Developing or review due'), legendItem('weak', 'Weak'), legendItem('unseen', 'Not yet'))),
      h('div', { class: 'graph-toolbar' }, h('span', { class: 'eyebrow' }, 'Highlight'), filterBar),
      holder,
      treeHint,
      h('p', { class: 'graph-hint' }, 'Hover or focus a skill to trace what it depends on and what it unlocks. Select it to see where your app uses it.')
    )
  );
  scrollAids(holder, treeHint);
}

/** Show a hint when a graph scrolls sideways, and bring the learner's current card into view. */
function scrollAids(holder, hint, focusSelector) {
  requestAnimationFrame(() => {
    const scrollable = holder.scrollWidth > holder.clientWidth + 2;
    hint.hidden = !scrollable;
    const el = focusSelector && holder.querySelector(focusSelector);
    if (scrollable && el) holder.scrollLeft = Math.max(0, el.offsetLeft - holder.clientWidth / 2 + el.offsetWidth / 2);
  });
}

function legendItem(cls, label) {
  return h('span', { role: 'listitem' }, h('i', { class: `swatch ${cls}`, 'aria-hidden': 'true' }), label);
}

// ---- views: learning path ----------------------------------------------------------------
function pathView(slug, d) {
  const { course, progress, inventory } = d;
  setNav(slug, 'path');
  if (!course) return notFound('This project has no course yet.', slug);
  const tracks = course.tracks || [];
  const trackId = tracks.some((t) => t.id === progress.activeTrack) ? progress.activeTrack : tracks[0]?.id || 'mixed';
  const tabs = h(
    'div',
    { class: 'tech-filter', role: 'group', 'aria-label': 'Track' },
    tracks.map((t) => h('button', { type: 'button', 'aria-pressed': String(t.id === trackId), onclick: () => ((progress.activeTrack = t.id), save(slug), pathView(slug, d)) }, t.title))
  );
  const inTrack = new Set(A.trackSequence(course, trackId));
  const pathHolder = h('div', { class: 'graph-scroll', tabindex: '0', role: 'region', 'aria-label': 'Learning path (scrollable)' }, renderLearningPath({ slug, inventory, course, progress, trackId }));
  const pathHint = h('p', { class: 'graph-hint', hidden: true }, 'Scroll sideways to see the whole track. It starts at your next lesson.');
  const branches = course.lessons.filter((l) => inTrack.has(l.id)).flatMap((l) => (l.branches || []).map((b) => ({ l, b })));
  swap(
    app,
    pageHead({ crumbs: [{ label: 'Projects', href: '#/' }, { label: inventory?.project?.name || slug, href: `#/p/${slug}` }, { label: 'Learning path' }], title: 'Learning path', summary: 'The top row is the main track. Optional lessons below appear only when your score sends you there.' }),
    h(
      'div',
      { class: 'wrap' },
      h('div', { class: 'graph-toolbar' }, h('span', { class: 'eyebrow' }, 'Track'), tabs),
      h('div', { class: 'graph-toolbar' }, h('div', { class: 'legend', role: 'list', 'aria-label': 'Legend' }, legendItem('strong', 'Completed'), legendItem('developing', 'Completed below the pass mark'), legendItem('next', 'Up next'), legendItem('unseen', 'Not started'))),
      pathHolder,
      pathHint,
      branches.length
        ? h(
            'section',
            { class: 'card', style: { marginTop: '20px' }, 'aria-labelledby': 'branch-h' },
            h('h3', { id: 'branch-h' }, 'How this track adapts'),
            h(
              'ul',
              { class: 'adapt-list' },
              branches.map(({ l, b }) => {
                const target = b.goto.startsWith('$') ? null : A.lessonById(course, b.goto);
                return h('li', {}, h('span', { class: `pill ${b.kind === 'remediate' ? 'bad' : b.kind === 'deepen' ? 'arch' : 'lang'}` }, b.kind || 'branch'), `After “${l.title}”, if ${describeWhen(b.when, inventory)}: `, target ? h('a', { href: `#/p/${slug}/l/${target.id}` }, target.title) : b.goto);
              })
            )
          )
        : null
    )
  );
  scrollAids(pathHolder, pathHint, '.node.next');
}

// ---- views: reviews --------------------------------------------------------------------------
function reviewsView(slug, d) {
  const { course, progress, inventory } = d;
  setNav(slug, 'reviews');
  if (!course) return notFound('This project has no course yet.', slug);
  const due = A.dueReviews(progress, course, 'mixed');
  const cap = (id) => inventory?.capabilities?.find((c) => c.id === id);
  const scheduled = Object.entries(progress.capabilities).filter(([, c]) => c.due && Date.parse(c.due) > Date.now()).sort((a, b) => Date.parse(a[1].due) - Date.parse(b[1].due));
  swap(
    app,
    pageHead({ crumbs: [{ label: 'Projects', href: '#/' }, { label: inventory?.project?.name || slug, href: `#/p/${slug}` }, { label: 'Reviews' }], title: 'Reviews', summary: 'KeepUp brings skills back on a spaced schedule, and straight away when your app changes under them.' }),
    h(
      'div',
      { class: 'wrap stack' },
      h(
        'section',
        { class: 'stack', 'aria-labelledby': 'due-h' },
        h('h2', { id: 'due-h', style: { margin: 0, fontSize: '1.2rem' } }, `Due now (${due.length})`),
        due.length
          ? h('div', { class: 'lesson-rows' }, due.map((r) => h('article', { class: 'lesson-row' }, h('div', { class: 'l-body' }, h('a', { class: 'l-title', href: `#/p/${slug}/c/${encodeURIComponent(r.capabilityId)}` }, cap(r.capabilityId)?.title || r.capabilityId), h('div', { class: 'l-meta' }, h('span', {}, `Mastery ${pct(r.mastery)}`), progress.capabilities[r.capabilityId]?.changedInApp ? h('span', { class: 'pill warn' }, 'Changed in your app') : null)), h('div', { class: 'l-action' }, h('a', { class: 'btn primary', href: `#/p/${slug}/l/${r.lessonId}` }, 'Review now')))))
          : h('div', { class: 'card' }, h('p', { class: 'muted', style: { margin: 0 } }, 'Nothing is due right now.'))
      ),
      h(
        'section',
        { class: 'card', 'aria-labelledby': 'sched-h' },
        h('h3', { id: 'sched-h' }, 'Coming up'),
        scheduled.length
          ? h('ul', { class: 'rail-list' }, scheduled.map(([id, c]) => h('li', {}, h('a', { href: `#/p/${slug}/c/${encodeURIComponent(id)}` }, h('span', {}, cap(id)?.title || id), h('span', { class: 'muted', style: { flex: 'none' } }, relDays(c.due))))))
          : h('p', { class: 'muted', style: { margin: 0 } }, 'Finish a lesson and its skills will be scheduled here.')
      )
    )
  );
}

// ---- views: lesson ------------------------------------------------------------------------------
function lessonView(slug, d, lessonId) {
  const { course, inventory, progress } = d;
  const lesson = A.lessonById(course, lessonId);
  setNav(slug, 'path');
  if (!lesson) return notFound(`There is no lesson "${lessonId}" in this course.`, slug);
  document.title = `${lesson.title} · KeepUp`;
  const trackId = progress.activeTrack || 'mixed';
  const graded = A.gradedActivities(lesson);

  const dots = h('div', { class: 'progress-dots', 'aria-hidden': 'true' });
  const count = h('span', { class: 'small muted', 'data-testid': 'lesson-count' });
  const paintProgress = () => {
    const answered = graded.filter((a) => progress.activities[`${lesson.id}/${a.id}`]);
    swap(
      dots,
      graded.map((a) => {
        const r = progress.activities[`${lesson.id}/${a.id}`];
        return h('span', { class: r ? (r.score >= 0.7 ? 'done' : 'partial') : '' });
      })
    );
    count.textContent = graded.length ? `${answered.length} of ${graded.length} answered` : 'Reading only';
  };

  const header = h(
    'div',
    { class: 'lesson-head' },
    h(
      'div',
      { class: 'lesson-head-inner' },
      h('nav', { class: 'crumbs', 'aria-label': 'Breadcrumb' }, h('a', { href: '#/' }, 'Projects'), h('span', { 'aria-hidden': 'true' }, '/'), h('a', { href: `#/p/${slug}` }, inventory?.project?.name || slug), h('span', { 'aria-hidden': 'true' }, '/'), h('span', { 'aria-current': 'page' }, lesson.title)),
      count,
      dots
    )
  );

  const capPills = (lesson.capabilities || []).map((cid) => {
    const c = inventory?.capabilities?.find((x) => x.id === cid);
    return h('a', { class: `pill ${c?.track === 'architecture' ? 'arch' : 'lang'}`, href: `#/p/${slug}/c/${encodeURIComponent(cid)}` }, c?.title || cid);
  });
  const missing = (lesson.prerequisites || []).filter((p) => !A.isDone(progress, p));
  const finish = h('div', { 'data-testid': 'finish' });

  const refreshFinish = () => {
    paintProgress();
    const answered = graded.filter((a) => progress.activities[`${lesson.id}/${a.id}`]).length;
    const ready = answered >= graded.length;
    const btn = h('button', { class: 'btn primary', type: 'button', disabled: !ready }, A.isDone(progress, lesson.id) ? 'Finish again' : 'Finish lesson');
    btn.addEventListener('click', () => {
      const r = A.completeLesson(progress, course, lesson, trackId);
      save(slug);
      const next = r.nextLessonId ? A.lessonById(course, r.nextLessonId) : null;
      swap(
        finish,
        h(
          'section',
          { class: 'card result-card stack', 'aria-live': 'polite', 'data-testid': 'result' },
          h('div', { class: 'spread' }, h('h2', { style: { margin: 0 } }, `Lesson score: ${pct(r.score)}`), h('span', { class: r.passed ? 'pill good' : 'pill warn' }, r.passed ? 'Passed' : `Below the ${pct(r.passScore)} pass mark`)),
          h('div', { class: 'branch-note' }, r.reason),
          h('div', { class: 'row' }, next ? h('a', { class: 'btn primary', href: `#/p/${slug}/l/${next.id}` }, `Next: ${next.title}`) : null, h('a', { class: 'btn', href: `#/p/${slug}` }, 'Back to the dashboard'), h('a', { class: 'btn ghost', href: `#/p/${slug}/path` }, 'See your path'))
        )
      );
      finish.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    swap(finish, h('div', { class: 'card finish-bar' }, h('div', {}, h('strong', {}, graded.length ? `${answered} of ${graded.length} activities answered` : 'No graded activities'), h('div', { class: 'small muted' }, ready ? 'Ready when you are.' : 'Answer every activity to finish. Your first attempt is what counts.')), btn));
  };

  const hasWide = (lesson.sections || []).some((s) => s.type === 'activity' && s.activity?.type === 'code-exercise');
  const sections = (lesson.sections || []).map((s) => {
    const wide = s.type === 'activity' && s.activity?.type === 'code-exercise';
    return h('section', { class: `lesson-section${wide ? ' wide' : ''}` }, renderSection(s, { slug, lesson, progress, onChange: () => (save(slug), refreshFinish()) }));
  });
  refreshFinish();

  swap(
    app,
    header,
    h(
      'article',
      { class: `lesson${hasWide ? ' has-wide' : ''}` },
      h(
        'div',
        { class: 'narrow' },
        h('div', { class: 'lesson-meta' }, h('span', { class: `lvl ${lesson.level}` }, levelLabel(lesson.level)), h('span', {}, trackLabel(lesson.track)), h('span', {}, `${lesson.estimatedMinutes || 10} min`), lesson.optional ? h('span', { class: 'pill arch' }, 'Optional') : null),
        h('h1', {}, lesson.title),
        h('div', { class: 'row' }, capPills),
        missing.length ? h('div', { class: 'banner warn', style: { marginTop: '14px' } }, icon.alert(), h('div', {}, 'Recommended first: ', missing.map((m, i) => [i ? ', ' : '', h('a', { href: `#/p/${slug}/l/${m}` }, A.lessonById(course, m)?.title || m)]))) : null,
        lesson.objectives?.length ? h('div', { class: 'card', style: { marginTop: '16px' } }, h('strong', {}, 'By the end you should be able to:'), h('ul', { style: { margin: '8px 0 0' } }, lesson.objectives.map((o) => h('li', {}, o)))) : null
      ),
      sections,
      h('div', { class: 'narrow' }, finish, h('div', { style: { marginTop: '20px' } }, explainPanel(slug, { lessonId: lesson.id, capabilityId: lesson.capabilities?.[0], placeholder: 'Stuck on something in this lesson? Ask your coding AI.' })))
    )
  );
}

function renderSection(s, ctx) {
  switch (s.type) {
    case 'markdown':
      return h('div', { class: 'prose', html: md(s.markdown) });
    case 'callout':
      return h('div', { class: `banner ${s.tone === 'warning' ? 'warn' : s.tone === 'success' ? 'good' : 'info'}` }, h('div', {}, s.title ? h('strong', {}, s.title + ' ') : null, h('div', { class: 'prose', html: md(s.markdown) })));
    case 'code':
      return h('figure', { style: { margin: 0 } }, s.file ? h('figcaption', { class: 'code-ref' }, `${s.file}${s.lines ? ` · lines ${s.lines}` : ''}`) : null, h('pre', {}, h('code', {}, s.code)), s.caption ? h('div', { class: 'small muted prose', style: { marginTop: '6px' }, html: md(s.caption) }) : null);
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

// ---- views: capability ----------------------------------------------------------------------------
function capabilityView(slug, d, capId) {
  const { inventory, course, progress } = d;
  setNav(slug, 'tree');
  const cap = inventory?.capabilities?.find((c) => c.id === capId);
  if (!cap) return notFound(`There is no skill "${capId}" in this project.`, slug);
  const st = progress.capabilities[capId];
  const ms = masteryState(progress, capId);
  const lessons = (course?.lessons || []).filter((l) => (l.capabilities || []).includes(capId));
  const prereqs = (cap.prerequisites || []).map((p) => inventory.capabilities.find((c) => c.id === p)).filter(Boolean);
  const unlocks = inventory.capabilities.filter((c) => (c.prerequisites || []).includes(capId));
  const tech = inventory.technologies?.find((t) => t.id === cap.technology);
  const linkList = (list) => h('ul', { class: 'rail-list' }, list.map((p) => h('li', {}, h('a', { href: `#/p/${slug}/c/${encodeURIComponent(p.id)}` }, h('span', {}, p.title), h('span', { class: 'muted', style: { flex: 'none' } }, masteryState(progress, p.id).label)))));

  swap(
    app,
    pageHead({
      crumbs: [{ label: 'Projects', href: '#/' }, { label: inventory.project?.name || slug, href: `#/p/${slug}` }, { label: 'Skill tree', href: `#/p/${slug}/tree` }, { label: cap.title }],
      title: cap.title,
      below: h('div', { class: 'row' }, h('span', { class: `pill ${cap.track === 'architecture' ? 'arch' : 'lang'}` }, trackLabel(cap.track)), tech ? h('span', { class: 'chip' }, tech.name) : null, h('span', { class: `lvl ${cap.level} small` }, levelLabel(cap.level)), cap.risk === 'high' ? h('span', { class: 'pill bad' }, 'High risk if misunderstood') : null),
    }),
    h(
      'div',
      { class: 'wrap' },
      h(
        'div',
        { class: 'layout' },
        h(
          'div',
          { class: 'main-col' },
          h('section', { class: 'card stack' }, h('div', { class: 'prose', html: md(cap.description) }), cap.whyItMatters ? h('div', { class: 'banner info', style: { margin: 0 } }, h('div', {}, h('strong', {}, 'Why it matters in your app: '), cap.whyItMatters)) : null, cap.riskNote ? h('p', { class: 'small muted', style: { margin: 0 } }, cap.riskNote) : null),
          cap.evidence?.length ? h('section', { class: 'card', 'aria-labelledby': 'ev-h' }, h('h3', { id: 'ev-h' }, 'Where your app uses this'), h('ul', { class: 'evidence' }, cap.evidence.map((e) => h('li', {}, h('code', {}, `${e.file}${e.lines ? `:${e.lines}` : ''}`), e.note ? h('span', { class: 'muted' }, ` · ${e.note}`) : null)))) : null,
          explainPanel(slug, { capabilityId: capId })
        ),
        h(
          'aside',
          { class: 'rail' },
          h('section', { class: 'card stack', 'aria-labelledby': 'm-h' }, h('h3', { id: 'm-h' }, 'Your mastery'), h('div', { class: `node ${ms.cls}`, style: { position: 'static', boxShadow: 'none', minHeight: '44px' } }, h('b', {}, ms.label)), st?.due ? h('div', { class: 'small muted' }, `Next review ${relDays(st.due)} (${new Date(st.due).toLocaleDateString()})`) : null, st?.changedInApp ? h('span', { class: 'pill warn' }, 'Changed in your app recently') : null),
          lessons.length ? h('section', { class: 'card' }, h('h3', {}, 'Lessons'), h('ul', { class: 'rail-list' }, lessons.map((l) => h('li', {}, h('a', { href: `#/p/${slug}/l/${l.id}` }, h('span', {}, l.title), h('span', { class: 'muted', style: { flex: 'none' } }, progress.lessons[l.id]?.status === 'completed' ? 'done' : l.optional ? 'optional' : '')))))) : null,
          prereqs.length ? h('section', { class: 'card' }, h('h3', {}, 'Builds on'), linkList(prereqs)) : null,
          unlocks.length ? h('section', { class: 'card' }, h('h3', {}, 'Unlocks'), linkList(unlocks)) : null
        )
      )
    )
  );
}
