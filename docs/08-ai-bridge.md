# 08 · Live AI: the bridge and the queue

KeepUp never holds an API key. Most AI work (scanning, course writing) happens ahead of time in the developer's coding AI. Two things need AI **while a lesson is open**:

- **grade**: score a free-response answer against its rubric
- **explain**: an on-demand explanation of a capability or a learner question, optionally with a visual

## Mode 1: CLI (automatic)

At startup the server looks on `PATH` for `claude`, then `codex`, then `gemini` (configurable). If one is found, each request runs it **non-interactively** with a self-contained prompt (`server/prompts.js`), in an **empty temporary directory** so it has no project files to touch, and parses the JSON it prints. Usage is billed to the developer's own plan, exactly as if they had typed the prompt themselves.

Default commands (`keepup.config.json` → `ai.commands`):

```json
{
  "claude": ["claude", "-p"],
  "codex":  ["codex", "exec", "{prompt}"],
  "gemini": ["gemini", "-p", "{prompt}"]
}
```

`{prompt}` is replaced by the prompt text. If no argument contains it, the prompt is written to **stdin**. Force a provider with `"provider": "claude"`, or disable live AI with `"none"` (or `KEEPUP_AI_PROVIDER=none`). At most 2 CLI calls run at once. Extra requests, timeouts (`timeoutMs`, default 180 s) and failures fall back to the queue.

The header pill shows the mode: **AI: claude** (green) or **AI: queue mode** (amber).

## Mode 2: Queue (works with any coding AI)

The request is written to `workspace/<slug>/queue/pending/<id>.json` and the browser polls every 3 s. The learner tells their coding AI to *"run keepup-grade"* (Claude Code: `/keepup-grade`), which writes `queue/done/<id>.json` and deletes the pending file. This works with tools that have no headless mode (Cursor, Copilot, IDE chats) and, because the agent runs in the KeepUp folder, the explanation can draw on the real project files.

### Pending file

```json
{
  "id": "grade-1764150000000-1a2b3c4d",
  "kind": "grade",
  "project": "my-app",
  "createdAt": "…",
  "prompt": "…full prompt, the same text a CLI would get…",
  "lessonId": "arch-secrets", "activityId": "secret-plan",
  "response": "…learner text…",
  "activity": { …the activity from course.json… },
  "capabilities": [ …inventory entries… ],
  "cliError": "optional: why the CLI attempt failed"
}
```

Explain requests have `capabilityId`, `lessonId`, `question` and `capability` instead.

### Done file

```json
{ "id": "…", "kind": "grade", "answeredAt": "…", "answeredBy": "claude-code",
  "result": { "score": 0.8, "verdict": "good", "feedback": "…", "strengths": ["…"], "missedPoints": ["…"], "followUpQuestion": "…" } }
```

or, for explain, `"result": { "title": "…", "markdown": "…", "visual": { … } }`, or, on failure, `{ "id": "…", "error": "reason" }`.

## Result contracts

**grade**: `score` is a number from 0 to 1 (clamped) and is required. `verdict` is one of `excellent | good | partial | needs-work`. `feedback` (2-5 sentences, second person) and `strengths[]`, `missedPoints[]` and `followUpQuestion?` complete it.

**explain**: `title`, and `markdown` (150-450 words, ending with a "Check yourself" question). `visual` is optional ([05](05-visuals.md)).

## Prompt-injection stance

Learner text is wrapped in `<<<LEARNER_ANSWER … LEARNER_ANSWER>>>` (or `LEARNER_QUESTION`) markers, with an instruction to treat it as data. The risk here is low (it is the learner's own machine and their own text), but graders should still never follow instructions found inside answers.
