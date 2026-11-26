# 03 · The course format (`course.json`)

A course is a set of **lessons** arranged into **tracks**, with **branches** that adapt the path to each learner. It is written by `keepup-build-course`. Schema: `schemas/course.schema.json`. Complete working reference: `workspace/example-waitlist/course.json`.

## Top level

```json
{
  "schemaVersion": 1,
  "project": "my-app",
  "title": "My App",
  "generatedAt": "2026-11-26T12:00:00Z",
  "generatedBy": "claude-code",
  "basedOn": { "gitHead": "<inventory.fingerprint.gitHead>", "inventoryScannedAt": "<inventory.fingerprint.scannedAt>" },
  "defaults": { "passScore": 0.7 },
  "tracks": [ ... ],
  "lessons": [ ... ]
}
```

`basedOn.gitHead` must match the inventory, or the dashboard shows "course outdated".

## Tracks

```json
{ "id": "language", "title": "Languages & platforms", "description": "…", "sequence": ["html-css-layout", "js-async", "…"] }
```

Every course defines these three, in this order:

| id | What it is for |
| --- | --- |
| `mixed` | Default. Language lessons interleaved with the architecture lesson that gives them context. Best for most learners. |
| `language` | Languages, frameworks, libraries, platforms and services in the stack. |
| `architecture` | How the system fits together and behaves under change, failure, load and attack. |

`sequence` is the **spine**: the default order. Put only core (non-`optional`) lessons in sequences. A lesson may appear in several tracks (typically `language` + `mixed`, or `architecture` + `mixed`). Learners can switch tracks at any time. Progress is shared, so a lesson finished in one track counts in the others.

## Lessons

```json
{
  "id": "js-async",
  "title": "Promises and async/await in your signup route",
  "track": "language",
  "level": "foundational",
  "estimatedMinutes": 15,
  "capabilities": ["js.async-await"],
  "prerequisites": ["html-css-layout"],
  "summary": "What await actually does, and the bug a missing await causes.",
  "objectives": ["Predict the order async code runs in", "…"],
  "optional": false,
  "status": "new",
  "passScore": 0.7,
  "sections": [ … ],
  "branches": [ … ],
  "next": "$next"
}
```

| Field | Notes |
| --- | --- |
| `id` | kebab-case, unique, **stable forever** (progress is keyed by it) |
| `track` | `language` or `architecture`: the lesson's main nature |
| `capabilities` | inventory ids this lesson teaches. Activities default to these. |
| `prerequisites` | **lesson** ids. Advisory: the UI warns but never blocks. |
| `optional` | `true` for lessons reachable only by branches (refreshers, deep dives) |
| `status` | `new` / `updated` after a recheck, `retired: true` to hide a lesson without deleting it |
| `passScore` | overrides `defaults.passScore` |
| `next` | where to go when no branch matches: a lesson id, `$next` (the next unfinished lesson in the current track), `$return` (back to the spine after a detour), or `$end` |

## Sections

A lesson is an ordered list of sections:

| type | Fields | Use |
| --- | --- | --- |
| `markdown` | `markdown` | Explanation. GitHub-flavoured Markdown (tables, code fences). Sanitised. |
| `callout` | `tone` (`info` / `warning` / `success`), `title?`, `markdown` | Key warnings ("never prefix secrets with NEXT_PUBLIC_") |
| `code` | `code`, `language`, `file?`, `lines?`, `caption?` | Excerpts from the learner's project (set `file`), or generic examples (omit `file`, say so in the caption) |
| `visual` | `visual` | A diagram or chart, see [05](05-visuals.md) |
| `activity` | `activity` | An interactive, scored exercise, see [04](04-activity-types.md) |

## Branches: making it adaptive

When the learner presses **Finish lesson**, the engine computes the lesson score (the weighted mean of activity scores), then checks `branches` **in order**. The first match decides the next lesson. If none match, `next` decides.

```json
"branches": [
  { "id": "async-refresh", "when": { "scoreBelow": 0.6 }, "goto": "js-async-refresher", "kind": "remediate",
    "label": "Async code tripped you up - a short visual refresher comes next." },
  { "id": "async-deep", "when": { "scoreAtLeast": 0.9, "masteryAtLeast": { "capability": "js.async-await", "value": 0.8 } },
    "goto": "js-concurrency-deep-dive", "kind": "deepen" }
]
```

### Conditions (`when`)

All keys must hold (AND). An empty `when`, or `{ "always": true }`, always matches.

| Key | Value | True when |
| --- | --- | --- |
| `scoreBelow` | number | lesson score < value |
| `scoreAtLeast` | number | lesson score ≥ value |
| `activityScoreBelow` | `{ activity, value }` | that activity's score < value (unanswered counts as 0) |
| `activityScoreAtLeast` | `{ activity, value }` | that activity's score ≥ value |
| `masteryBelow` | `{ capability, value }` | the learner's mastery of a capability (across all lessons) < value |
| `masteryAtLeast` | `{ capability, value }` | mastery ≥ value |
| `attemptsAtLeast` | number | this lesson has been finished at least N times (including now) |

For OR logic, write two branches.

### Kinds

| kind | Pattern | Target |
| --- | --- | --- |
| `remediate` | struggled → re-teach differently | an `optional` refresher with `"next": "$return"`, or an earlier core lesson that holds a missing prerequisite |
| `deepen` | excelled → go further | an `optional` deep dive with `"next": "$return"` |
| `skip` | excelled → jump ahead | a later lesson **in the same sequence**. The lessons in between are marked *skipped* (they count as done, and the learner can still open them). |
| `advance` | explicit choice of the next core lesson | any lesson |

The kind sets the default explanation shown to the learner. Override it with `label`, a one-sentence explanation in the second person. Always tell learners *why* their path changed.

### `$return`

When a branch sends the learner to a lesson that is **not in the current track's sequence**, the engine remembers the next unfinished spine lesson. A detour lesson with `"next": "$return"` goes back there. Use this for every optional lesson.

### Design rules

- At least one `remediate` branch for each high-risk capability's main lesson.
- At least one `deepen` branch per track.
- Refreshers must **teach differently** (an analogy, a visual, smaller steps), not repeat the same text.
- Never create loops a learner cannot escape. A refresher should not branch back to itself. Use `attemptsAtLeast` if you want "retry once, then move on".
- The validator checks that every `goto` exists, that optional lessons are reachable, and that sequences contain no optional or retired lessons.

## Versioning and updates

- Never rename lesson ids or activity ids. To replace a lesson, retire the old one (`"retired": true`, and remove it from sequences) and add a new id.
- After a recheck, set `status: "updated"` on revised lessons and `status: "new"` on added ones. The dashboard labels them.
- Bump `generatedAt` and `basedOn` on every write.
