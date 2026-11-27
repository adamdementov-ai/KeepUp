'use strict';
/**
 * End-to-end UI tests in a real browser (Chromium via Playwright).
 *   npm run test:e2e            screenshots land in tests/e2e/screenshots/
 *
 * Each audit() call also takes a screenshot; review them after UI changes.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, devices } = require('playwright');
const H = require('./harness');

const SLUG = 'example-waitlist';
let browser;
let server;
let ws;

test.before(async () => {
  ws = H.makeWorkspace({ progress: await H.seededProgress() });
  H.addStaleProject(ws);
  server = await H.startServer(ws);
  browser = await chromium.launch();
});
test.after(async () => {
  await browser?.close();
  server?.stop();
});

const go = async (page, hash) => {
  await page.goto(server.url + hash);
  await page.waitForSelector('#app .wrap, #app .lesson', { timeout: 10000 });
  await H.settle(page);
};
const ok = (problems) => assert.deepEqual(problems, [], `\n  - ${problems.join('\n  - ')}`);

// ---------------------------------------------------------------------------- sweeps

const ROUTES = [
  ['home', '#/'],
  ['dashboard', `#/p/${SLUG}`],
  ['tree', `#/p/${SLUG}/tree`],
  ['path', `#/p/${SLUG}/path`],
  ['reviews', `#/p/${SLUG}/reviews`],
  ['lesson-visuals', `#/p/${SLUG}/l/arch-request-flow`],
  ['lesson-exercise', `#/p/${SLUG}/l/js-async`],
  ['lesson-chart', `#/p/${SLUG}/l/arch-cloud-run`],
  ['capability', `#/p/${SLUG}/c/js.async-await`],
  ['stale-dashboard', '#/p/stale-app'],
  ['not-found', `#/p/${SLUG}/nope`],
];

for (const [scheme, label] of [['light', 'light'], ['dark', 'dark']]) {
  test(`every page is clean on desktop (${label})`, async () => {
    const page = await H.newPage(browser, { colorScheme: scheme });
    const problems = [];
    for (const [name, hash] of ROUTES) {
      await go(page, hash);
      for (const p of await H.audit(page, `desktop-${label}-${name}`)) problems.push(`${name}: ${p}`);
    }
    await page.context().close();
    ok(problems);
  });
}

test('every page is clean on a phone (iPhone 13, dark)', async () => {
  const page = await H.newPage(browser, { device: devices['iPhone 13'], colorScheme: 'dark' });
  const problems = [];
  for (const [name, hash] of ROUTES) {
    await go(page, hash);
    for (const p of await H.audit(page, `phone-${name}`, { axe: false })) problems.push(`${name}: ${p}`);
  }
  await page.context().close();
  ok(problems);
});

// ---------------------------------------------------------------------------- shell

test('header: tabs mark the current section, menu works on a phone, theme persists', async () => {
  const page = await H.newPage(browser);
  await go(page, `#/p/${SLUG}/tree`);
  assert.equal(await page.locator('#mainnav a[aria-current="page"]').innerText(), 'Skill tree');
  await page.locator('#mainnav a', { hasText: 'Learning path' }).click();
  await page.waitForSelector('[data-testid="learning-path"]');
  assert.match(await page.locator('#mainnav a[aria-current="page"]').innerText(), /Learning path/);
  assert.equal(await page.title(), 'Learning path · KeepUp');

  // theme toggle persists across reloads
  await page.click('#theme-toggle');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  assert.equal(await page.getAttribute('#theme-toggle', 'aria-label'), 'Switch to light theme');
  await page.reload();
  await page.waitForSelector('[data-testid="learning-path"]');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  await page.context().close();

  const phone = await H.newPage(browser, { device: devices['iPhone 13'] });
  await go(phone, `#/p/${SLUG}`);
  assert.equal(await phone.isVisible('#mainnav a[href$="/tree"]'), false, 'nav hidden behind the menu on a phone');
  await phone.click('#menu-btn');
  assert.equal(await phone.getAttribute('#menu-btn', 'aria-expanded'), 'true');
  await phone.screenshot({ path: path.join(H.SHOTS, 'phone-menu-open.png') });
  ok(await H.audit(phone, 'phone-menu-open-audit', { axe: false, fullPage: false }));
  await phone.locator('#mainnav a', { hasText: 'Skill tree' }).click();
  await phone.waitForSelector('[data-testid="skill-tree"]');
  assert.equal(await phone.getAttribute('#menu-btn', 'aria-expanded'), 'false', 'menu closes after navigating');
  await phone.context().close();
});

test('loading state shows a skeleton, not a blank page', async () => {
  const page = await H.newPage(browser, { apiDelayMs: 1200 });
  await page.goto(server.url + `#/p/${SLUG}`);
  await page.waitForSelector('.skeleton');
  await page.screenshot({ path: path.join(H.SHOTS, 'transient-loading-skeleton.png') });
  await page.waitForSelector('[data-testid="up-next"]', { timeout: 10000 });
  assert.equal(await page.locator('.skeleton').count(), 0);
  await page.context().close();
});

// ---------------------------------------------------------------------------- dashboard

test('dashboard: up next explains the branch, tracks switch, filters narrow the list', async () => {
  const page = await H.newPage(browser);
  await go(page, `#/p/${SLUG}`);
  const next = page.locator('[data-testid="up-next"]');
  assert.match(await next.innerText(), /Refresher: the event loop/);
  assert.match(await next.innerText(), /chosen by your last result/i);
  assert.match(await next.innerText(), /You scored \d+% on “Promises/);

  assert.equal(await page.locator('.track-card').count(), 3);
  assert.equal(await page.locator('.lesson-row').count(), 10);
  await page.locator('.track-card[data-track="architecture"]').click();
  assert.equal(await page.getAttribute('.track-card[data-track="architecture"]', 'aria-pressed'), 'true');
  assert.equal(await page.locator('.lesson-row').count(), 4);
  assert.match(await page.locator('#lessons-h').innerText(), /Architecture lessons/);
  await page.screenshot({ path: path.join(H.SHOTS, 'interaction-track-architecture.png'), fullPage: true });

  await page.locator('.track-card[data-track="mixed"]').click();
  await page.check('input[data-filter="status:completed"]');
  assert.equal(await page.locator('.lesson-row').count(), 2, 'two lessons completed');
  assert.match(await page.locator('.section-head .small').innerText(), /Showing 2 of 10/);
  await page.check('input[data-filter="level:intermediate"]');
  assert.equal(await page.locator('.lesson-row').count(), 0);
  assert.match(await page.locator('.empty-filter').innerText(), /No lessons match/);
  await page.screenshot({ path: path.join(H.SHOTS, 'interaction-filters-empty.png'), fullPage: true });
  await page.locator('.empty-filter button', { hasText: 'Clear filters' }).click();
  assert.equal(await page.locator('.lesson-row').count(), 10);

  const skills = await page.locator('[data-testid="skills-card"]').innerText();
  assert.match(skills, /3\s*\/ 15/);
  ok(await H.audit(page, 'dashboard-after-interaction'));
  await page.context().close();
});

// ---------------------------------------------------------------------------- skill tree

test('skill tree: every capability once, prerequisite arrows, highlight and filter', async () => {
  const page = await H.newPage(browser);
  await go(page, `#/p/${SLUG}/tree`);
  const inv = JSON.parse(fs.readFileSync(path.join(H.ROOT, 'workspace', SLUG, 'inventory.json'), 'utf8'));
  assert.equal(await page.locator('.graph .node').count(), inv.capabilities.length);
  const prereqEdges = inv.capabilities.reduce((n, c) => n + c.prerequisites.length, 0);
  assert.equal(await page.locator('.graph path.edge').count(), prereqEdges);
  assert.equal(await page.getAttribute('[data-cap="html.semantic-structure"]', 'data-state'), 'developing', 'html is strong but its review is due');
  assert.equal(await page.getAttribute('[data-cap="css.flexbox-layout"]', 'data-state'), 'strong');
  assert.equal(await page.getAttribute('[data-cap="js.async-await"]', 'data-state'), 'weak');
  assert.equal(await page.getAttribute('[data-cap="arch.stateless-scaling"]', 'data-state'), 'unseen');

  // Each arrow should start at the right edge of its prerequisite and end at the left edge of its dependent.
  const geometry = await page.evaluate(() => {
    const bad = [];
    const g = document.querySelector('.graph').getBoundingClientRect();
    for (const p of document.querySelectorAll('.graph path.edge')) {
      const len = p.getTotalLength();
      const a = p.getPointAtLength(0);
      const b = p.getPointAtLength(len);
      const hit = (pt) => [...document.querySelectorAll('.graph .node')].find((n) => {
        const r = n.getBoundingClientRect();
        return pt.x + g.left >= r.left - 4 && pt.x + g.left <= r.right + 4 && pt.y + g.top >= r.top - 4 && pt.y + g.top <= r.bottom + 4;
      });
      if (!hit(a) || !hit(b)) bad.push(p.getAttribute('d'));
    }
    return bad;
  });
  assert.deepEqual(geometry, [], 'every arrow end touches a card');

  await page.hover('[data-cap="nextjs.server-vs-client"]');
  await page.waitForTimeout(200);
  assert.ok(await page.locator('.graph.focus').count());
  const hl = await page.locator('.graph .node.hl').evaluateAll((els) => els.map((e) => e.dataset.cap));
  assert.ok(hl.includes('react.state-and-forms') && hl.includes('html.semantic-structure'), 'ancestors highlighted');
  assert.ok(hl.includes('arch.secrets-and-config'), 'dependents highlighted');
  assert.ok(!hl.includes('python.scripts-and-data'), 'unrelated skills dimmed');
  await page.screenshot({ path: path.join(H.SHOTS, 'interaction-tree-hover.png'), fullPage: true });
  await page.mouse.move(0, 0);

  await page.locator('.tech-filter button', { hasText: 'Python' }).click();
  assert.equal(await page.getAttribute('[data-cap="js.async-await"]', 'style').then((s) => /opacity/.test(s)), true);
  await page.screenshot({ path: path.join(H.SHOTS, 'interaction-tree-filter.png'), fullPage: true });
  await page.locator('.tech-filter button', { hasText: 'Python' }).click();

  // keyboard: focus a card, then open it
  await page.focus('[data-cap="resend.transactional-email"]');
  assert.ok(await page.locator('.graph .node.hl-self').count());
  await page.keyboard.press('Enter');
  await page.waitForSelector('h1:has-text("Sending transactional email with Resend")');
  ok(await H.audit(page, 'capability-from-tree'));
  await page.context().close();
});

// ---------------------------------------------------------------------------- learning path

test('learning path: spine, branch targets, labels and the up-next marker', async () => {
  const page = await H.newPage(browser);
  await go(page, `#/p/${SLUG}/path`);
  const course = JSON.parse(fs.readFileSync(path.join(H.ROOT, 'workspace', SLUG, 'course.json'), 'utf8'));
  const mixed = course.tracks.find((t) => t.id === 'mixed').sequence;
  const ids = await page.locator('.graph .node').evaluateAll((els) => els.map((e) => e.dataset.lesson));
  for (const id of mixed) assert.ok(ids.includes(id), `spine has ${id}`);
  assert.ok(ids.includes('js-async-refresher'), 'remediation lesson shown');
  assert.ok(ids.includes('arch-stateless-scaling'), 'deep dive shown');
  assert.equal(await page.getAttribute('[data-lesson="js-async-refresher"]', 'data-state'), 'next');
  assert.equal(await page.getAttribute('[data-lesson="html-css-layout"]', 'data-state'), 'done');
  assert.equal(await page.getAttribute('[data-lesson="js-async"]', 'data-state'), 'partial');
  const nextVisible = await page.evaluate(() => {
    const box = document.querySelector('.graph-scroll').getBoundingClientRect();
    const n = document.querySelector('.graph .node.next').getBoundingClientRect();
    return n.left >= box.left && n.right <= box.right;
  });
  assert.ok(nextVisible, 'the up-next card is scrolled into view');
  const labels = await page.locator('.graph .edge-label').allInnerTexts();
  assert.ok(labels.some((l) => /score below 60%/.test(l)), labels.join('|'));
  assert.ok(labels.some((l) => /score 85%\+/.test(l)), labels.join('|'));
  assert.match(await page.locator('#branch-h').locator('..').innerText(), /After “Promises and async\/await in your signup route”, if score below 60%/);

  await page.locator('.tech-filter button', { hasText: 'Architecture' }).click();
  await page.waitForTimeout(150);
  assert.equal(await page.locator('.graph .node[data-lesson="html-css-layout"]').count(), 0);
  ok(await H.audit(page, 'path-architecture'));
  await page.locator('.tech-filter button', { hasText: 'Mixed path' }).click();
  await page.context().close();
});

// ---------------------------------------------------------------------------- lesson + exercise

test('split-view code exercise: failing tests, test tabs, reset, solution, submit', async () => {
  const page = await H.newPage(browser);
  await go(page, `#/p/${SLUG}/l/js-validation`);
  const course = JSON.parse(fs.readFileSync(path.join(H.ROOT, 'workspace', SLUG, 'course.json'), 'utf8'));
  const act = course.lessons.find((l) => l.id === 'js-validation').sections.find((s) => s.activity?.id === 'validate-signup').activity;
  const ex = page.locator('#act-validate-signup');
  assert.equal(await ex.locator('.ex-prompt').isVisible(), true);
  assert.equal(await ex.locator('.code-editor textarea').inputValue(), act.starter);
  assert.equal(await ex.locator('.test-tab').count(), act.tests.length);

  await ex.locator('button', { hasText: 'Run tests' }).click();
  await page.screenshot({ path: path.join(H.SHOTS, 'transient-exercise-running.png'), fullPage: false });
  await ex.locator('.test-tab.fail').first().waitFor();
  assert.match(await ex.locator('.ex-summary').innerText(), /0 of 5 tests passed/);
  assert.match(await ex.locator('.test-panel').innerText(), /Failed:/);
  await ex.locator('.test-tab').nth(2).click();
  assert.equal(await ex.locator('.test-tab').nth(2).getAttribute('aria-selected'), 'true');
  assert.match(await ex.locator('.test-panel').innerText(), new RegExp(act.tests[2].name));
  await ex.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(H.SHOTS, 'interaction-exercise-failing.png'), fullPage: false });

  // partial attempt, then reset back to the starter
  await ex.locator('textarea').fill('function validateSignup(body) { return { ok: true, email: body.email }; }');
  await ex.locator('button', { hasText: 'Reset code' }).click();
  assert.equal(await ex.locator('textarea').inputValue(), act.starter);

  await ex.locator('textarea').fill(act.solution);
  assert.ok((await ex.locator('.gutter').innerText()).split('\n').length >= act.solution.split('\n').length, 'line numbers follow the code');
  await ex.locator('button', { hasText: 'Submit' }).click();
  await ex.locator('.ex-verdict .feedback').waitFor();
  assert.match(await ex.locator('.ex-verdict').innerText(), /5 of 5 tests passed, score 100%/);
  assert.equal(await ex.locator('.test-tab.pass').count(), 5);
  assert.match(await page.getByTestId('lesson-count').innerText(), /1 of 2 answered/);
  await page.screenshot({ path: path.join(H.SHOTS, 'interaction-exercise-passed.png'), fullPage: false });

  // keyboard: Tab indents, Escape then Tab leaves the editor
  await ex.locator('textarea').focus();
  await page.keyboard.press('End');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'TEXTAREA');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  assert.notEqual(await page.evaluate(() => document.activeElement.tagName), 'TEXTAREA', 'not a keyboard trap');
  ok(await H.audit(page, 'lesson-exercise-done'));
  await page.context().close();
});

test('react and python exercises run in their sandboxes', async () => {
  const page = await H.newPage(browser);
  const course = JSON.parse(fs.readFileSync(path.join(H.ROOT, 'workspace', SLUG, 'course.json'), 'utf8'));
  const get = (lid, aid) => course.lessons.find((l) => l.id === lid).sections.find((s) => s.activity?.id === aid).activity;
  for (const [lid, aid] of [['react-signup-form', 'react-form'], ['python-stats', 'py-group'], ['html-css-layout', 'flex-hero']]) {
    await go(page, `#/p/${SLUG}/l/${lid}`);
    const ex = page.locator(`#act-${aid}`);
    await ex.locator('textarea').fill(get(lid, aid).solution);
    await ex.locator('button', { hasText: 'Submit' }).click();
    await ex.locator('.ex-verdict .feedback').waitFor({ timeout: 90000 });
    const verdict = await ex.locator('.ex-verdict').innerText();
    assert.match(verdict, /score 100%/, `${aid}: ${verdict}`);
    if (aid !== 'py-group') assert.equal(await ex.locator('iframe.preview-frame').count(), 1, 'preview rendered');
    await ex.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(H.SHOTS, `interaction-exercise-${aid}.png`) });
  }
  ok(page.errors);
  await page.context().close();
});

test('full adaptive loop: fail, get the refresher, return to the track', async () => {
  const fresh = H.makeWorkspace();
  const srv = await H.startServer(fresh);
  const page = await H.newPage(browser);
  try {
    await page.goto(srv.url + `#/p/${SLUG}/l/js-async`);
    await page.waitForSelector('#act-event-loop');
    const shot = (n) => page.screenshot({ path: path.join(H.SHOTS, `flow-${n}.png`), fullPage: true });
    // wrong prediction, wrong MC, starter code submitted as-is
    await page.fill('#act-event-loop .answer', 'A B C D');
    await page.locator('#act-event-loop button', { hasText: 'Check' }).click();
    await page.locator('#act-missing-await input').nth(1).check();
    await page.locator('#act-missing-await button', { hasText: 'Check answer' }).click();
    await page.locator('#act-safe-send button', { hasText: 'Submit' }).click();
    await page.locator('#act-safe-send .ex-verdict .feedback').waitFor();
    await shot('1-lesson-failed');
    await page.click('[data-testid="finish"] button');
    const result = page.getByTestId('result');
    await result.waitFor();
    assert.match(await result.innerText(), /Lesson score: 0%/);
    assert.match(await result.innerText(), /refresher comes next/);
    await shot('2-result-remediate');
    await result.locator('a', { hasText: 'Next: Refresher' }).click();
    await page.waitForSelector('#act-order-await');

    // refresher: do it right
    const ord = page.locator('#act-order-await');
    const want = ['call', 'pause', 'resolve', 'resume'];
    const course = JSON.parse(fs.readFileSync(path.join(H.ROOT, 'workspace', SLUG, 'course.json'), 'utf8'));
    const items = course.lessons.find((l) => l.id === 'js-async-refresher').sections.find((s) => s.activity?.id === 'order-await').activity.items;
    for (let target = 0; target < want.length; target++) {
      const text = items.find((i) => i.id === want[target]).text.replace(/`/g, '');
      for (let guard = 0; guard < 8; guard++) {
        const texts = (await ord.locator('.order-list li > span').allInnerTexts()).map((t) => t.trim());
        const idx = texts.indexOf(text);
        if (idx <= target) break;
        await ord.locator('.order-list li').nth(idx).locator('button[data-dir="up"]').click();
      }
    }
    await ord.locator('button', { hasText: 'Check order' }).click();
    await page.fill('#act-refresher-check .answer', '1 2 3');
    await page.locator('#act-refresher-check button', { hasText: 'Check' }).click();
    await page.click('[data-testid="finish"] button');
    await result.waitFor();
    assert.match(await result.innerText(), /Lesson score: 100%/);
    await shot('3-refresher-passed');
    const nextLink = result.locator('a', { hasText: 'Next:' });
    assert.match(await nextLink.innerText(), /Architecture: follow one sign-up/, 'returned to the spine');

    await page.goto(srv.url + `#/p/${SLUG}`);
    await page.waitForSelector('[data-testid="up-next"]');
    assert.match(await page.getByTestId('up-next').innerText(), /Architecture: follow one sign-up/);
    await shot('4-dashboard-after');
    await page.goto(srv.url + `#/p/${SLUG}/path`);
    await page.waitForSelector('[data-testid="learning-path"]');
    assert.equal(await page.getAttribute('[data-lesson="js-async-refresher"]', 'data-state'), 'done');
    assert.equal(await page.getAttribute('[data-lesson="arch-request-flow"]', 'data-state'), 'next');
    ok(await H.audit(page, 'flow-5-path-after'));

    // revisiting a finished lesson shows the earlier answers, not blank activities
    await page.goto(srv.url + `#/p/${SLUG}/l/js-async-refresher`);
    await page.waitForSelector('#act-order-await');
    assert.equal(await page.locator('#act-order-await .order-list li.correct').count(), 4);
    assert.match(await page.locator('#act-order-await').innerText(), /Your earlier answer/);
    assert.equal(await page.inputValue('#act-refresher-check .answer'), '1 2 3');
    await page.goto(srv.url + `#/p/${SLUG}/l/js-async`);
    await page.waitForSelector('#act-missing-await');
    assert.equal(await page.locator('#act-missing-await input:checked').count(), 1);
    assert.equal(await page.locator('#act-missing-await .option.incorrect').count(), 1);
    await shot('6-revisit-earlier-answers');

    // keyboard: moving an item keeps focus on that item's button
    await page.goto(srv.url + `#/p/${SLUG}/l/arch-request-flow`);
    await page.waitForSelector('#act-hop-order');
    const second = page.locator('#act-hop-order .order-list li').nth(1);
    const itemId = await second.getAttribute('data-item');
    await second.locator('button[data-dir="up"]').focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => document.activeElement.closest('li')?.dataset.item), itemId, 'focus follows the moved item');

    // progress persisted on disk
    const saved = JSON.parse(fs.readFileSync(path.join(fresh, SLUG, 'progress.json'), 'utf8'));
    assert.equal(saved.lessons['js-async-refresher'].status, 'completed');
  } finally {
    await page.context().close();
    srv.stop();
  }
});

test('queued AI grading: instructions appear, then the answer lands', async () => {
  const page = await H.newPage(browser);
  await go(page, `#/p/${SLUG}/l/arch-secrets`);
  const box = page.locator('#act-secret-plan');
  await box.locator('textarea').fill('First rotate the database credentials, then store the new URL in Secret Manager and redeploy.');
  await box.locator('button', { hasText: 'Get AI feedback' }).click();
  await box.getByText('Queued for your coding AI').waitFor();
  await box.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(H.SHOTS, 'transient-ai-queued.png') });
  const qdir = path.join(ws, SLUG, 'queue');
  const [file] = fs.readdirSync(path.join(qdir, 'pending'));
  fs.mkdirSync(path.join(qdir, 'done'), { recursive: true });
  fs.writeFileSync(path.join(qdir, 'done', file), JSON.stringify({ id: file.replace('.json', ''), result: { score: 0.6, verdict: 'partial', feedback: 'Good start: you rotated first.', missedPoints: ['Check the database logs for the exposure window'] } }));
  await box.getByText('Score 60%').waitFor({ timeout: 10000 });
  ok(await H.audit(page, 'lesson-ai-graded'));
  await page.context().close();
});

test('stale project shows the change banner and decays the changed skill', async () => {
  const page = await H.newPage(browser);
  await go(page, '#/p/stale-app');
  const text = await page.locator('#app').innerText();
  assert.match(text, /new commit/);
  assert.match(text, /Your app changed\. 1 skill you had practised was affected/);
  assert.match(text, /Sign-up now sends email from a background job/);
  await go(page, '#/p/stale-app/reviews');
  assert.match(await page.locator('#app').innerText(), /Promises and async\/await[\s\S]*Changed in your app/);
  ok(await H.audit(page, 'stale-reviews'));
  await page.context().close();
});
