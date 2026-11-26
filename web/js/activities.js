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
  const box = h('div', { class: 'activity', id: `act-${activity.id}` });
  put(box, 
    h(
      'div',
      { class: 'activity-head' },
      h('span', { class: 'activity-kind' }, KIND_LABEL[activity.type] || activity.type),
      ctx.saved ? h('span', { class: `pill ${ctx.saved.score >= 0.7 ? 'good' : 'warn'}` }, `Last score ${Math.round(ctx.saved.score * 100)}%`) : null
    )
  );
  if (activity.prompt) put(box, h('div', { class: 'prose', html: md(activity.prompt) }));
  if (!renderer) {
    put(box, h('p', { class: 'muted' }, `Unsupported activity type "${activity.type}".`));
    return box;
  }
  const mark = (score) => {
    box.classList.toggle('passed', score >= 0.7);
    box.classList.toggle('failed', score < 0.7);
  };
  if (ctx.saved) mark(ctx.saved.score);
  put(box, 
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

function editor(value, { rows = 10, language } = {}) {
  const ta = h('textarea', { class: 'editor', spellcheck: 'false', rows, 'aria-label': `${language || 'code'} editor` });
  ta.value = value || '';
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault();
      const { selectionStart: s, selectionEnd: en } = ta;
      ta.value = ta.value.slice(0, s) + '  ' + ta.value.slice(en);
      ta.selectionStart = ta.selectionEnd = s + 2;
    }
  });
  return ta;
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
    submit.addEventListener('click', () => {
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
          recorded ? h('div', { class: 'small muted' }, 'Practice attempt - your first answer is the one that counts.') : null,
        ])
      );
      if (!recorded) {
        recorded = true;
        ctx.onResult({ score, response: chosen.map((x) => x.o.id) });
      }
      submit.textContent = 'Check again';
    });
    put(wrap, h('div', { class: 'row' }, submit), result);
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
    submit.addEventListener('click', () => {
      const guess = normalize(input.value, a.caseSensitive);
      if (!guess) return toast('Write your prediction first.');
      const accepted = [a.answer, ...(a.acceptable || [])].map((x) => normalize(x, a.caseSensitive));
      const score = accepted.includes(guess) ? 1 : 0;
      swap(result, 
        feedbackBox(score ? 'good' : 'bad', [
          h('strong', {}, score ? 'Correct.' : 'Not quite. Expected:'),
          score ? null : h('pre', {}, a.answer),
          a.explanation ? h('div', { class: 'prose', html: md(a.explanation) }) : null,
        ])
      );
      if (!recorded) {
        recorded = true;
        ctx.onResult({ score, response: input.value });
      }
      if (a.language && !runBtn.isConnected) put(wrap, h('div', { class: 'row' }, runBtn), runOut);
    });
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
    return wrap;
  },

  'code-exercise'(a, ctx) {
    const wrap = h('div');
    if (a.language === 'python') preloadPython();
    const ed = editor(ctx.saved?.response ?? a.starter ?? '', { rows: Math.min(24, Math.max(8, String(a.starter || '').split('\n').length + 2)), language: a.language });
    const preview = isPreviewLang(a.language) ? h('div') : null;
    const out = h('div');
    const verdict = h('div');
    let hintsUsed = 0;
    let solutionShown = false;
    let lastRun = null;

    const run = async () => {
      runBtn.disabled = submitBtn.disabled = true;
      swap(out, h('div', { class: 'small muted' }, h('span', { class: 'spinner' }), a.language === 'python' ? ' Running Python (the first run loads Pyodide)…' : ' Running…'));
      lastRun = await runCode({ language: a.language, code: ed.value, tests: a.tests, fixture: a.fixture, mount: preview });
      swap(out, outputView(lastRun));
      runBtn.disabled = submitBtn.disabled = false;
      return lastRun;
    };

    const runBtn = h('button', { class: 'btn', type: 'button' }, 'Run tests');
    runBtn.addEventListener('click', run);

    const submitBtn = h('button', { class: 'btn primary', type: 'button' }, 'Submit');
    submitBtn.addEventListener('click', async () => {
      const r = await run();
      const total = a.tests?.length || 0;
      const passed = r.tests.filter((t) => t.passed).length;
      let score = total ? passed / total : r.errors.length ? 0 : 1;
      score = Math.max(0, score - 0.1 * hintsUsed);
      if (solutionShown) score = Math.min(score, 0.3);
      swap(verdict, 
        feedbackBox(score >= 0.7 ? 'good' : 'warn', [
          h('strong', {}, `${passed}/${total} tests passed - score ${Math.round(score * 100)}%`),
          hintsUsed ? h('div', { class: 'small' }, `(${hintsUsed} hint${hintsUsed > 1 ? 's' : ''} used: -${hintsUsed * 10}%)`) : null,
          solutionShown ? h('div', { class: 'small' }, '(solution viewed: capped at 30%)') : null,
          score >= 0.7 && a.explanation ? h('div', { class: 'prose', html: md(a.explanation) }) : null,
        ])
      );
      ctx.onResult({ score, response: ed.value });
    });

    const solBtn = a.solution ? h('button', { class: 'btn ghost', type: 'button' }, 'Show solution') : null;
    solBtn?.addEventListener('click', () => {
      if (!solutionShown && !confirm('Viewing the solution caps this exercise at 30%. Show it?')) return;
      solutionShown = true;
      solBtn.replaceWith(h('div', {}, h('div', { class: 'small muted' }, 'Reference solution:'), h('pre', {}, h('code', {}, a.solution))));
    });

    put(wrap, 
      a.language ? h('div', { class: 'code-ref' }, a.language) : null,
      ed,
      h('div', { class: 'row', style: { marginTop: '10px' } }, runBtn, submitBtn, solBtn),
      hints(a, (n) => (hintsUsed = n)),
      preview,
      out,
      verdict
    );
    return wrap;
  },

  ordering(a, ctx) {
    const wrap = h('div');
    let order = seededShuffle(a.items, a.id);
    if (order.every((it, i) => it.id === a.correctOrder[i])) order = [...order.slice(1), order[0]];
    const list = h('ol', { class: 'order-list' });
    const draw = (marks) => {
      swap(list, 
        ...order.map((it, i) => {
          const up = h('button', { type: 'button', 'aria-label': 'Move up', disabled: i === 0 }, '↑');
          const down = h('button', { type: 'button', 'aria-label': 'Move down', disabled: i === order.length - 1 }, '↓');
          up.addEventListener('click', () => {
            [order[i - 1], order[i]] = [order[i], order[i - 1]];
            draw();
          });
          down.addEventListener('click', () => {
            [order[i + 1], order[i]] = [order[i], order[i + 1]];
            draw();
          });
          return h('li', { class: marks ? (marks[i] ? 'correct' : 'incorrect') : '' }, h('span', { html: md(it.text) }), up, down);
        })
      );
    };
    draw();
    const result = h('div');
    let recorded = Boolean(ctx.saved);
    const check = h('button', { class: 'btn primary', type: 'button' }, 'Check order');
    check.addEventListener('click', () => {
      const marks = order.map((it, i) => it.id === a.correctOrder[i]);
      const score = marks.filter(Boolean).length / marks.length;
      draw(marks);
      const byId = Object.fromEntries(a.items.map((i) => [i.id, i.text]));
      swap(result, 
        feedbackBox(score === 1 ? 'good' : 'warn', [
          h('strong', {}, score === 1 ? 'Correct order.' : `${Math.round(score * 100)}% in the right position.`),
          score < 1 ? h('ol', {}, a.correctOrder.map((id) => h('li', { html: md(byId[id]) }))) : null,
          a.explanation ? h('div', { class: 'prose', html: md(a.explanation) }) : null,
        ])
      );
      if (!recorded) {
        recorded = true;
        ctx.onResult({ score, response: order.map((x) => x.id) });
      }
    });
    put(wrap, list, h('div', { class: 'row' }, check), result);
    return wrap;
  },

  'free-response'(a, ctx) {
    const wrap = h('div');
    const ta = h('textarea', { class: 'answer', placeholder: 'Answer in your own words. Imagine explaining it to a teammate.' });
    ta.value = typeof ctx.saved?.response === 'string' ? ctx.saved.response : '';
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
    return wrap;
  },

  playground(a) {
    const wrap = h('div');
    if (a.language === 'python') preloadPython();
    const ed = editor(a.starter || '', { rows: 12, language: a.language });
    const preview = isPreviewLang(a.language) ? h('div') : null;
    const out = h('div');
    const runBtn = h('button', { class: 'btn primary', type: 'button' }, 'Run');
    const reset = h('button', { class: 'btn ghost', type: 'button' }, 'Reset');
    runBtn.addEventListener('click', async () => {
      runBtn.disabled = true;
      swap(out, h('div', { class: 'small muted' }, h('span', { class: 'spinner' }), ' Running…'));
      const r = await runCode({ language: a.language, code: ed.value, fixture: a.fixture, mount: preview });
      swap(out, outputView(r));
      runBtn.disabled = false;
    });
    reset.addEventListener('click', () => (ed.value = a.starter || ''));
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
