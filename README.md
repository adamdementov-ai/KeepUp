# KeepUp

**Adaptive, browser-based training that keeps you fluent in the technology inside your own app, powered by the coding AI you already use.**

You shipped an app with Claude Code, Codex, Cursor or another AI tool. It works. But could you explain how a sign-up gets from the button to the database? Would you notice if the AI's next change leaked an API key, or dropped an `await`? KeepUp turns *your* codebase into a personal course, so you understand what you've built and keep understanding it as the app changes.

- **Grounded in your code.** Your coding AI scans the project and lists every capability a developer of *this* app needs: language skills (TypeScript, React, Next.js, Python, CSS…) and architecture skills (request flow, secrets, retries, deployment, scaling…). Each one points to evidence in your files.
- **Adaptive.** Lessons branch on your results: a refresher that teaches it differently when you struggle, a deep dive or a skip when you fly through. Mastery is tracked per capability, with spaced reviews.
- **Hands-on, in the browser.** Run JavaScript, TypeScript, React, HTML/CSS and Python (via Pyodide) exercises against tests. Predict outputs, order request lifecycles, and explain debugging scenarios in your own words.
- **Teaches, not just tests.** Explanations use your real code, with diagrams and charts (AntV G6 and G2), plus on-demand "explain this to me".
- **Keeps up.** KeepUp notices new commits. Your AI rechecks what changed, updates the lessons, and puts the affected skills up for review.
- **No server, no API keys.** Everything runs locally. All AI work comes from your own coding AI subscription.

## Quick start

Requirements: **Node 18+** and a coding AI. Claude Code, Codex CLI and Gemini CLI work best because KeepUp can call them for live grading. Any agent that reads files works through the queue.

```bash
cd ~/code                      # the folder that holds your projects
git clone <this repo> KeepUp
cd KeepUp
npm start                      # → http://localhost:4477
```

Open the bundled **Example: Waitlist app** to see what a course looks like. Then, in your coding AI, **opened in the KeepUp folder**:

```
Run keepup-scan on ../my-app
Run keepup-build-course for my-app
```

In Claude Code these are `/keepup-scan ../my-app` and `/keepup-build-course my-app`. Refresh the browser and pick a track:

| Track | What you'll learn |
| --- | --- |
| **Mixed path** (default) | Each language concept followed by where it sits in your system |
| **Languages & platforms** | The languages, frameworks and services in your stack |
| **Architecture** | How it fits together, and how it fails, scales and stays secure |

When the dashboard says **"app changed"**, ask your AI to `run keepup-recheck`.

## How the AI is used

| Moment | Who does the work | How |
| --- | --- | --- |
| Scanning the app, writing lessons, rechecking | your coding AI | it follows `AGENTS.md` and the skills in `.claude/skills/` |
| Grading free-text answers, "explain this" | your coding AI | **CLI mode:** the server runs `claude -p` / `codex exec` / `gemini -p` for you. **Queue mode:** you say "run keepup-grade" and the page updates. |
| Exercises, scoring, branching, reviews | your browser | no AI needed |

Configure it in `keepup.config.json` (copy from `keepup.config.example.json`): port, provider (`auto`, `claude`, `codex`, `gemini` or `none`), and the exact commands to run.

## Repository layout

```
AGENTS.md                instructions for any coding AI working here (CLAUDE.md points to it)
.claude/skills/          keepup-scan, keepup-build-course, keepup-recheck, keepup-grade
docs/                    the full specification (start with 01-architecture.md)
catalog/                 baseline capabilities: HTML, CSS, JS/TS, React, Next.js, Python, FastAPI,
                         HTTP APIs, Resend, Cloud Run, SQL databases, auth, GitHub Actions, architecture
schemas/                 JSON Schemas for inventory.json and course.json
scripts/validate.js      validator the AI runs after every write (--run-exercises checks the tests)
server/                  zero-dependency local server (localhost only, per-launch token)
web/                     the browser app (plain ES modules, no build step)
workspace/<project>/     inventory.json, course.json (by the AI), progress.json (by the browser)
tests/                   npm test
```

## Documentation

1. [How KeepUp works](docs/01-architecture.md)
2. [The capability inventory](docs/02-capability-inventory.md)
3. [The course format: tracks and branching](docs/03-course-format.md)
4. [Activity types and in-browser execution](docs/04-activity-types.md)
5. [Visuals: AntV diagrams and charts](docs/05-visuals.md)
6. [The adaptive engine](docs/06-adaptive-engine.md)
7. [Continual rechecking](docs/07-recheck.md)
8. [Live AI: the CLI bridge and the queue](docs/08-ai-bridge.md)
9. [Teaching quality bar](docs/09-teaching-quality.md)

## Privacy and safety

- Everything stays on your machine. `workspace/*` (other than the example) is git-ignored, and so are your progress files.
- The server listens on `127.0.0.1` only, rejects foreign `Host` headers, and requires a per-launch token on every API call.
- Exercise code runs in sandboxed iframes with an opaque origin.
- The skills tell your AI never to modify your project and never to copy secret values into KeepUp files.
- Browser libraries load from jsDelivr at pinned versions, so an internet connection is needed for diagrams, React/TypeScript exercises and Python.

## Development

```bash
npm install                                      # pinned browser libraries + axe-core, for offline tests
npm test                                         # adaptive engine, validator, server
npm run test:e2e                                 # real-browser UI tests (needs Playwright + Chromium)
node scripts/validate.js --all --run-exercises   # validate every workspace project
```

The browser suite (`tests/e2e/`) runs Chromium against a temporary copy of the workspace. It covers every page in light and dark mode at desktop and phone sizes, the full adaptive loop, all exercise runtimes (JavaScript, TypeScript, React, HTML/CSS, Python), the AI queue and the "app changed" flow. Every check takes a screenshot (`tests/e2e/screenshots/`) and audits it for console errors, `undefined`/`null` leaking into text, horizontal overflow, overlapping or clipped graph cards, cut-off diagrams, unnamed controls, and axe-core WCAG 2.1 AA violations. Install Playwright with `npm i -D playwright && npx playwright install chromium` if you don't have it.
