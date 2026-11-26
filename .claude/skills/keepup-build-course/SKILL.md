---
name: keepup-build-course
description: Turn workspace/<slug>/inventory.json into workspace/<slug>/course.json - an adaptive course of short lessons with language, architecture and mixed tracks, branching paths based on learner performance, runnable in-browser exercises and AntV diagrams, all grounded in the project's real code. Also used to add lessons on a topic or to update a course after a recheck.
---

# keepup-build-course

**Goal:** write `workspace/<slug>/course.json`, a course that takes this developer from "I shipped it" to "I understand it", using their own code as the textbook.

**Inputs:** a slug with an existing `workspace/<slug>/inventory.json` (run `keepup-scan` first if it is missing). Optionally a **mode**:

- `create` (default when there is no course.json): build the full course.
- `update` (after `keepup-recheck`): revise lessons for changed capabilities, add lessons for new ones, retire removed ones. **Keep existing lesson ids**, because learner progress is keyed by them.
- `add <topic>` (for example "add lessons about Stripe webhooks"): append lessons and wire them into the tracks.

**Specs to read first:** `docs/03-course-format.md` (structure, tracks, branching), `docs/04-activity-types.md` (activities and tests), `docs/05-visuals.md` (diagrams), `docs/06-adaptive-engine.md` (how scores drive branches) and `docs/09-teaching-quality.md` (the quality bar). The bundled `workspace/example-waitlist/course.json` is a complete working reference: imitate its structure.

---

## Step 1: Plan the curriculum before writing any lesson

1. Load the inventory. Group capabilities by `track` and sort each group topologically by `prerequisites`, then by `risk` (high first) and `level` (foundational first).
2. **Cluster capabilities into lessons.** One lesson covers 1 to 3 closely related capabilities. Every capability must be covered by at least one lesson, and every `risk: high` capability by an activity that directly assesses it.
3. **Size:** about 8 to 15 core lessons for a small app and 15 to 30 for a large one, at 8 to 20 minutes each. A first course does not need to be exhaustive. Cover every high-risk and foundational capability first, then add the rest.
4. **Write the plan as a short table in your reply to the developer** (lesson id, title, track, capabilities, minutes). For large projects, ask whether to proceed before writing everything. Otherwise continue.

## Step 2: Design the tracks

Every course has three tracks (see `docs/03-course-format.md#tracks`):

| id | contains | order |
| --- | --- | --- |
| `language` | lessons whose `track` is `language` | prerequisite order, foundational first |
| `architecture` | lessons whose `track` is `architecture` | from "how a request flows" outward to security, reliability, deploy, scale |
| `mixed` | both, interleaved | a language lesson followed by the architecture lesson that puts it in context |

Lessons with `optional: true` (remediation and deep dives) are reachable **only through branches**, so leave them out of every `sequence`.

## Step 3: Design the branching (what makes it adaptive)

For each core lesson, ask *"what should happen if the learner struggles, and what if they fly through?"* Then add `branches`:

- **Remediate:** `{ "when": { "scoreBelow": 0.6 }, "goto": "<refresher-lesson>", "kind": "remediate" }`. A refresher is a separate `optional` lesson that re-teaches the same capability **differently** (an analogy, a visual, a smaller step) with fresh activities. End it with `"next": "$return"` to resume the track.
- **Deepen:** `{ "when": { "scoreAtLeast": 0.85 }, "goto": "<deep-dive>", "kind": "deepen" }`. This offers advanced material to strong learners. Also `optional`, also `"next": "$return"`.
- **Skip:** `{ "when": { "scoreAtLeast": 0.9 }, "goto": "<later-lesson>", "kind": "skip" }`. Jumps forward on the spine and marks the lessons in between as skipped. Use it only when the skipped lessons are genuinely implied by this lesson's mastery.
- **Cross-track remediation:** an architecture lesson can send a learner back to the language lesson that holds a missing prerequisite (as the example's `arch-request-flow` does).
- More conditions: `activityScoreBelow` (a specific activity failed), `masteryBelow` (on a capability, across lessons) and `attemptsAtLeast`. See `docs/06-adaptive-engine.md`.

**Minimums:** at least **one remediation branch per high-risk capability**, at least **one deepen branch per track**, and every `goto` must point to an existing lesson id or `$next` / `$return` / `$end`. Branches are checked in order, and the first match wins.

## Step 4: Write each lesson

Follow this shape (full field list in `docs/03-course-format.md`):

1. **Hook** (`markdown`): 2 to 4 sentences connecting the concept to something the learner's app does. Name the feature and the file.
2. **Concept** (`markdown`): the idea in plain language, with the minimum jargon. Define every term the first time.
3. **Their code** (`code` section with `file` and `lines`): a real excerpt from the project, 5 to 30 lines, trimmed with `// ...` if needed. **Copy it exactly.** Never paraphrase code as if it were theirs.
4. **Visual** (`visual`) when structure or flow matters: use `flow` for request paths and data flow, `sequence` for call order, `layers` for tiers, `comparison` for trade-offs, `chart` for numbers, and `concept-map` for how ideas relate. Use the project's real component names.
5. **Activities** (`activity`): two to four per lesson, mixing types:
   - Start cheap (`multiple-choice` or `predict-output`) to check the concept.
   - Then **do** something (`code-exercise`) or **order** something (`ordering`).
   - For architecture, include a `free-response` scenario ("a user reports X; where do you look?"), graded by AI against your rubric.
   - Optionally end with a `playground` to explore.
6. `objectives`, `summary`, `estimatedMinutes`, `level`, `capabilities` and `prerequisites` (lesson ids).

### Rules for code exercises (critical)

- They run in a **browser sandbox**: no network, no npm packages, no project files, no Node APIs (`fs`, `process`), no database. React exercises get React 18 globals (`useState` and the other hooks are pre-declared). Python gets the standard library plus Pyodide packages loaded from imports.
- **Isolate the concept** the project uses: extract the pure logic (validation, a reducer, a retry loop, a data transform, a component's state logic) into a self-contained function.
- Write **3 to 6 tests** with clear names that read like requirements. Include at least one edge case.
- The **starter must fail** at least one test, and the **solution must pass all of them**. Run the check described in Step 6.
- Give 1 to 3 progressive `hints`. The first nudges, and the last nearly gives it away.

### Rules for free-response rubrics

- 3 to 5 rubric points, each a **specific, checkable idea** ("rotates the credentials first because the old ones are compromised"), not "good explanation".
- A `modelAnswer` that would score 100%.

### Voice

Second person, direct, warm, no filler. Assume a smart person who has shipped this app but may never have formally learned the concept. Never condescend, and never say "simply" or "just". See `docs/09-teaching-quality.md`.

## Step 5: Assemble course.json

```json
{
  "schemaVersion": 1,
  "project": "<slug>",
  "title": "<Project name>",
  "generatedAt": "<ISO now>",
  "generatedBy": "<tool/model>",
  "basedOn": { "gitHead": "<inventory.fingerprint.gitHead>", "inventoryScannedAt": "<inventory.fingerprint.scannedAt>" },
  "defaults": { "passScore": 0.7 },
  "tracks": [ { "id": "mixed", ... }, { "id": "language", ... }, { "id": "architecture", ... } ],
  "lessons": [ ... ]
}
```

`basedOn.gitHead` **must equal** the inventory's `fingerprint.gitHead`, or the dashboard will report the course as outdated.

In `update` mode, also:
- set `status: "updated"` on lessons you revised and `status: "new"` on new ones
- for removed capabilities: drop them from lessons. If a lesson is left with nothing, remove it from all `sequence`s and mark it `"retired": true` (do not delete it, so old progress still resolves)
- keep every existing `id` stable, both lesson ids and activity ids

## Step 6: Validate, and verify the exercises

1. `node scripts/validate.js <slug>` must report **0 errors**. It checks structure, ids, references, branch targets, cycles, and that every capability is covered.
2. `node scripts/validate.js <slug> --run-exercises` runs every JavaScript/TypeScript exercise in Node and every Python exercise with the local `python3`, checking that the **solution passes and the starter fails**. DOM exercises (react, html, css) are reported as "not run". Check those by tracing each test against the solution by hand, and tell the developer which ones to try first in the browser.
3. Fix and repeat until it is clean.

## Step 7: Report

Tell the developer:
- the number of lessons per track, and the total estimated time
- the branching you built (a remediation, deepen or skip count, and one example)
- how to start: `npm start`, then open http://localhost:4477 and pick a track
- that free-response answers are graded live if a supported CLI is installed (`claude`, `codex`, `gemini`), and otherwise queued for `keepup-grade`
