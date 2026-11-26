# 02 · The capability inventory (`inventory.json`)

The inventory answers one question: **what must a developer know to have built this app, and to keep it working?** It is written by `keepup-scan`, kept current by `keepup-recheck`, and read by the course builder, the server and the browser. Schema: `schemas/inventory.schema.json`.

## Top level

| Field | Type | Notes |
| --- | --- | --- |
| `schemaVersion` | `1` | |
| `project` | object | `name`, `slug`, `path` (relative to the KeepUp folder, e.g. `../my-app`), `summary` (2-3 sentences), `isExample?` |
| `fingerprint` | object | `gitHead` (string or null), `scannedAt` (ISO), `scannedBy` (tool/model), `manifests` (`{ path: sha256 }`) |
| `technologies[]` | array | what the app is built with |
| `capabilities[]` | array | the skills, see below |
| `findings[]` | array, optional | real problems noticed while scanning |
| `history[]` | array | one entry per scan or recheck, append-only |

## technologies[]

```json
{ "id": "nextjs", "name": "Next.js", "version": "15.1 (App Router)", "catalog": "nextjs", "role": "Framework: routing, server components, route handlers." }
```

`id` is the catalog id when a catalog exists (`catalog/<id>.json`), otherwise kebab-case. Always include `{ "id": "architecture", "name": "Web app architecture", "catalog": "architecture" }`.

## capabilities[]

```json
{
  "id": "nextjs.server-vs-client",
  "title": "Server Components vs Client Components",
  "track": "language",
  "technology": "nextjs",
  "level": "intermediate",
  "description": "In the App Router, components run on the server by default. 'use client' opts a component and its imports into the browser bundle.",
  "whyItMatters": "SignupForm is a Client Component because it uses state; the page around it is a Server Component that can read secrets safely.",
  "evidence": [
    { "file": "app/page.tsx", "note": "Server Component, no 'use client'" },
    { "file": "app/components/SignupForm.tsx", "lines": "1", "note": "'use client'" }
  ],
  "prerequisites": ["react.state-and-forms"],
  "catalogRef": "nextjs.rsc",
  "risk": "high",
  "riskNote": "Importing lib/db into a client component would fail the build or leak server code.",
  "status": "stable"
}
```

| Field | Required | Rules |
| --- | --- | --- |
| `id` | yes | `<technology>.<kebab-topic>`. Architecture: `arch.<topic>`. Unique and **stable forever**: progress is keyed by it. |
| `title` | yes | A skill phrase, at most 70 characters. |
| `track` | yes | `language` or `architecture` (see below). |
| `technology` | yes | A `technologies[].id`. |
| `level` | yes | `foundational` · `intermediate` · `advanced` |
| `description` | yes | General definition, 1-3 sentences, Markdown allowed. |
| `whyItMatters` | yes | Specific to this app: name the files and features. |
| `evidence[]` | yes, at least 1 | `{ file, lines?, note? }`. Paths are relative to the project root. |
| `prerequisites[]` | yes (may be empty) | Capability ids. Must form a DAG. |
| `catalogRef` | no | The catalog capability id this derives from. |
| `risk` | yes | `low` · `medium` · `high`: the cost of not understanding it. |
| `riskNote` | no | The concrete risk observed. |
| `status` | no | `new` · `changed` · `stable` · `removed` (set by recheck). |

### Choosing the track

- **language**: knowledge of a specific language, framework, library, platform or service: its syntax, APIs, idioms, configuration and tooling. *"How do I do X with tool Y?"*
- **architecture**: knowledge about how parts of the system relate, and the properties that emerge: request and data flow, trust boundaries, authN/authZ design, secrets, consistency and transactions, reliability (timeouts, retries, idempotency), performance and caching, deployment, scaling, observability and cost. *"Why is it shaped like this, and what happens when part of it fails?"*

When a topic has both sides, split it. "Configuring Cloud Run env vars and secrets" is language (platform). "Keeping secrets out of client bundles and git" is architecture.

### Choosing the level

- **foundational**: without it, the developer cannot read this part of the code at all.
- **intermediate**: needed to *change* it without breaking things.
- **advanced**: needed to debug production issues, optimise, or redesign.

### Granularity

One capability should be teachable in one or two lessons and assessable with a few activities. "React" is too big. "The `key` prop on `<li>` in `SignupList`" is too small (it belongs inside "Rendering lists"). Typical sizes: 15-60 capabilities per project.

## findings[] (optional)

```json
{ "id": "f-secret-in-git", "severity": "critical", "title": "Resend key committed in .env", "detail": "The key was committed in a1b2c3d and is still in history.", "evidence": [{ "file": ".env" }], "capabilities": ["arch.secrets-and-config"], "resolved": false }
```

Never include the secret's value.

## history[]

```json
{ "id": "recheck-2026-12-02-9f8e7d6", "scannedAt": "...", "gitHead": "9f8e7d6...", "previousGitHead": "a1b2c3...", "kind": "initial" | "recheck" | "rescan",
  "summary": "Added Stripe checkout; sign-up moved to a server action.", "commits": 14,
  "added": ["..."], "changed": ["..."], "removed": ["..."] }
```

Append-only. The browser applies each `id` exactly once: mastery on `changed` capabilities is multiplied by 0.7 and they become due for review immediately ([06](06-adaptive-engine.md)).

## Catalogs

`catalog/<technology>.json` files list baseline capabilities with stable ids (`catalogRef`). They give different projects a shared vocabulary and remind the scanner what to look for. A scan **selects and specialises** catalog entries (adding `whyItMatters` and `evidence`). It does not copy them wholesale. See `catalog/README.md`.
