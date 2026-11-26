---
name: keepup-scan
description: Scan a sibling project folder (e.g. ../my-app) and write workspace/<slug>/inventory.json - the complete list of language and architecture capabilities a developer would need to have built and maintain that app, each grounded in evidence from its files. Use when the user asks to add, scan or analyse a project for KeepUp training.
---

# keepup-scan

**Goal:** produce `workspace/<slug>/inventory.json`, an honest, complete, evidence-backed inventory of what a developer must know to have **built** this project and to **maintain** it safely. It is the foundation for everything else, so it is worth being thorough.

**Inputs:** a path to the project, usually a sibling folder such as `../my-app`. If the user did not give one, list the sibling folders (`ls ..`) and ask which project to scan.

**Outputs:** `workspace/<slug>/inventory.json`, validated with `node scripts/validate.js <slug>`.

**Spec:** `docs/02-capability-inventory.md` (read it now if you have not this session) and `schemas/inventory.schema.json`.

---

## Step 0: Ground rules (re-read every time)

- The project is **read only**. Do not install, build, run, migrate or deploy it.
- **Never copy secret values** into KeepUp files. Note variable *names* only.
- Every capability needs **evidence**: real files, real lines when you can.
- Do not stop at the obvious frameworks. The high-value capabilities in AI-written apps are usually in the seams: auth, data validation, error handling, secrets, retries, caching, deploy config, cost.

## Step 1: Identify the project

1. Resolve the path and pick a **slug**: lowercase, letters, digits and dashes, from the folder name (`../My App` → `my-app`). If `workspace/<slug>/inventory.json` already exists, **stop and run keepup-recheck instead**, unless the user asked for a fresh scan. In that case, keep the old `history`.
2. Record the git state if it is a git repository:
   - `git -C <path> rev-parse HEAD` gives `fingerprint.gitHead`
   - `git -C <path> log -1 --format=%cI` gives the commit date (context only)
   - If it is not a git repo, set `gitHead` to `null`. Staleness detection then relies on manifest hashes.
3. Compute **manifest hashes** (sha256 of the file contents) for whichever exist: `package.json`, the lockfile (`package-lock.json` / `pnpm-lock.yaml` / `yarn.lock` / `bun.lockb`), `requirements.txt`, `pyproject.toml`, `poetry.lock`, `uv.lock`, `Dockerfile`, `docker-compose.yml`, `next.config.*`, `vite.config.*`, `tsconfig.json`, `app.yaml`, `cloudbuild.yaml`, `service.yaml`, `firebase.json`, `vercel.json`, `fly.toml`, `.github/workflows/*`. On macOS use `shasum -a 256`, on Linux `sha256sum`; any equivalent is fine.

## Step 2: Survey the codebase (breadth first)

Do these in order and take notes as you go:

1. **Tree:** list the files, ignoring `node_modules`, `.git`, `.next`, `dist`, `build`, `.venv`, `__pycache__` and `coverage`. Note the top-level layout (monorepo? `apps/` and `packages/`?).
2. **Manifests:** read every manifest from Step 1. List dependencies **with versions**. Dev dependencies matter too (testing, linting, build tools).
3. **Configs:** framework config, TypeScript config, lint config, Tailwind/PostCSS config, Docker files, CI workflows, infrastructure-as-code (Terraform, Pulumi), and the `.env.example` (variable names only).
4. **Entry points:** for each runtime (web front end, API server, workers, cron jobs, scripts, CLIs), find where execution starts and how requests are routed.
5. **Data:** database schemas and migrations (SQL, Prisma, Drizzle, SQLAlchemy, Supabase), ORMs, caches, queues, object storage.
6. **External services:** every outbound call: email (Resend, SendGrid, Postmark), payments (Stripe), auth (Clerk, Auth.js, Supabase Auth, Firebase), AI APIs (Anthropic, OpenAI), analytics, storage, maps and so on. For each, note how it is called and where its key comes from.
7. **Cross-cutting concerns:** authentication and authorization, input validation, error handling and logging, rate limiting, caching, background work, retries and timeouts, file uploads, CORS, CSP, tests, accessibility, i18n.

Read real code, not just file names. For a typical app, open at least: the main layout/page, two or three representative components, every API route or server handler, the data-access layer, the auth setup, and the deploy config.

## Step 3: Map technologies to catalogs

For each technology you found, check whether `catalog/<id>.json` exists (see `catalog/README.md` for the list). Catalogs hold **baseline capabilities** with stable ids, so courses across projects share vocabulary.

- Technologies with a catalog: start from it, and **keep only the capabilities this project actually exercises**. Add `catalogRef` to each one you keep.
- Technologies without a catalog (for example Stripe, Prisma, Tailwind, Supabase, Django, Vue): create capabilities yourself, following the same style. You can suggest the developer contributes a new catalog later.
- Always include the `architecture` catalog. Every app has a request lifecycle, a secrets story and a deployment story.

Add a `technologies[]` entry for each with: `id` (catalog id if there is one, else kebab-case), `name`, `version` (from the manifest), `catalog` (or `null`), and `role` (one sentence: what it does in *this* app).

## Step 4: Write the capabilities

This is the heart of the scan. Aim for **15 to 60 capabilities**, depending on project size: roughly 2 to 6 per major technology, plus 6 to 15 architecture capabilities. More than 60 usually means you are listing trivia. Merge them.

For each capability, write (field details in `docs/02-capability-inventory.md`):

- `id`: `<technology>.<kebab-topic>`, stable and unique. For architecture use `arch.<topic>`. Reuse the catalog id when there is one.
- `title`: a short skill phrase a person could put on a CV, such as "Server vs Client Components".
- `track`: `language` or `architecture`. Use this test: if it is about the *syntax, API or idioms of one tool*, it is `language`. If it is about *how parts interact, fail, scale or stay secure*, it is `architecture`. Platform services split: "configure a Cloud Run service" is language (platform); "why the service must be stateless" is architecture.
- `technology`: the `technologies[].id` it belongs to (`architecture` for architecture capabilities).
- `level`: `foundational` (needed to read the code at all), `intermediate` (needed to change it safely), or `advanced` (needed to debug, optimise or design around it).
- `description`: 1 to 3 sentences on what the capability *is*, phrased generally.
- `whyItMatters`: 1 to 2 sentences on why it matters **in this app**, naming files and features. This is what makes KeepUp personal.
- `evidence`: one or more `{ file, lines?, note }` entries. The `file` path is relative to the project root.
- `prerequisites`: ids of capabilities that should come first. Keep the graph acyclic and sparse: only direct, meaningful prerequisites.
- `risk`: `low`, `medium` or `high`. How bad is it if the developer does not understand this? Security, data loss, money and outages are `high`.
- `riskNote` (optional): one sentence on the concrete risk you saw.
- `status`: `new` on a first scan.

**Coverage checklist.** Before moving on, confirm you have considered each of these and either have a capability for it or a reason it does not apply:

- [ ] Language fundamentals actually used (async, types, modules, error handling)
- [ ] UI framework model (components, state, effects, rendering location)
- [ ] Styling approach
- [ ] Routing and data fetching
- [ ] Server endpoints and HTTP semantics
- [ ] Input validation and trust boundaries
- [ ] Authentication and authorization
- [ ] Data model, queries, migrations and transactions
- [ ] Every external service integration
- [ ] Secrets and configuration
- [ ] Error handling, logging and observability
- [ ] Reliability: retries, timeouts, idempotency
- [ ] Caching and performance
- [ ] Build, containerisation and deployment
- [ ] Scaling model (serverless or containers, statelessness, cold starts)
- [ ] Testing (or its absence, which is a capability gap worth naming)
- [ ] Cost drivers, if they are notable (AI API calls, egress, per-request pricing)

## Step 5: Record findings worth flagging

While scanning you may notice real problems: secrets committed to git, missing auth checks, unvalidated input, a missing `await`, SQL built with string concatenation, CORS set to `*` with credentials, and so on. For each:

- Add it to `findings[]` with `severity` (`info` / `warning` / `critical`), `title`, `detail`, `evidence`, and `capabilities` (related capability ids).
- **Tell the developer directly** in your final message, critical ones first. KeepUp is a training tool, but you should not sit on a real vulnerability.
- Set `risk: "high"` on the related capabilities so the course prioritises them.

## Step 6: Write inventory.json

Create `workspace/<slug>/inventory.json`:

```json
{
  "schemaVersion": 1,
  "project": { "name": "...", "slug": "...", "path": "../my-app", "summary": "2-3 sentences: what the app does and how it is built." },
  "fingerprint": { "gitHead": "...", "scannedAt": "<ISO timestamp now>", "scannedBy": "<your tool and model, e.g. claude-code>", "manifests": { "package.json": "<sha256>" } },
  "technologies": [ ... ],
  "capabilities": [ ... ],
  "findings": [ ... ],
  "history": [
    { "id": "scan-<YYYY-MM-DD>-<short sha or random>", "scannedAt": "...", "gitHead": "...", "kind": "initial",
      "summary": "Initial scan: N technologies, M capabilities.", "added": [], "changed": [], "removed": [] }
  ]
}
```

`project.path` must be **relative to the KeepUp folder** (for example `../my-app`) so the server can find the repo and detect new commits.

## Step 7: Validate and report

1. Run `node scripts/validate.js <slug>`. Fix every error and re-run until it is clean.
2. Tell the developer:
   - the stack summary (one line)
   - counts: technologies, capabilities by track and level, and how many are high-risk
   - the top 5 capabilities to learn first (high risk plus foundational), with one-line reasons
   - any findings, critical first
   - the next step: "Run **keepup-build-course** to turn this into lessons" (Claude Code: `/keepup-build-course <slug>`)

If the user asked for the full setup, continue straight into `keepup-build-course`.
