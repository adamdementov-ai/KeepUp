// Tests for scripts/validate.js. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { validateProject, runJsExercise, findCycle } = require('../scripts/validate.js');

const WS = path.join(__dirname, '..', 'workspace');

test('the bundled example validates cleanly', () => {
  const r = validateProject('example-waitlist');
  assert.deepEqual(r.errors, []);
});

test('broken references are reported', () => {
  const slug = 'zz-validate-test';
  const dir = path.join(WS, slug);
  fs.mkdirSync(dir, { recursive: true });
  try {
    const inv = JSON.parse(fs.readFileSync(path.join(WS, 'example-waitlist/inventory.json'), 'utf8'));
    const course = JSON.parse(fs.readFileSync(path.join(WS, 'example-waitlist/course.json'), 'utf8'));
    inv.project.slug = slug;
    course.project = slug;
    inv.capabilities[0].prerequisites.push('nope.missing');
    course.lessons[1].branches[0].goto = 'no-such-lesson';
    course.tracks[0].sequence.push('js-async-refresher');
    fs.writeFileSync(path.join(dir, 'inventory.json'), JSON.stringify(inv));
    fs.writeFileSync(path.join(dir, 'course.json'), JSON.stringify(course));
    const r = validateProject(slug);
    assert.ok(r.errors.some((e) => e.includes('unknown prerequisite nope.missing')));
    assert.ok(r.errors.some((e) => e.includes('goto unknown lesson no-such-lesson')));
    assert.ok(r.errors.some((e) => e.includes('optional lesson js-async-refresher must not be in a sequence')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('cycle detection', () => {
  assert.deepEqual(findCycle([['a', ['b']], ['b', ['c']], ['c', ['a']]]), ['a', 'b', 'c', 'a']);
  assert.equal(findCycle([['a', ['b']], ['b', []]]), null);
});

test('exercise runner: passing and failing code', async () => {
  const tests = [{ name: 'adds', code: 'assert.equal(add(2, 3), 5);' }];
  const ok = await runJsExercise('javascript', 'export function add(a, b) { return a + b; }', tests);
  assert.equal(ok.results[0].passed, true);
  const bad = await runJsExercise('javascript', 'function add(a, b) { return a - b; }', tests);
  assert.equal(bad.results[0].passed, false);
});
