/**
 * Activity renderers. Each returns a DOM element and reports results through ctx.onResult.
 * Author-facing spec: docs/04-activity-types.md (keep in sync).
 *
 * ctx = { slug, lesson, saved, onResult(result) }
 * result = { score: 0..1, response?, feedback? }
 */
import { h, md, toast, put, swap } from './markdown.js';
import { runCode, preloadPython } from './runners.js';
import { api, resolveAi } from './api.js';
import { renderVisual } from './visuals.js';

const KIND_LABEL = {
  'multiple-choice': 'Check your understanding',
  'predict-output': 'Predict the output',
  'code-exercise': 'Code exercise',
  ordering: 'Put in order',
  'free-response': 'Explain it',
  playground: 'Playground',
};

export function renderActivity(activity, ctx) {
  const renderer = RENDERERS[activity.type];
  const box = h('div', { class: 'activity', id: `act-${activity.id}`, 'data-type': activity.type });
  const mark = (score) => {
    box.classList.toggle('passed', score >= 0.7);
    box.classList.toggle('failed', score < 0.7);
  };
  if (activity.type === 'code-exercise') {
    box.className = 'exercise-wrap';
    put(box, codeExercise(activity, ctx));
    return box;
  }
  put(
    box,
    h(
      'div',
      { class: 'activity-head' },
      h('span', { class: 'eyebrow' }, KIND_LABEL[activity.type] || activity.type),
      ctx.saved && activity.type !== 'playground' ? h('span', { class: `pill ${ctx.saved.score >= 0.7 ? 'good' : 'warn'}` }, `Your score ${Math.round(ctx.saved.score * 100)}%`) : null
    )
  );
  if (activity.prompt) put(box, h('div', { class: 'prose', html: md(activity.prompt) }));
  if (!renderer) {
    put(box, h('p', { class: 'muted' }, `Unsupported activity type "${activity.type}".`));
    return box;
  }
  if (ctx.saved) mark(ctx.saved.score);
  put(
    box,
    renderer(activity, {
      ...ctx,
      onResult: (r) => {
        mark(r.score);
        ctx.onResult(r);
      },
    })
  );
  return box;
}

// ---- helpers ---------------------------------------------------------------

function editor(value, { language, minLines = 10 } = {}) {
  const ta = h('textarea', { spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', 'aria-label': `${language || 'Code'} editor. Tab indents; press Escape then Tab to leave.` });
  const gutter = h('pre', { class: 'gutter', 'aria-hidden': 'true' });
  ta.value = value || '';
  let released = false;
  const paint = () => {
    const n = ta.value.split('\n').length;
    gutter.textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n');
    ta.rows = Math.max(minLines, n);
  };
  ta.addEventListener('input', paint);
  ta.addEventListener('scroll', () => (gutter.scrollTop = ta.scrollTop));
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      released = true;
      return;
    }
    if (e.key === 'Tab' && !e.shiftKey && !released) {
      e.preventDefault();
      const { selectionStart: st, selectionEnd: en } = ta;
      ta.value = ta.value.slice(0, st) + '  ' + ta.value.slice(en);
      ta.selectionStart = ta.selectionEnd = st + 2;
      paint();
    } else released = false;
  });
  paint();
  const wrap = h('div', { class: 'code-editor' }, gutter, ta);
  wrap.textarea = ta;
  wrap.setValue = (v) => ((ta.value = v), paint());
  return wrap;
}

function feedbackBox(tone, content) {
  return h('div', { class: `feedback ${tone}` }, content);
}

function hints(activity, onReveal) {
  if (!activity.hints?.length) return null;
  const wrap = h('div');
  let shown = 0;
  const btn = h('button', { class: 'btn ghost', type: 'button' }, `Show a hint (${activity.hints.length})`);
  btn.addEventListener('click', () => {
    if (shown >= activity.hints.length) return;
    wrap.insertBefore(h('div', { class: 'feedback warn prose', html: md(activity.hints[shown]) }), btn);
    shown++;
    onReveal?.(shown);
    btn.textContent = shown >= activity.hints.length ? 'No more hints' : `Another hint (${activity.hints.length - shown} left)`;
    btn.disabled = shown >= activity.hints.length;
  });
  put(wrap, btn);
  return wrap;
}

function outputView(result) {
  const parts = [];
  if (result.stdout?.length) parts.push(h('div', { class: 'output' }, result.stdout.join('\n')));
  if (result.errors?.length) parts.push(h('div', { class: 'output', style: { color: 'var(--bad)' } }, result.errors.join('\n')));
  if (result.tests?.length) {
    parts.push(
      h(
        'ul',
        { class: 'test-list' },
        result.tests.map((t) => h('li', { class: t.passed ? 'pass' : 'fail' }, t.name, t.error ? h('div', { class: 'small muted' }, t.error) : null))
      )
    );
  }
  if (!parts.length) parts.push(h('div', { class: 'output muted' }, '(no output)'));
  return h('div', {}, parts);
}

const normalize = (s, caseSensitive) => {
  const t = String(s ?? '').replace(/\r/g, '').trim().replace(/[ \t]+/g, ' ').replace(/\n\s*\n/g, '\n');
  return caseSensitive ? t : t.toLowerCase();
};

function seededShuffle(arr, seed) {
  const a = [...arr];
  let x = [...seed].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);
  for (let i = a.length - 1; i > 0; i--) {
    x = (x * 1103515245 + 12345) >>> 0;
    const j = x % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const isPreviewLang = (l) => ['html', 'css', 'react', 'jsx', 'tsx'].includes(String(l).toLowerCase());

// ---- code exercise: split view ----------------------------------------------------

const LANG_NAME = { javascript: 'JavaScript', typescript: 'TypeScript', ts: 'TypeScript', jsx: 'React (JSX)', tsx: 'React (TSX)', react: 'React', html: 'HTML', css: 'CSS', python: 'Python 3', py: 'Python 3' };

function codeExercise(a, ctx) {
  if (a.language === 'python') preloadPython();
  const total = a.tests?.length || 0;
  const ed = editor(typeof ctx.saved?.response === 'string' ? ctx.saved.response : a.starter ?? '', { language: LANG_NAME[a.language] || a.language, minLines: 12 });
  const preview = isPreviewLang(a.language) ? h('div', { class: 'ex-preview' }) : null;
  const tabs = h('div', { class: 'test-tabs', role: 'tablist', 'aria-label': 'Tests' });
  const panel = h('div', { class: 'test-panel', role: 'tabpanel', 'aria-live': 'polite' });
  const summary = h('span', { class: 'ex-summary' });
  const verdict = h('div', { class: 'ex-verdict' });
  const out = h('div', { class: 'ex-out' });
  let hintsUsed = 0;
  let solutionShown = false;
  let last = null;
  let selected = 0;

  const showTests = (r) => {
    last = r;
    const results = r ? r.tests : [];
    const list = (a.tests || []).map((t, i) => ({ name: t.name, res: results.find((x) => x.name === t.name) || (r ? results[i] : null) }));
    swap(
      tabs,
      list.map((t, i) =>
        h(
          'button',
          {
            type: 'button',
            role: 'tab',
            class: `test-tab ${t.res ? (t.res.passed ? 'pass' : 'fail') : ''}`,
            'aria-selected': String(i === selected),
            onclick: () => ((selected = i), showTests(last)),
          },
          t.res ? (t.res.passed ? '✓' : '✗') : '○',
          ` Test ${i + 1}`
        )
      )
    );
    const t = list[selected];
    swap(
      panel,
      t
        ? [
            h('div', { class: `t-name ${t.res ? (t.res.passed ? 'pass' : 'fail') : ''}` }, t.res ? `${t.res.passed ? 'Passed' : 'Failed'}: ${t.name}` : t.name),
            t.res?.error ? h('pre', {}, t.res.error) : null,
            !t.res ? h('span', { class: 'small muted' }, 'Run the tests to see results.') : null,
          ]
        : h('span', { class: 'small muted' }, 'This exercise has no tests.')
    );
    if (r) {
      swap(out, r.stdout?.length ? h('div', { class: 'output', 'aria-label': 'Console output' }, r.stdout.join('\n')) : null, r.errors?.length ? h('div', { class: 'output err' }, r.errors.join('\n')) : null);
      const passed = r.tests.filter((x) => x.passed).length;
      swap(summary, h('b', {}, `${passed} of ${total}`), ' tests passed');
    } else swap(summary, `${total} test${total === 1 ? '' : 's'}`);
  };

  const run = async () => {
    runBtn.disabled = submitBtn.disabled = true;
    swap(summary, h('span', { class: 'spinner' }), a.language === 'python' && !runCode.pyWarm ? ' Loading Python (first run only)…' : ' Running…');
    const r = await runCode({ language: a.language, code: ed.textarea.value, tests: a.tests, fixture: a.fixture, mount: preview });
    if (a.language === 'python') runCode.pyWarm = true;
    const firstFail = r.tests.findIndex((x) => !x.passed);
    selected = firstFail === -1 ? 0 : firstFail;
    showTests(r);
    runBtn.disabled = submitBtn.disabled = false;
    return r;
  };
  const runBtn = h('button', { class: 'btn', type: 'button' }, 'Run tests');
  runBtn.addEventListener('click', run);
  const submitBtn = h('button', { class: 'btn primary', type: 'button' }, 'Submit');
  submitBtn.addEventListener('click', async () => {
    const r = await run();
    const passed = r.tests.filter((t) => t.passed).length;
    let score = total ? passed / total : r.errors.length ? 0 : 1;
    score = Math.max(0, score - 0.1 * hintsUsed);
    if (solutionShown) score = Math.min(score, 0.3);
    swap(
      verdict,
      feedbackBox(score >= 0.7 ? 'good' : 'warn', [
        h('strong', {}, `Submitted: ${passed} of ${total} tests passed, score ${Math.round(score * 100)}%`),
        hintsUsed ? h('div', { class: 'small' }, `${hintsUsed} hint${hintsUsed > 1 ? 's' : ''} used (−${hintsUsed * 10}%)`) : null,
        solutionShown ? h('div', { class: 'small' }, 'Solution viewed: capped at 30%') : null,
        score >= 0.7 && a.explanation ? h('div', { class: 'prose', html: md(a.explanation) }) : null,
      ])
    );
    ctx.onResult({ score, response: ed.textarea.value });
  });

  const resetBtn = h('button', { class: 'btn small ghost', type: 'button' }, 'Reset code');
  resetBtn.addEventListener('click', () => {
    if (ed.textarea.value !== (a.starter ?? '') && !confirm('Replace your code with the starter code?')) return;
    ed.setValue(a.starter ?? '');
  });
  const solutionSlot = h('div');
  const solBtn = a.solution ? h('button', { class: 'btn small ghost', type: 'button' }, 'Show solution') : null;
  solBtn?.addEventListener('click', () => {
    if (!solutionShown && !confirm('Viewing the solution caps this exercise at 30%. Show it?')) return;
    solutionShown = true;
    solBtn.remove();
    swap(solutionSlot, h('div', { class: 'stack' }, h('div', { class: 'eyebrow' }, 'Reference solution'), h('pre', {}, h('code', {}, a.solution))));
  });

  const prompt = h(
    'div',
    { class: 'ex-prompt' },
    h('div', { class: 'spread' }, h('span', { class: 'eyebrow' }, 'Code exercise'), ctx.saved ? h('span', { class: `pill ${ctx.saved.score >= 0.7 ? 'good' : 'warn'}` }, `Your score ${Math.round(ctx.saved.score * 100)}%`) : null),
    h('div', { class: 'prose', html: md(a.prompt) }),
    hints(a, (n) => (hintsUsed = n)),
    solutionSlot
  );
  const work = h(
    'div',
    { class: 'ex-work' },
    h('div', { class: 'ex-toolbar' }, h('span', { class: 'ex-lang' }, 'Language', h('b', {}, LANG_NAME[a.language] || a.language)), h('div', { class: 'row' }, resetBtn, solBtn)),
    ed,
    preview,
    tabs,
    panel,
    out,
    h('div', { class: 'ex-actions' }, summary, h('div', { class: 'row' }, runBtn, submitBtn)),
    verdict
  );
  showTests(null);
  return h('div', { class: `exercise${ctx.saved ? (ctx.saved.score >= 0.7 ? ' passed' : ' failed') : ''}` }, prompt, work);
}

// ---- renderers --------------------------------------------------------------

const RENDERERS = {
  'multiple-choice'(a, ctx) {
    const wrap = h('div');
    const name = `mc-${ctx.lesson.id}-${a.id}`;
    const multi = Boolean(a.multiple) || a.options.filter((o) => o.correct).length > 1;
    const opts = h('div', { class: 'options', role: multi ? 'group' : 'radiogroup' });
    const optionEls = a.options.map((o) => {
      const input = h('input', { type: multi ? 'checkbox' : 'radio', name, value: o.id });
      const fb = h('div', { class: 'option-feedback', hidden: true }, o.feedback ? h('span', { html: md(o.feedback) }) : null);
      const label = h('label', { class: 'option' }, input, h('div', {}, h('div', { html: md(o.text) }), fb));
      put(opts, label);
      return { o, input, label, fb };
    });
    put(wrap, multi ? h('p', { class: 'small muted' }, 'Select all that apply.') : null, opts);
    const result = h('div');
    const submit = h('button', { class: 'btn primary', type: 'button' }, 'Check answer');
    let recorded = Boolean(ctx.saved);
    const evaluate = (restore) => {
      const chosen = optionEls.filter((x) => x.input.checked);
      if (!chosen.length) return toast('Pick an answer first.');
      const correctCount = a.options.filter((o) => o.correct).length;
      const right = chosen.filter((x) => x.o.correct).length;
      const wrong = chosen.length - right;
      const score = multi ? Math.max(0, (right - wrong) / correctCount) : chosen[0].o.correct ? 1 : 0;
      for (const x of optionEls) {
        x.label.classList.toggle('correct', Boolean(x.o.correct) && (x.input.checked || score < 1));
        x.label.classList.toggle('incorrect', !x.o.correct && x.input.checked);
        x.fb.hidden = !(x.input.checked || x.o.correct);
      }
      swap(result, 
        feedbackBox(score === 1 ? 'good' : score > 0 ? 'warn' : 'bad', [
          h('strong', {}, score === 1 ? 'Correct.' : score > 0 ? 'Partly right.' : 'Not quite.'),
          a.explanation ? h('div', { class: 'prose', html: md(a.explanation) }) : null,
          restore ? h('div', { class: 'small muted' }, 'Your earlier answer. Try again for practice; it will not change your score.') : recorded ? h('div', { class: 'small muted' }, 'Practice attempt: your first answer is the one that counts.') : null,
        ])
      );
      if (!recorded) {
        recorded = true;
        ctx.onResult({ score, response: chosen.map((x) => x.o.id) });
      }
      submit.textContent = 'Check again';
    };
    submit.addEventListener('click', () => evaluate(false));
    put(wrap, h('div', { class: 'row' }, submit), result);
    if (Array.isArray(ctx.saved?.response)) {
      for (const x of optionEls) x.input.checked = ctx.saved.response.includes(x.o.id);
      if (optionEls.some((x) => x.input.checked)) evaluate(true);
    }
    return wrap;
  },

  'predict-output'(a, ctx) {
    const wrap = h('div');
    put(wrap, h('pre', {}, h('code', {}, a.code)));
    const multiline = String(a.answer || '').includes('\n');
    const input = multiline ? h('textarea', { class: 'answer', rows: 4, placeholder: 'What will this print?' }) : h('input', { class: 'answer', placeholder: 'What will this print?' });
    const result = h('div');
    const runOut = h('div');
    const submit = h('button', { class: 'btn primary', type: 'button' }, 'Check');
    let recorded = Boolean(ctx.saved);
    const evaluate = (restore) => {
      const guess = normalize(input.value, a.caseSensitive);
      if (!guess) return toast('Write your prediction first.');
      const accepted = [a.answer, ...(a.acceptable || [])].map((x) => normalize(x, a.caseSensitive));
      const score = accepted.includes(guess) ? 1 : 0;
      swap(result, 
        feedbackBox(score ? 'good' : 'bad', [
          h('strong', {}, score ? 'Correct.' : 'Not quite. Expected:'),
          score ? null : h('pre', {}, a.answer),
          a.explanation ? h('div', { class: 'prose', html: md(a.explanation) }) : null,
          restore ? h('div', { class: 'small muted' }, 'Your earlier answer. Try again for practice; it will not change your score.') : recorded ? h('div', { class: 'small muted' }, 'Practice attempt: your first answer is the one that counts.') : null,
        ])
      );
      if (!recorded) {
        recorded = true;
        ctx.onResult({ score, response: input.value });
      }
      if (a.language && !runBtn.isConnected) put(wrap, h('div', { class: 'row' }, runBtn), runOut);
    };
    submit.addEventListener('click', () => evaluate(false));
    const runBtn = h('button', { class: 'btn', type: 'button' }, 'Run it and see');
    runBtn.addEventListener('click', async () => {
      runBtn.disabled = true;
      swap(runOut, h('div', { class: 'small muted' }, h('span', { class: 'spinner' }), ' Running…'));
      const r = await runCode({ language: a.language, code: a.code });
      swap(runOut, outputView(r));
      runBtn.disabled = false;
    });
    if (a.language === 'python') preloadPython();
    put(wrap, input, h('div', { class: 'row', style: { marginTop: '10px' } }, submit), result);
    if (typeof ctx.saved?.response === 'string' && ctx.saved.response.trim()) {
      input.value = ctx.saved.response;
      evaluate(true);
    }
    return wrap;
  },

  ordering(a, ctx) {
    const wrap = h('div');
    let order = seededShuffle(a.items, a.id);
    if (order.every((it, i) => it.id === a.correctOrder[i])) order = [...order.slice(1), order[0]];
    const list = h('ol', { class: 'order-list' });
    const draw = (marks, focus) => {
      swap(
        list,
        ...order.map((it, i) => {
          const up = h('button', { type: 'button', 'aria-label': `Move up: ${it.text.replace(/[`*_]/g, '')}`, 'data-dir': 'up', disabled: i === 0 }, '↑');
          const down = h('button', { type: 'button', 'aria-label': `Move down: ${it.text.replace(/[`*_]/g, '')}`, 'data-dir': 'down', disabled: i === order.length - 1 }, '↓');
          up.addEventListener('click', () => {
            [order[i - 1], order[i]] = [order[i], order[i - 1]];
            draw(null, { id: it.id, dir: i - 1 === 0 ? 'down' : 'up' });
          });
          down.addEventListener('click', () => {
            [order[i + 1], order[i]] = [order[i], order[i + 1]];
            draw(null, { id: it.id, dir: i + 1 === order.length - 1 ? 'up' : 'down' });
          });
          return h('li', { class: marks ? (marks[i] ? 'correct' : 'incorrect') : '', 'data-item': it.id }, h('span', { html: md(it.text) }), up, down);
        })
      );
      // Keep keyboard focus on the item that moved (redrawing would otherwise drop it).
      if (focus) list.querySelector(`li[data-item="${focus.id}"] button[data-dir="${focus.dir}"]`)?.focus();
    };
    draw();
    const result = h('div');
    let recorded = Boolean(ctx.saved);
    const check = h('button', { class: 'btn primary', type: 'button' }, 'Check order');
    const evaluate = (restore) => {
      const marks = order.map((it, i) => it.id === a.correctOrder[i]);
      const score = marks.filter(Boolean).length / marks.length;
      draw(marks);
      const byId = Object.fromEntries(a.items.map((i) => [i.id, i.text]));
      swap(
        result,
        feedbackBox(score === 1 ? 'good' : 'warn', [
          h('strong', {}, score === 1 ? 'Correct order.' : `${Math.round(score * 100)}% in the right position.`),
          score < 1 ? h('ol', {}, a.correctOrder.map((id) => h('li', { html: md(byId[id]) }))) : null,
          a.explanation ? h('div', { class: 'prose', html: md(a.explanation) }) : null,
          restore ? h('div', { class: 'small muted' }, 'Your earlier answer. Try again for practice; it will not change your score.') : recorded ? h('div', { class: 'small muted' }, 'Practice attempt: your first answer is the one that counts.') : null,
        ])
      );
      if (!recorded) {
        recorded = true;
        ctx.onResult({ score, response: order.map((x) => x.id) });
      }
    };
    check.addEventListener('click', () => evaluate(false));
    if (Array.isArray(ctx.saved?.response) && ctx.saved.response.length === a.items.length) {
      const byId = new Map(a.items.map((it) => [it.id, it]));
      if (ctx.saved.response.every((id) => byId.has(id))) {
        order = ctx.saved.response.map((id) => byId.get(id));
        evaluate(true);
      }
    }
    put(wrap, list, h('div', { class: 'row' }, check), result);
    return wrap;
  },

  'free-response'(a, ctx) {
    const wrap = h('div');
    const ta = h('textarea', { class: 'answer', placeholder: 'Answer in your own words. Imagine explaining it to a teammate.' });
    ta.value = typeof ctx.saved?.response === 'string' ? ctx.saved.response : '';
    const earlier = ctx.saved && typeof ctx.saved.feedback === 'string' ? ctx.saved : null;
    const result = h('div');
    const aiBtn = h('button', { class: 'btn primary', type: 'button' }, 'Get AI feedback');
    const selfBtn = h('button', { class: 'btn', type: 'button' }, 'Self-assess instead');

    const showGrade = (g) => {
      swap(result, 
        feedbackBox(g.score >= 0.7 ? 'good' : 'warn', [
          h('strong', {}, `Score ${Math.round(g.score * 100)}%${g.verdict ? ` - ${g.verdict}` : ''}`),
          h('div', { class: 'prose', html: md(g.feedback) }),
          g.missedPoints?.length ? h('div', {}, h('div', { class: 'small muted' }, 'Missed:'), h('ul', {}, g.missedPoints.map((p) => h('li', {}, p)))) : null,
          g.followUpQuestion ? h('div', { class: 'small' }, h('strong', {}, 'Follow-up: '), g.followUpQuestion) : null,
          a.modelAnswer ? h('details', { class: 'hint' }, h('summary', {}, 'Reference answer'), h('div', { class: 'prose', html: md(a.modelAnswer) })) : null,
        ])
      );
    };

    aiBtn.addEventListener('click', async () => {
      if (ta.value.trim().length < 15) return toast('Write a little more first.');
      aiBtn.disabled = selfBtn.disabled = true;
      swap(result, h('div', { class: 'small muted' }, h('span', { class: 'spinner' }), ' Asking your coding AI to grade this…'));
      try {
        const first = await api.grade(ctx.slug, { lessonId: ctx.lesson.id, activityId: a.id, response: ta.value });
        const g = await resolveAi(ctx.slug, first, {
          onPending: (p) =>
            swap(result, 
              feedbackBox('warn', [
                h('strong', {}, 'Queued for your coding AI. '),
                h('span', {}, 'No AI CLI answered directly, so open your coding AI in the KeepUp folder and say '),
                h('span', { class: 'kbd' }, 'run keepup-grade'),
                h('span', {}, ' (Claude Code: '),
                h('span', { class: 'kbd' }, '/keepup-grade'),
                h('span', {}, '). This page will update when it answers. Or self-assess below.'),
                p.warning ? h('div', { class: 'small muted' }, `CLI error: ${p.warning}`) : null,
              ])
            ),
        });
        showGrade(g);
        ctx.onResult({ score: g.score, response: ta.value, feedback: g.feedback });
      } catch (e) {
        swap(result, feedbackBox('bad', `AI grading failed: ${e.message}. Try self-assessing.`));
      } finally {
        aiBtn.disabled = selfBtn.disabled = false;
      }
    });

    selfBtn.addEventListener('click', () => {
      if (ta.value.trim().length < 15) return toast('Write your answer first - then compare it.');
      const rubric = (a.rubric || []).map((r) => (typeof r === 'string' ? r : r.point));
      const boxes = rubric.map((r) => h('input', { type: 'checkbox' }));
      const done = h('button', { class: 'btn primary', type: 'button' }, 'Record self-assessment');
      done.addEventListener('click', () => {
        const covered = boxes.filter((b) => b.checked).length;
        const score = rubric.length ? (covered / rubric.length) * 0.8 : 0.5;
        put(result, feedbackBox('warn', `Recorded ${Math.round(score * 100)}% (self-assessed scores are discounted by 20%).`));
        done.disabled = true;
        ctx.onResult({ score, response: ta.value, feedback: 'self-assessed' });
      });
      swap(result, 
        h(
          'div',
          { class: 'feedback' },
          a.modelAnswer ? [h('strong', {}, 'Reference answer'), h('div', { class: 'prose', html: md(a.modelAnswer) })] : null,
          rubric.length ? [h('strong', {}, 'Tick each point your answer covered:'), h('div', { class: 'rubric-check' }, rubric.map((r, i) => h('label', {}, boxes[i], h('span', {}, r))))] : null,
          done
        )
      );
    });

    put(wrap, ta, h('div', { class: 'row', style: { marginTop: '10px' } }, aiBtn, selfBtn), result);
    if (earlier) swap(result, feedbackBox('', [h('strong', {}, `Earlier result: ${Math.round(earlier.score * 100)}%${earlier.feedback === 'self-assessed' ? ' (self-assessed)' : ''}`), earlier.feedback !== 'self-assessed' ? h('div', { class: 'prose', html: md(earlier.feedback) }) : null]));
    return wrap;
  },

  playground(a) {
    const wrap = h('div');
    if (a.language === 'python') preloadPython();
    const ed = editor(a.starter || '', { language: LANG_NAME[a.language] || a.language, minLines: 8 });
    const preview = isPreviewLang(a.language) ? h('div') : null;
    const out = h('div');
    const runBtn = h('button', { class: 'btn primary', type: 'button' }, 'Run');
    const reset = h('button', { class: 'btn ghost', type: 'button' }, 'Reset');
    runBtn.addEventListener('click', async () => {
      runBtn.disabled = true;
      swap(out, h('div', { class: 'small muted' }, h('span', { class: 'spinner' }), ' Running…'));
      const r = await runCode({ language: a.language, code: ed.textarea.value, fixture: a.fixture, mount: preview });
      swap(out, outputView(r));
      runBtn.disabled = false;
    });
    reset.addEventListener('click', () => ed.setValue(a.starter || ''));
    put(wrap, h('div', { class: 'code-ref' }, `${a.language} - ungraded, experiment freely`), ed, h('div', { class: 'row', style: { marginTop: '10px' } }, runBtn, reset), preview, out);
    return wrap;
  },
};

/** On-demand AI explanation panel (capability page and lesson footer). */
export function explainPanel(slug, { capabilityId, lessonId, placeholder }) {
  const wrap = h('div', { class: 'card stack' });
  const q = h('textarea', { class: 'answer', rows: 3, placeholder: placeholder || 'Ask anything about this - e.g. "why does my app need this?"' });
  const out = h('div');
  const btn = h('button', { class: 'btn primary', type: 'button' }, 'Explain with my coding AI');
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    swap(out, h('div', { class: 'small muted' }, h('span', { class: 'spinner' }), ' Asking your coding AI…'));
    try {
      const first = await api.explain(slug, { capabilityId, lessonId, question: q.value.trim() || undefined });
      const r = await resolveAi(slug, first, {
        onPending: () =>
          swap(out, 
            feedbackBox('warn', [
              h('strong', {}, 'Queued. '),
              'Ask your coding AI to ',
              h('span', { class: 'kbd' }, 'run keepup-grade'),
              ' (it answers explanation requests too). This panel updates when it is done.',
            ])
          ),
      });
      swap(out, h('h3', {}, r.title), h('div', { class: 'prose', html: md(r.markdown) }), r.visual ? renderVisual(r.visual) : null);
    } catch (e) {
      swap(out, feedbackBox('bad', `Could not get an explanation: ${e.message}`));
    } finally {
      btn.disabled = false;
    }
  });
  put(wrap, h('h3', {}, 'Ask for an explanation'), q, h('div', { class: 'row' }, btn), out);
  return wrap;
}
