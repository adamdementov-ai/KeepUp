/**
 * KeepUp adaptive engine. Pure functions over (course, inventory, progress).
 * The rules are documented for course authors in docs/06-adaptive-engine.md;
 * keep the two in sync.
 *
 *  - Mastery: one number 0..1 per capability, an exponential moving average of the
 *    scores of activities that assess that capability.
 *  - Spaced review: a Leitner box (1..5) per capability. Passing a lesson moves the
 *    box up, failing resets it to 1. The box sets the next review date.
 *  - Branching: when a lesson finishes, its `branches` are checked in order and the
 *    first whose `when` matches picks the next lesson. Otherwise `next`, otherwise
 *    the next lesson in the track sequence.
 *  - App change decay: when a recheck marks capabilities as changed, their mastery
 *    is reduced and they become due for review immediately.
 */

export const REVIEW_INTERVAL_DAYS = [1, 3, 7, 16, 35];
const FIRST_EXPOSURE_FACTOR = 0.85;
const LEARNING_RATE = 0.4;
const CHANGE_DECAY = 0.7; // mastery multiplier when the app changed under a capability
const DAY = 86400000;

export function emptyProgress() {
  return {
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    activeTrack: null,
    capabilities: {},
    lessons: {},
    activities: {},
    tracks: {},
    path: [],
    appliedChangeSets: [],
  };
}

export function normalizeProgress(p) {
  const base = emptyProgress();
  if (!p || p.schemaVersion !== 1) return base;
  return { ...base, ...p };
}

// ---- lookups -------------------------------------------------------------

export function lessonById(course, id) {
  return course?.lessons?.find((l) => l.id === id) || null;
}

export function lessonActivities(lesson) {
  return (lesson?.sections || []).filter((s) => s.type === 'activity' && s.activity).map((s) => s.activity);
}

export function gradedActivities(lesson) {
  return lessonActivities(lesson).filter((a) => a.type !== 'playground' && (a.weight ?? 1) > 0);
}

export function activityCapabilities(activity, lesson) {
  return activity.capabilities?.length ? activity.capabilities : lesson.capabilities || [];
}

export function trackSequence(course, trackId) {
  const t = course?.tracks?.find((x) => x.id === trackId);
  if (t?.sequence?.length) return t.sequence.filter((id) => lessonById(course, id));
  // Fallback: lessons tagged with the track, in file order; "mixed" = all non-optional lessons.
  return (course?.lessons || [])
    .filter((l) => !l.optional && (trackId === 'mixed' || l.track === trackId))
    .map((l) => l.id);
}

export function mastery(progress, capId) {
  return progress.capabilities[capId]?.mastery ?? null;
}

export function lessonState(progress, lessonId) {
  return progress.lessons[lessonId] || null;
}

export function isDone(progress, lessonId) {
  const s = progress.lessons[lessonId]?.status;
  return s === 'completed' || s === 'skipped';
}

// ---- recording -----------------------------------------------------------

export function recordActivity(progress, lesson, activity, result) {
  const key = `${lesson.id}/${activity.id}`;
  const prev = progress.activities[key];
  progress.activities[key] = {
    score: clamp01(result.score),
    attempts: (prev?.attempts || 0) + 1,
    response: result.response ?? null,
    feedback: result.feedback ?? null,
    at: new Date().toISOString(),
  };
  const ls = (progress.lessons[lesson.id] ||= { status: 'in-progress', attempts: 0 });
  if (ls.status !== 'completed') ls.status = 'in-progress';

  // Mastery moves on every graded submission.
  if (activity.type !== 'playground' && (activity.weight ?? 1) > 0) {
    for (const capId of activityCapabilities(activity, lesson)) {
      updateMastery(progress, capId, clamp01(result.score));
    }
  }
}

function updateMastery(progress, capId, score) {
  const c = (progress.capabilities[capId] ||= { mastery: null, attempts: 0, box: 1, due: null });
  c.mastery = c.mastery === null ? score * FIRST_EXPOSURE_FACTOR : c.mastery + LEARNING_RATE * (score - c.mastery);
  c.mastery = round3(c.mastery);
  c.attempts++;
  c.lastSeen = new Date().toISOString();
}

/** Lesson score = weighted mean of graded activity scores (unanswered = 0). */
export function lessonScore(progress, lesson) {
  const acts = gradedActivities(lesson);
  if (!acts.length) return 1;
  let total = 0;
  let weight = 0;
  for (const a of acts) {
    const w = a.weight ?? 1;
    total += w * (progress.activities[`${lesson.id}/${a.id}`]?.score ?? 0);
    weight += w;
  }
  return round3(total / weight);
}

export function allAnswered(progress, lesson) {
  return gradedActivities(lesson).every((a) => progress.activities[`${lesson.id}/${a.id}`]);
}

// ---- branching -----------------------------------------------------------

function evalWhen(when, ctx) {
  if (!when || when.always) return true;
  const checks = {
    scoreBelow: (v) => ctx.score < v,
    scoreAtLeast: (v) => ctx.score >= v,
    activityScoreBelow: ({ activity, value }) => (ctx.activityScore(activity) ?? 0) < value,
    activityScoreAtLeast: ({ activity, value }) => (ctx.activityScore(activity) ?? 0) >= value,
    masteryBelow: ({ capability, value }) => (mastery(ctx.progress, capability) ?? 0) < value,
    masteryAtLeast: ({ capability, value }) => (mastery(ctx.progress, capability) ?? 0) >= value,
    attemptsAtLeast: (v) => ctx.attempts >= v,
  };
  return Object.entries(when).every(([k, v]) => (checks[k] ? checks[k](v) : false));
}

/**
 * Finish a lesson: compute its score, update review boxes, choose the next lesson.
 * Returns { score, passed, branch, nextLessonId, reason }.
 */
export function completeLesson(progress, course, lesson, trackId) {
  const score = lessonScore(progress, lesson);
  const passScore = lesson.passScore ?? course.defaults?.passScore ?? 0.7;
  const passed = score >= passScore;
  const ls = (progress.lessons[lesson.id] ||= { attempts: 0 });
  ls.attempts = (ls.attempts || 0) + 1;
  ls.lastScore = score;
  ls.bestScore = Math.max(ls.bestScore ?? 0, score);
  ls.status = 'completed';
  ls.completedAt = new Date().toISOString();

  // Spaced review: per capability, using the activities in this lesson that assess it.
  const perCap = {};
  for (const a of gradedActivities(lesson)) {
    const s = progress.activities[`${lesson.id}/${a.id}`]?.score ?? 0;
    for (const capId of activityCapabilities(a, lesson)) (perCap[capId] ||= []).push(s);
  }
  for (const capId of lesson.capabilities || []) perCap[capId] ||= [score];
  for (const [capId, scores] of Object.entries(perCap)) {
    const c = (progress.capabilities[capId] ||= { mastery: null, attempts: 0, box: 1 });
    const avg = scores.reduce((x, y) => x + y, 0) / scores.length;
    c.box = avg >= passScore ? Math.min(5, (c.box || 1) + 1) : 1;
    c.due = new Date(Date.now() + REVIEW_INTERVAL_DAYS[c.box - 1] * DAY).toISOString();
  }

  const ctx = {
    score,
    progress,
    attempts: ls.attempts,
    activityScore: (id) => progress.activities[`${lesson.id}/${id}`]?.score,
  };
  const branch = (lesson.branches || []).find((b) => evalWhen(b.when, ctx)) || null;

  const tstate = (progress.tracks[trackId] ||= { pending: null });
  let target = branch ? branch.goto : lesson.next || '$next';
  let reason = branch
    ? branch.label || defaultBranchLabel(branch)
    : passed
      ? 'Passed - continuing the track.'
      : 'Below the pass mark. Continuing, and this lesson will come back for review soon.';

  if (target === '$return') target = tstate.returnTo || '$next';
  if (target === '$end') target = null;

  const seq = trackSequence(course, trackId);
  if (target === '$next') {
    target = seq.find((id) => !isDone(progress, id)) || null;
  } else if (target) {
    // Remember where to come back to after a detour that is not part of the spine.
    // Resume after the lesson that branched, not at the first gap anywhere in the track.
    if (!seq.includes(target)) {
      const after = seq.slice(seq.indexOf(lesson.id) + 1);
      tstate.returnTo = after.find((id) => !isDone(progress, id) && id !== target) || seq.find((id) => !isDone(progress, id) && id !== target) || null;
    }
    // Jumping forward along the spine skips the lessons in between.
    const from = seq.indexOf(lesson.id);
    const to = seq.indexOf(target);
    if (branch?.kind === 'skip' && from !== -1 && to > from + 1) {
      for (const id of seq.slice(from + 1, to)) {
        if (!isDone(progress, id)) progress.lessons[id] = { ...(progress.lessons[id] || {}), status: 'skipped' };
      }
    }
  }

  // Only a matched branch pins the next lesson; otherwise the track sequence decides.
  tstate.pending = branch && target ? target : null;
  // Where the result card pointed, so the dashboard's "Up next" agrees with it.
  tstate.resume = !branch && target && !isDone(progress, target) ? target : null;
  progress.path.push({ lessonId: lesson.id, trackId, score, at: ls.completedAt, branch: branch?.id || null, next: target });
  return { score, passed, passScore, branch, nextLessonId: target, reason };
}

function defaultBranchLabel(b) {
  return (
    {
      remediate: 'Recommended: a short refresher before moving on.',
      deepen: 'Strong result - here is a deeper dive.',
      skip: 'Strong result - skipping ahead past material you already know.',
      advance: 'Moving on.',
    }[b.kind] || 'Next lesson chosen from your result.'
  );
}

// ---- recommendations ------------------------------------------------------

/** What should the learner do next in this track? */
export function recommend(progress, course, trackId) {
  const tstate = progress.tracks[trackId] || {};
  const seq = trackSequence(course, trackId);
  const reviews = dueReviews(progress, course, trackId);

  if (tstate.pending && lessonById(course, tstate.pending)) {
    return { lessonId: tstate.pending, kind: 'branch', reason: 'Chosen by your last lesson result.', reviews };
  }
  if (tstate.resume && lessonById(course, tstate.resume) && !isDone(progress, tstate.resume)) {
    return { lessonId: tstate.resume, kind: 'sequence', reason: 'Continuing from your last lesson.', reviews };
  }
  const nextId = seq.find((id) => !isDone(progress, id));
  if (nextId) {
    const lesson = lessonById(course, nextId);
    const missing = (lesson.prerequisites || []).filter((p) => !isDone(progress, p));
    return {
      lessonId: nextId,
      kind: 'sequence',
      reason: missing.length ? `Next in the track (recommended first: ${missing.join(', ')}).` : 'Next in the track.',
      reviews,
    };
  }
  if (reviews.length) return { lessonId: reviews[0].lessonId, kind: 'review', reason: `Review due: ${reviews[0].capabilityId}`, reviews };
  return { lessonId: null, kind: 'complete', reason: 'Track complete. Nothing due for review right now.', reviews };
}

export function dueReviews(progress, course, trackId) {
  const now = Date.now();
  const inTrack = new Set(trackSequence(course, trackId));
  const out = [];
  for (const [capId, c] of Object.entries(progress.capabilities)) {
    if (!c.due || Date.parse(c.due) > now) continue;
    const lessons = (course.lessons || []).filter((l) => (l.capabilities || []).includes(capId));
    const lesson = lessons.find((l) => inTrack.has(l.id)) || (trackId === 'mixed' ? lessons[0] : null);
    if (lesson) out.push({ capabilityId: capId, lessonId: lesson.id, mastery: c.mastery, due: c.due });
  }
  return out.sort((a, b) => (a.mastery ?? 0) - (b.mastery ?? 0));
}

// ---- app change decay ----------------------------------------------------

/**
 * inventory.history[] entries written by keepup-recheck carry an id and the ids of
 * capabilities that changed. Apply each change set once.
 */
export function applyChangeSets(progress, inventory) {
  const applied = new Set(progress.appliedChangeSets || []);
  const changed = [];
  for (const h of inventory?.history || []) {
    if (!h.id || applied.has(h.id)) continue;
    for (const capId of [...(h.changed || []), ...(h.added || [])]) {
      const c = progress.capabilities[capId];
      if (c && c.mastery !== null) {
        c.mastery = round3(c.mastery * CHANGE_DECAY);
        c.box = 1;
        c.due = new Date().toISOString();
        c.changedInApp = h.id;
        changed.push(capId);
      }
    }
    applied.add(h.id);
  }
  progress.appliedChangeSets = [...applied];
  return changed;
}

// ---- helpers -------------------------------------------------------------

export function masteryClass(m) {
  if (m === null || m === undefined) return '';
  if (m >= 0.8) return 'good';
  if (m >= 0.5) return 'warn';
  return 'bad';
}

function clamp01(x) {
  const n = Number(x);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
}
function round3(x) {
  return Math.round(x * 1000) / 1000;
}
