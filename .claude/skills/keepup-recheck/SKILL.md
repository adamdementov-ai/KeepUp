---
name: keepup-recheck
description: Re-scan a project KeepUp already knows (workspace/<slug>/inventory.json) after the app has changed - diff dependencies and code since the last scan, update capabilities (added/changed/removed), append a history entry so the browser schedules reviews, then update the course. Use when the dashboard says "app changed", or the user says their app changed / asks to recheck / update KeepUp.
---

# keepup-recheck

**Goal:** keep the training **true to the app as it is today**. Apps that are largely AI-written change fast: a new dependency, a rewritten auth flow, a move from REST to server actions. Each change can silently invalidate what the developer thinks they know. Recheck finds those changes, updates the inventory, and tells the browser which capabilities to review.

**Inputs:** a slug (or ask). Requires an existing `workspace/<slug>/inventory.json`.

**Outputs:** an updated `inventory.json` with a **new `history[]` entry**, then an updated `course.json` (by running `keepup-build-course` in `update` mode).

**Spec:** `docs/07-recheck.md`.

---

## Step 1: Measure what changed

1. Read `inventory.json`. Note `project.path`, `fingerprint.gitHead`, `fingerprint.manifests` and `fingerprint.scannedAt`.
2. If the project is a git repo and `gitHead` is set:
   - `git -C <path> rev-parse HEAD` gives the new head. If it equals the old one and no manifest hash changed, report **"no changes since <date>"** and stop.
   - `git -C <path> log --oneline <old>..HEAD` gives a commit summary (cap it at about 50 lines).
   - `git -C <path> diff --stat <old>..HEAD` shows which files changed.
   - `git -C <path> diff <old>..HEAD -- <manifests>` gives dependency changes.
   - If the old commit is unknown (for example after a history rewrite), fall back to step 3.
3. Not a git repo, or no usable old head: recompute the manifest hashes and compare them. Then re-survey the code like `keepup-scan` Step 2 and compare it with the existing capabilities.

## Step 2: Classify the impact on capabilities

Go through the changes and decide, per capability:

| Situation | Action |
| --- | --- |
| New technology or dependency that matters (a new framework, service, database, auth provider) | Add a technology and its capabilities. `status: "new"`. Add their ids to `added`. |
| A new pattern in existing tech (for example the first use of server actions, streaming or webhooks) | Add a capability. `status: "new"`. Add it to `added`. |
| A capability's evidence files changed **in a way that changes the concept** (a different auth flow, a moved boundary, a new failure mode) | Update `description`, `whyItMatters` and `evidence`. Set `status: "changed"`. Add it to `changed`. |
| A major version upgrade with breaking changes (React 18 → 19, Next 14 → 15, Pydantic 1 → 2) | Mark the affected capabilities `changed`, and mention the version in `whyItMatters`. |
| Only cosmetic edits in evidence files (renames, formatting, copy changes) | Update the `evidence` file paths and lines silently. Set `status: "stable"`. **Do not** add it to `changed`. |
| The technology or pattern is gone | Set `status: "removed"` and add it to `removed`. **Do not delete the entry**, because learner progress references it. |
| Unaffected | Set `status: "stable"`. |

Be conservative with `changed`. Every id you list there **lowers the learner's mastery and puts the capability up for review**. Only list capabilities where the learner's existing understanding could now be wrong or incomplete.

Also re-check `findings[]`: resolve findings that were fixed (`"resolved": true`) and add new ones. Tell the developer about new critical findings directly.

## Step 3: Write the inventory

1. Update `fingerprint` with the new `gitHead`, `scannedAt` (now), `scannedBy` and `manifests`.
2. Append to `history[]` (never rewrite old entries):

```json
{
  "id": "recheck-<YYYY-MM-DD>-<short-sha>",
  "scannedAt": "<ISO now>",
  "gitHead": "<new head>",
  "previousGitHead": "<old head>",
  "kind": "recheck",
  "summary": "One or two sentences for the dashboard, e.g. 'Added Stripe checkout and webhooks; sign-up now uses server actions instead of an API route.'",
  "commits": 14,
  "added": ["stripe.checkout-sessions", "arch.webhook-verification"],
  "changed": ["nextjs.route-handlers"],
  "removed": []
}
```

The `id` must be unique. The browser applies each history entry exactly once, decaying mastery for `changed` (and any previously known `added`) capabilities and making them due for review now.

3. Run `node scripts/validate.js <slug>` and fix any errors.

## Step 4: Update the course

Run **keepup-build-course in update mode** (follow `.claude/skills/keepup-build-course/SKILL.md`, mode `update`):

- revise the lessons that cover `changed` capabilities, updating their code excerpts to the new code
- write new lessons for `added` capabilities and wire them into the `language` / `architecture` / `mixed` sequences at sensible positions
- retire lessons whose only capabilities were `removed`
- set `basedOn.gitHead` to the new head

Validate again with `node scripts/validate.js <slug> --run-exercises`.

## Step 5: Report

Give the developer a short changelog in plain language:

- **What changed in your app** (from the commits and diff, in 3 to 6 bullets)
- **What that means for you**: new things to learn, and things that work differently now
- **What KeepUp did**: N capabilities added, M changed (now due for review), K removed; lessons updated or added
- any new findings

Suggest rechecking after every significant AI-assisted change, or weekly. If the developer wants this automated, suggest a git `post-merge` hook or a scheduled task that asks their coding AI to run `keepup-recheck`. Do not install one without asking.
