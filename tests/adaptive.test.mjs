// Unit tests for the adaptive engine (web/js/adaptive.js). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import * as A from '../web/js/adaptive.js';

const mc = (id, caps) => ({ type: 'activity', activity: { id, type: 'multiple-choice', prompt: 'q', options: [], ...(caps ? { capabilities: caps } : {}) } });
const course = {
  defaults: { passScore: 0.7 },
  tracks: [
    { id: 'language', sequence: ['l1', 'l2', 'l3', 'l4'] },
    { id: 'mixed', sequence: ['l1', 'a1', 'l2'] },
  ],
  lessons: [
    { id: 'l1', track: 'language', capabilities: ['c.one'], sections: [mc('q1'), mc('q2')],
      branches: [{ id: 'weak', when: { scoreBelow: 0.6 }, goto: 'r1', kind: 'remediate' }, { id: 'fly', when: { scoreAtLeast: 1 }, goto: 'l4', kind: 'skip' }] },
    { id: 'r1', track: 'language', optional: true, capabilities: ['c.one'], sections: [mc('q1')], next: '$return' },
    { id: 'l2', track: 'language', capabilities: ['c.two'], sections: [mc('q1')] },
    { id: 'l3', track: 'language', capabilities: ['c.three'], sections: [mc('q1')] },
    { id: 'l4', track: 'language', capabilities: ['c.four'], sections: [mc('q1')] },
    { id: 'a1', track: 'architecture', capabilities: ['c.arch'], sections: [mc('q1')] },
  ],
};
const L = (id) => A.lessonById(course, id);
const answer = (p, lessonId, scores) => {
  const lesson = L(lessonId);
  A.lessonActivities(lesson).forEach((a, i) => A.recordActivity(p, lesson, a, { score: scores[i] }));
};

test('mastery: first exposure is discounted, later answers move it by the learning rate', () => {
  const p = A.emptyProgress();
  answer(p, 'l2', [1]);
  assert.equal(A.mastery(p, 'c.two'), 0.85);
  answer(p, 'l2', [0]);
  assert.equal(A.mastery(p, 'c.two'), 0.51);
});

test('lesson score is the weighted mean, unanswered counts as zero', () => {
  const p = A.emptyProgress();
  const lesson = L('l1');
  A.recordActivity(p, lesson, A.lessonActivities(lesson)[0], { score: 1 });
  assert.equal(A.lessonScore(p, lesson), 0.5);
  assert.equal(A.allAnswered(p, lesson), false);
});

test('remediate branch detours and $return comes back to the spine', () => {
  const p = A.emptyProgress();
  answer(p, 'l1', [0, 1]);
  const r = A.completeLesson(p, course, L('l1'), 'language');
  assert.equal(r.branch.id, 'weak');
  assert.equal(r.nextLessonId, 'r1');
  assert.equal(A.recommend(p, course, 'language').lessonId, 'r1');
  answer(p, 'r1', [1]);
  const r2 = A.completeLesson(p, course, L('r1'), 'language');
  assert.equal(r2.nextLessonId, 'l2');
  assert.equal(A.recommend(p, course, 'language').lessonId, 'l2');
});

test('skip branch marks the lessons in between as skipped', () => {
  const p = A.emptyProgress();
  answer(p, 'l1', [1, 1]);
  const r = A.completeLesson(p, course, L('l1'), 'language');
  assert.equal(r.nextLessonId, 'l4');
  assert.equal(p.lessons.l2.status, 'skipped');
  assert.equal(p.lessons.l3.status, 'skipped');
  assert.equal(A.recommend(p, course, 'language').lessonId, 'l4');
});

test('no branch: $next follows the current track sequence', () => {
  const p = A.emptyProgress();
  answer(p, 'l1', [1, 0.6]);
  const r = A.completeLesson(p, course, L('l1'), 'mixed');
  assert.equal(r.branch, null);
  assert.equal(r.nextLessonId, 'a1');
  assert.equal(p.tracks.mixed.pending, null);
});

test('leitner boxes: pass moves up and schedules further out, fail resets', () => {
  const p = A.emptyProgress();
  answer(p, 'l2', [1]);
  A.completeLesson(p, course, L('l2'), 'language');
  assert.equal(p.capabilities['c.two'].box, 2);
  const days = (Date.parse(p.capabilities['c.two'].due) - Date.now()) / 86400000;
  assert.ok(days > 2.9 && days < 3.1);
  answer(p, 'l2', [0]);
  A.completeLesson(p, course, L('l2'), 'language');
  assert.equal(p.capabilities['c.two'].box, 1);
});

test('due reviews are surfaced once the track is done', () => {
  const p = A.emptyProgress();
  for (const id of ['l1', 'a1', 'l2']) {
    answer(p, id, [0.8, 0.8]);
    A.completeLesson(p, course, L(id), 'mixed');
  }
  p.capabilities['c.two'].due = new Date(Date.now() - 1000).toISOString();
  const rec = A.recommend(p, course, 'mixed');
  assert.equal(rec.kind, 'review');
  assert.equal(rec.lessonId, 'l2');
});

test('app-change decay applies each history entry once', () => {
  const p = A.emptyProgress();
  answer(p, 'l2', [1]);
  const inv = { history: [{ id: 'scan-1' }, { id: 'recheck-2', changed: ['c.two', 'c.unseen'] }] };
  assert.deepEqual(A.applyChangeSets(p, inv), ['c.two']);
  assert.equal(A.mastery(p, 'c.two'), 0.595);
  assert.equal(p.capabilities['c.two'].box, 1);
  assert.deepEqual(A.applyChangeSets(p, inv), []);
});

test('mastery conditions in branches', () => {
  const c2 = structuredClone(course);
  c2.lessons[2].branches = [{ id: 'm', when: { masteryBelow: { capability: 'c.one', value: 0.5 } }, goto: 'r1', kind: 'remediate' }];
  const p = A.emptyProgress();
  answer(p, 'l2', [1]);
  const r = A.completeLesson(p, c2, A.lessonById(c2, 'l2'), 'language');
  assert.equal(r.nextLessonId, 'r1'); // c.one never assessed -> mastery 0
});

test('$return resumes after the lesson that branched, even if earlier lessons are unfinished', () => {
  const p = A.emptyProgress();
  answer(p, 'l1', [0, 0]); // learner jumped straight to l1's remediation path...
  const c2 = structuredClone(course);
  c2.tracks[0].sequence = ['l0', 'l1', 'l2'];
  c2.lessons.push({ id: 'l0', track: 'language', capabilities: ['c.zero'], sections: [mc('q1')] });
  const r = A.completeLesson(p, c2, A.lessonById(c2, 'l1'), 'language');
  assert.equal(r.nextLessonId, 'r1');
  answer(p, 'r1', [1]);
  assert.equal(A.completeLesson(p, c2, A.lessonById(c2, 'r1'), 'language').nextLessonId, 'l2', 'not back to the unfinished l0');
});

test('recommend agrees with where the last result card pointed', () => {
  const p = A.emptyProgress();
  const c2 = structuredClone(course);
  c2.tracks[0].sequence = ['l0', 'l1', 'l2'];
  c2.lessons.push({ id: 'l0', track: 'language', capabilities: ['c.zero'], sections: [mc('q1')] });
  answer(p, 'l1', [0, 0]);
  A.completeLesson(p, c2, A.lessonById(c2, 'l1'), 'language');
  answer(p, 'r1', [1]);
  const r = A.completeLesson(p, c2, A.lessonById(c2, 'r1'), 'language');
  assert.equal(A.recommend(p, c2, 'language').lessonId, r.nextLessonId);
});
