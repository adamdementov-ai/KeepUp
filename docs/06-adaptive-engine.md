# 06 · The adaptive engine

Implemented in `web/js/adaptive.js` as pure functions, and unit-tested in `tests/adaptive.test.mjs`. Course authors need to understand it to design good branches. **Keep this document in sync with the code.**

## Learner state (`progress.json`)

Written only by the browser. Coding AIs must never edit it.

```json
{
  "schemaVersion": 1,
  "activeTrack": "mixed",
  "capabilities": { "js.async-await": { "mastery": 0.62, "attempts": 3, "box": 2, "due": "2026-11-29T…", "lastSeen": "…", "changedInApp": "recheck-…" } },
  "lessons": { "js-async": { "status": "completed", "attempts": 1, "lastScore": 0.67, "bestScore": 0.67, "completedAt": "…" } },
  "activities": { "js-async/event-loop": { "score": 1, "attempts": 1, "response": "A D C B", "at": "…" } },
  "tracks": { "mixed": { "pending": "js-async-refresher", "returnTo": "arch-request-flow" } },
  "path": [ { "lessonId": "js-async", "trackId": "mixed", "score": 0.67, "branch": null, "next": "arch-request-flow", "at": "…" } ],
  "appliedChangeSets": ["scan-2026-11-20"]
}
```

## Activity scores

| Type | Score |
| --- | --- |
| multiple-choice | 1 or 0 (multi-answer: (right − wrong) / #correct, ≥ 0). First attempt counts. |
| predict-output | 1 or 0 after normalisation. First attempt counts. |
| ordering | fraction of items in the correct position. First attempt counts. |
| code-exercise | passed / total − 0.1 × hints used, capped at 0.3 if the solution was viewed. Recorded on each Submit. |
| free-response | the AI grade (0-1), or self-assessment × 0.8 |
| playground | not scored |

## Mastery (per capability)

Every recorded graded activity updates mastery for each capability it assesses (`activity.capabilities`, or else the lesson's):

```
first time:  mastery = score × 0.85
afterwards:  mastery = mastery + 0.4 × (score − mastery)
```

An exponential moving average: recent evidence counts most, and a single lucky answer cannot max it out. The UI bands it as ≥ 0.8 strong, 0.5-0.8 developing, < 0.5 weak.

## Lesson score and completion

`lessonScore` = the weighted mean of graded activity scores (unanswered = 0). **Finish lesson** is enabled once every graded activity has been answered. On finish:

1. Record attempts, last score and best score. The status becomes `completed`.
2. **Spaced review (Leitner boxes).** For each capability in the lesson, average the scores of its activities. If the average is ≥ the pass score, the box goes up (max 5). Otherwise the box resets to 1. The next review is due after `[1, 3, 7, 16, 35]` days for boxes 1-5.
3. **Branching.** Check `branches` in order. The first whose `when` matches picks `goto`. Otherwise use `next` (default `$next`).
   - `$next`: the first lesson in the current track's sequence that is not completed or skipped.
   - `$return`: the `returnTo` lesson remembered when the learner left the spine.
   - `$end`: no next lesson.
   - Going to a lesson outside the sequence stores `returnTo` = the next unfinished spine lesson **after the one that branched** (or, if there is none, the first unfinished one).
   - A `skip` branch marks the spine lessons between the current lesson and the target as `skipped`.
   - A matched branch sets `tracks[track].pending`, so the dashboard's "Up next" shows the branch target with the reason "Chosen by your last lesson result".

## Recommendations ("Up next")

For the active track, in priority order:

1. the `pending` branch target, if any
2. the lesson the last result card pointed to (`resume`), if it is still unfinished, so the dashboard and the result card always agree
3. the first sequence lesson that is not completed or skipped (with a note if its prerequisites are unfinished)
4. if the whole track is done, the most urgent due review
5. otherwise "Track complete"

**Due for review** lists capabilities whose `due` date has passed, weakest first, each linked to a lesson in the track that covers it.

## App-change decay

When `inventory.history` contains an entry whose `id` is not yet in `appliedChangeSets`, then for each capability in its `changed` and `added` lists that the learner has already been assessed on:

```
mastery = mastery × 0.7;  box = 1;  due = now;  changedInApp = <history id>
```

The dashboard shows "Your app changed" and those capabilities move into **Due for review**. This is how continual rechecking reaches the learner: what they knew may no longer be true, so they get asked again.

## Tuning constants

In `adaptive.js`: `FIRST_EXPOSURE_FACTOR = 0.85`, `LEARNING_RATE = 0.4`, `CHANGE_DECAY = 0.7`, `REVIEW_INTERVAL_DAYS = [1, 3, 7, 16, 35]`, and the default `passScore = 0.7` (per course or lesson).
