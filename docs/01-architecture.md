# 01 · How KeepUp works

KeepUp is a **local, browser-based training app** whose content is written by the learner's own coding AI. There is no hosted service: you clone it, it reads files, and every token of AI usage comes from the subscription of the coding AI that (probably) wrote the app being studied.

```
 ~/code/
 ├── my-app/                 the developer's (vibe-coded) application   [read only]
 └── KeepUp/                 this repo
     ├── AGENTS.md, .claude/skills/    instructions the coding AI follows
     ├── catalog/                      baseline capabilities per technology
     ├── workspace/my-app/
     │   ├── inventory.json            ← written by the AI (keepup-scan / keepup-recheck)
     │   ├── course.json               ← written by the AI (keepup-build-course)
     │   ├── progress.json             ← written by the browser (learner state)
     │   └── queue/{pending,done}/     ← live AI requests when no CLI is available
     ├── server/                       zero-dependency Node server (localhost only)
     └── web/                          the browser app (no build step)
```

## The loop

```
  ┌──────────────── coding AI (developer's subscription) ────────────────┐
  │  keepup-scan ──► inventory.json ──► keepup-build-course ──► course.json │
  │        ▲                                                       │       │
  │  keepup-recheck (app changed)                    keepup-grade (queue)  │
  └────────┼───────────────────────────────────────────────────────┼───────┘
           │                                                       ▼
     git HEAD moved?  ◄── server compares ──►  browser: lessons, exercises, visuals,
                                                mastery, branching, reviews
```

1. **Scan.** The coding AI reads the project and writes a capability inventory: every language-level and architecture-level skill a developer needs for this app, each tied to evidence in the code. See [02](02-capability-inventory.md).
2. **Build.** The AI writes a course of short lessons, organised into `language`, `architecture` and `mixed` tracks with branching. See [03](03-course-format.md).
3. **Learn.** The developer runs `npm start` and works through lessons in the browser. Exercises run client-side in sandboxes. Results update per-capability mastery and spaced-review schedules ([06](06-adaptive-engine.md)).
4. **Live AI.** Free-text answers and "explain this" requests go to the AI bridge. If a supported CLI is installed (`claude`, `codex`, `gemini`), the server calls it directly. Otherwise the request is queued and the developer asks their coding AI to run `keepup-grade` ([08](08-ai-bridge.md)).
5. **Recheck.** The server records the project's git HEAD at scan time. When HEAD moves, the dashboard says so. `keepup-recheck` diffs the change, updates capabilities, appends a history entry, and updates the course. The browser then decays mastery on changed capabilities and schedules reviews ([07](07-recheck.md)).

## Why it is built this way

| Constraint | Consequence |
| --- | --- |
| No hosted backend, no API keys | All generation is done ahead of time by the developer's coding AI and stored as JSON. Live AI goes through their CLI or a file queue. |
| The coding AI is the author | Formats are plain JSON with schemas, a validator and long-form docs, so any agent can produce them reliably. |
| Training must be hands-on | Exercises run in the browser: JS/TS/React through Babel, HTML/CSS through iframes, Python through Pyodide. |
| Teaching, not just testing | Lessons combine prose, real code excerpts and AntV-powered diagrams. On-demand explanations can add more. |
| Apps change constantly | Inventory history plus git fingerprinting makes staleness visible, and reviews are scheduled automatically. |

## Server (`server/`)

- `server.js`: HTTP server bound to **127.0.0.1**. It serves `web/` and a JSON API under `/api/`.
- `workspace.js`: reads and writes workspace files, and computes project status (`fresh`, `stale`, `course-outdated`, `project-missing`, `example`).
- `ai-bridge.js` and `prompts.js`: live AI through CLIs or the queue.
- `config.js`: reads `keepup.config.json` (optional; copy it from `keepup.config.example.json`).

Security: the server answers only to `Host: localhost:<port>` or `127.0.0.1:<port>` (a DNS-rebinding guard), and every API call must carry a random per-launch token embedded in `index.html` (so other websites cannot drive it). Slugs and ids are validated before they touch the filesystem.

### API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/projects` | List workspace projects with status |
| GET | `/api/projects/:slug` | inventory + course + progress + status |
| GET | `/api/projects/:slug/status` | Staleness check against the project's git HEAD |
| GET / PUT | `/api/projects/:slug/progress` | Learner state |
| GET | `/api/ai/status` | `cli` (with provider) or `queue` mode |
| POST | `/api/projects/:slug/ai/grade` | `{ lessonId, activityId, response }` |
| POST | `/api/projects/:slug/ai/explain` | `{ capabilityId?, lessonId?, question? }` |
| GET | `/api/projects/:slug/queue/:id` | Poll a queued request |

## Browser app (`web/`)

Plain ES modules with no build step. Views: projects → project dashboard (track tabs, up next, reviews due, capabilities list and map, learning-path map) → lesson player → capability detail.

| Module | Role |
| --- | --- |
| `js/app.js` | router and views |
| `js/adaptive.js` | mastery, reviews, branching (pure functions, unit-tested) |
| `js/activities.js` | activity renderers |
| `js/runners.js` | sandboxed code execution |
| `js/visuals.js` | diagrams and charts |
| `js/api.js` | server client |

### Browser libraries

Loaded from jsDelivr at pinned versions (an internet connection is needed for these. Lessons still render offline, and visuals fall back to text):

| Library | Version | Used for |
| --- | --- | --- |
| marked | 12.0.2 | Markdown |
| DOMPurify | 3.1.6 | sanitising all AI-written HTML/SVG |
| @antv/g6 | 5.0.51 | flow and concept-map diagrams |
| @antv/g2 | 5.2.12 | charts |
| @babel/standalone | 7.26.10 | TypeScript / JSX in sandboxes |
| react, react-dom (UMD) | 18.3.1 | React exercises |
| Pyodide | 0.26.4 | Python exercises |

All learner and AI-written code runs in `<iframe sandbox="allow-scripts">` **without** `allow-same-origin`. That gives it an opaque origin, so it cannot read the page, the token or the API.
