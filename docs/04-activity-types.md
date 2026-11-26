# 04 · Activity types

Activities are the interactive, scored parts of a lesson. Each one lives in a section: `{ "type": "activity", "activity": { ... } }`.

Common fields:

| Field | Notes |
| --- | --- |
| `id` | unique **within the lesson**, kebab-case, stable |
| `type` | one of the types below |
| `prompt` | Markdown question or instructions |
| `capabilities` | optional; defaults to the lesson's. Use it when an activity assesses only one of the lesson's capabilities. |
| `weight` | optional, default 1. Its share of the lesson score. `0` = ungraded. |
| `explanation` | optional Markdown, shown after answering |

**Scoring principle:** the learner's **first** submission is the one that counts for multiple-choice, predict-output and ordering. Retries are allowed, but they are practice. Code exercises can be run as often as the learner likes, and the score is taken when they press **Submit**.

---

## multiple-choice

```json
{ "id": "missing-await", "type": "multiple-choice",
  "prompt": "Someone removes the `await` before `sendConfirmation(...)`. What happens?",
  "multiple": false,
  "options": [
    { "id": "a", "text": "The user gets a 201, no email is sent, and the catch never runs", "correct": true, "feedback": "Right: …" },
    { "id": "b", "text": "The catch block runs and the user gets a 500", "feedback": "Only an awaited rejection is thrown inside try." }
  ],
  "explanation": "Missing awaits are a common silent bug…" }
```

- Score: single-answer is 1 or 0. Multi-answer is `(correct picked − wrong picked) / total correct`, floored at 0.
- 3-5 options. Every distractor should be a **real misconception**, each with `feedback` explaining why it is wrong.
- Prefer scenario questions ("what happens if…", "which change leaks a secret?") over definition recall.

## predict-output

```json
{ "id": "event-loop", "type": "predict-output", "language": "javascript",
  "prompt": "What does this print, line by line?",
  "code": "console.log('A');\nsetTimeout(() => console.log('B'), 0);\n…",
  "answer": "A\nD\nC\nB",
  "acceptable": ["A D C B", "ADCB"],
  "caseSensitive": false,
  "explanation": "…" }
```

- Comparison trims, collapses spaces and tabs, drops blank lines and ignores case (unless `caseSensitive`).
- List common correct spellings in `acceptable`.
- If `language` is runnable (see below), the learner gets a **Run it and see** button after answering. The code must therefore print exactly `answer`.

## code-exercise

```json
{ "id": "safe-send", "type": "code-exercise", "language": "typescript",
  "prompt": "Write `safeSend(send)` …",
  "starter": "async function safeSend(send) {\n  // your code\n}",
  "solution": "async function safeSend(send) { … }",
  "tests": [
    { "name": "returns the id on success", "code": "assert.deepEqual(await safeSend(async () => ({ id: 'e_1' })), { ok: true, id: 'e_1' });" }
  ],
  "fixture": "<div id=\"root\"></div>",
  "hints": ["first nudge", "stronger hint"],
  "explanation": "shown on success" }
```

Score on Submit: `passed / total`, minus 0.1 per hint used, capped at 0.3 if the solution was viewed.

### Code execution

| `language` | Runs as | Tests are | Notes |
| --- | --- | --- | --- |
| `javascript` | classic `<script>` in a sandboxed iframe | async JS function bodies | top-level `function`, `const` and `let` are visible to tests |
| `typescript` | Babel strips types, then as above | JS | type errors are **not** reported, only runtime behaviour |
| `react` (`jsx`, `tsx`) | Babel + React 18 UMD. The learner defines `App`, which is rendered into `#root` | JS against the DOM | hooks (`useState`, `useEffect`, `useRef`, `useMemo`, `useCallback`, `useReducer`, `useContext`, `createContext`, `Fragment`) are pre-declared, and `import` lines are stripped |
| `html` | the learner's HTML is the document | JS run after `load` | |
| `css` | `fixture` HTML + the learner's CSS in a `<style>` | JS using `getComputedStyle` | provide a `fixture` |
| `python` | Pyodide (CPython 3.12 in WebAssembly) | Python statements in the learner's namespace, using `assert` | stdlib is available, and Pyodide packages (numpy, pandas…) load automatically from imports. The first run downloads about 10 MB. |

`import`/`export` lines are stripped for JS-family languages, so learners may write module-style code.

**Test helpers available in JS tests:**

| Helper | |
| --- | --- |
| `assert(cond, msg?)` | |
| `assert.equal(actual, expected, msg?)` | strict `===` |
| `assert.deepEqual(actual, expected, msg?)` | JSON comparison (key order matters) |
| `assert.includes(haystack, needle, msg?)` | substring |
| `assert.throws(fn, msg?)` / `await assert.rejects(fn, msg?)` | |
| `await tick(ms?)` | wait for timers and re-renders |
| `$(sel)`, `$$(sel)`, `textOf(sel?)` | DOM queries. `textOf` collapses whitespace. |
| `await typeInto(selOrEl, value)` | sets a value and fires `input`/`change` (works with React controlled inputs) |
| `await click(selOrEl)` | clicks, then waits for re-render |

Tests run in order and **share state**: a React test can type in test 3 and assert the result in test 4. `console.log` output is shown to the learner.

**Sandbox limits.** No network access (do not `fetch` real URLs; pass fake async functions in as parameters instead), no npm packages beyond the ones above, no Node APIs, no access to the project's files. A run times out after 8 s (25 s when Babel or React must load, 60 s for the first Python run).

### Writing good exercises

1. **Extract the pure core** of something the project does (validation, a reducer, a retry loop, a transform, a component's state logic). Mention in the prompt where it lives in their code.
2. Specify behaviour precisely in the prompt: inputs, outputs, edge cases, exact strings if tests compare strings.
3. Use **3-6 tests** named like requirements ("rejects a malformed email"), including edge cases. One test should cover the main path.
4. The **starter must fail** and the **solution must pass**. Check with `node scripts/validate.js <slug> --run-exercises`, which runs JS/TS in Node and Python with the local `python3`. Check React/HTML/CSS exercises by careful reading.
5. Use dependency injection for side effects: `withRetry(fn)`, not `withRetry()` calling Resend.

## ordering

```json
{ "id": "route-order", "type": "ordering",
  "prompt": "Put the steps of `POST /api/signup` in order.",
  "items": [ { "id": "parse", "text": "Parse the JSON body" }, { "id": "validate", "text": "Validate the email" } ],
  "correctOrder": ["parse", "validate"],
  "explanation": "…" }
```

Score: the fraction of items in the correct position. Use 4-7 items. Good for request lifecycles, deploy pipelines, incident response and migration steps.

## free-response

```json
{ "id": "debug-no-email", "type": "free-response",
  "prompt": "A user says they never got the confirmation email. Where would you look, in what order?",
  "rubric": [
    "Confirms the row exists in Postgres, proving the request reached the server",
    { "point": "Checks Cloud Run logs for an error from the Resend call", "weight": 2 }
  ],
  "modelAnswer": "…" }
```

- Graded by the learner's coding AI ([08](08-ai-bridge.md)) against the rubric: live through a CLI, or queued for `keepup-grade`.
- Learners can **self-assess** instead: they see the model answer and tick the rubric points they covered. Self-assessed scores are multiplied by 0.8.
- Write 3-5 rubric points, each a specific, checkable idea. `modelAnswer` should hit every point.
- This is the best activity for architecture: debugging scenarios, trade-off decisions, "explain it to a teammate".

## playground

```json
{ "id": "html-play", "type": "playground", "language": "html", "prompt": "Try swapping the label for a span.", "starter": "<form>…</form>", "fixture": "…" }
```

Ungraded. It does not count towards finishing the lesson. Same languages as code-exercise.
