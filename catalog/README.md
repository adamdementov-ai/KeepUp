# Capability catalogs

Baseline capability lists for the technologies AI coding assistants most often pick for web apps. `keepup-scan` starts from these, **keeps only what a project actually uses**, and specialises each entry with `whyItMatters` and `evidence` from the project. Catalog ids become `catalogRef` in the inventory, so different projects share a vocabulary.

| Catalog | Technology | Kind | Capabilities |
| --- | --- | --- | --- |
| `architecture` | Web app architecture | architecture | 15 |
| `auth` | Authentication & authorization | platform | 6 |
| `cloud-run` | Google Cloud Run | platform | 8 |
| `css` | CSS | language | 9 |
| `databases-sql` | SQL databases (Postgres) | platform | 9 |
| `fastapi` | FastAPI | language | 5 |
| `github-actions` | Git & GitHub Actions | platform | 4 |
| `html` | HTML | language | 6 |
| `http-apis` | HTTP & REST APIs | language | 7 |
| `javascript-typescript` | JavaScript / TypeScript | language | 12 |
| `nextjs` | Next.js | language | 10 |
| `python` | Python | language | 9 |
| `react` | React | language | 10 |
| `resend` | Resend | platform | 5 |

## Format

```json
{
  "schemaVersion": 1,
  "id": "nextjs",
  "name": "Next.js",
  "kind": "language | platform | architecture",
  "detect": { "dependencies": ["next"], "files": ["next.config.*"] },
  "capabilities": [
    {
      "id": "nextjs.rsc",
      "title": "Server vs Client Components",
      "track": "language",
      "level": "intermediate",
      "description": "...",
      "prerequisites": ["nextjs.routing", "react.state"],
      "lookFor": "optional hint for the scanner: code patterns that signal this capability matters"
    }
  ]
}
```

- `detect` is a hint for the scanner (dependency names, file globs). `"always": true` means include it for every project (architecture).
- `prerequisites` may point into other catalogs (`nextjs.rsc` → `react.state`).
- `lookFor` lists code smells or patterns worth checking. These are often where the high-risk capabilities and findings come from.

## Adding a catalog

Copy an existing file, keep ids as `<tech>.<kebab-topic>`, and keep each capability teachable in one or two lessons. Contributions are welcome for: Stripe, Supabase, Firebase, Prisma, Drizzle, Tailwind (beyond `css.utility-frameworks`), Vercel, AWS Lambda, Django, Flask, Vue, Svelte, Expo/React Native, OpenAI/Anthropic SDKs, Redis and more.
