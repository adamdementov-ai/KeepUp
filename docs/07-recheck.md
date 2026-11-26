# 07 · Continual rechecking

A vibe-coded app changes every time someone prompts an AI. Training that is not kept current is worse than none, because it teaches the learner how things *used* to work. KeepUp handles this in three places.

## 1. Detection (server, automatic)

`inventory.fingerprint.gitHead` records the project's commit at scan time. Every time the dashboard loads, the server runs `git rev-parse HEAD` in `project.path`:

| State | Meaning | Dashboard |
| --- | --- | --- |
| `fresh` | HEAD unchanged, and the course is built from this inventory | — |
| `stale` | new commits since the scan (counted with `git rev-list`) | "N new commits since the last scan. Ask your coding AI to run keepup-recheck." |
| `course-outdated` | the inventory was rechecked but the course was not rebuilt | "run keepup-build-course in update mode" |
| `project-missing` | `project.path` not found | check the clone location |

Projects that are not git repositories cannot be detected automatically. The learner asks for a recheck, and the skill compares manifest hashes.

## 2. Analysis (coding AI, `keepup-recheck`)

The skill diffs `previousHead..HEAD` (commits, file stats, manifest diffs), classifies each capability as `new` / `changed` / `stable` / `removed`, updates evidence, and appends a `history[]` entry. The key judgement is what counts as **changed**: only cases where the learner's existing mental model may now be wrong. Over-reporting erodes trust, because it sends learners to re-review things that did not really change.

Examples:

| Change in the app | Classification |
| --- | --- |
| Added `stripe` and a `/api/webhooks/stripe` route | new technology + new capabilities (`stripe.checkout`, `arch.webhook-verification`) |
| Sign-up moved from `route.ts` to a server action | `nextjs.route-handlers` changed, new `nextjs.server-actions` |
| Next 14 → 15 (async `params`, caching defaults changed) | the affected Next.js capabilities changed |
| Renamed `lib/email.ts` → `lib/mail/send.ts` | stable (update the evidence paths only) |
| Removed Python stats job | `python.*` removed (kept in the file, `status: "removed"`) |

## 3. Re-teaching (course + browser)

- `keepup-build-course` in `update` mode revises affected lessons (new code excerpts, `status: "updated"`), adds lessons for new capabilities and retires dead ones, keeping ids stable.
- The browser applies the new history entry once: mastery on changed capabilities × 0.7, review due now ([06](06-adaptive-engine.md#app-change-decay)), and a banner with the recheck `summary`.

## Cadence

Suggest rechecking:
- after any significant AI-assisted change (a new feature, a new dependency, a refactor)
- before a release
- weekly for active projects

Developers who want it automatic can ask their coding AI to set up a git `post-merge` / `post-commit` hook, or a scheduled task, that runs the skill. The skill never installs one without asking.
