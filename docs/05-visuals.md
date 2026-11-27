# 05 · Visuals

Visuals are what turn KeepUp from a quiz into a **teacher**. Use them whenever the concept has *structure* (parts and connections), *order* (who calls whom, when), *layers* or *numbers*. They appear as lesson sections (`{ "type": "visual", "visual": { … } }`) and in AI explanations (`"visual": { … }` in the explain result).

All visuals accept `title`, `caption` (Markdown) and `height` (px, optional).

| kind | Renderer | Best for |
| --- | --- | --- |
| `flow` | built-in layered layout | request paths, data flow, pipelines, the system map |
| `concept-map` | AntV G6, radial/force layout | how ideas relate (no strict direction) |
| `sequence` | built-in SVG | call order between actors, retries, auth handshakes |
| `layers` | built-in HTML | tiers, what's inside a container, the client/server split |
| `comparison` | built-in table | trade-offs, "X vs Y", where config can live |
| `chart` | AntV G2 v5 | numbers: latency, cost, scaling, bundle size |
| `svg` | sanitised inline SVG | anything else (use sparingly) |

Built-in renderers (`flow`, `sequence`, `layers`, `comparison`, `svg`) work offline and follow the light/dark theme. `concept-map` (G6) and `chart` (G2) load from a CDN and fall back to a text listing if it is unreachable.

## flow

```json
{ "kind": "flow", "title": "Your system", "direction": "LR",
  "nodes": [
    { "id": "browser", "label": "Browser (SignupForm)", "group": "client" },
    { "id": "next", "label": "Next.js server (route.ts)", "group": "server" },
    { "id": "pg", "label": "Postgres", "group": "data" }
  ],
  "edges": [
    { "source": "browser", "target": "next", "label": "POST /api/signup" },
    { "source": "next", "target": "pg", "label": "INSERT" }
  ],
  "caption": "Every arrow is a network call that can fail." }
```

- `direction`: `LR` (default), `RL`, `TB` or `BT`. Use `LR` for request paths and `TB` for hierarchies or pipelines.
- `group` sets the colour. Use a consistent vocabulary within a course: `client`, `server`, `data`, `external`, `platform`, `instance`.
- Keep to 3-12 nodes. Labels should name **the learner's real files and services**.
- Cards are laid out in columns by dependency order, so keep the graph mostly acyclic; a back edge is drawn as a loop under the cards. Wide diagrams scroll sideways.
- Edge labels sit on the arrow and are cut off past about 18 characters: keep them short (`POST /api/signup`, `INSERT`).

## concept-map

Same fields as `flow`, plus `layout` (`radial` default, or `d3-force`, `circular`, `concentric`) and `directed` (show arrows). Node labels sit below circles.

## sequence

```json
{ "kind": "sequence", "title": "A lost response, retried safely",
  "actors": ["Route handler", "Resend"],
  "steps": [
    { "from": "Route handler", "to": "Resend", "label": "send (key=signup-42)" },
    { "from": "Resend", "to": "Route handler", "label": "timeout", "reply": true },
    { "from": "Route handler", "to": "Route handler", "label": "wait, retry" }
  ] }
```

`reply: true` draws a dashed return arrow. `from === to` draws a self-call. Steps are numbered automatically. Use 2-5 actors and up to about 12 steps.

## layers

```json
{ "kind": "layers", "title": "Inside the container",
  "layers": [
    { "title": "Your code", "items": [".next/standalone", "public/"], "highlight": true, "note": "optional sub-line" },
    { "title": "Runtime", "items": ["Node.js 22"] }
  ] }
```

Top to bottom. `highlight` draws attention to one layer.

## comparison

```json
{ "kind": "comparison", "title": "Where configuration can live",
  "rowHeader": "Option",
  "columns": ["Visible to browsers?", "Committed to git?", "Good for"],
  "rows": [ { "label": "`NEXT_PUBLIC_*`", "values": ["**Yes**", "No", "Public values only"] } ] }
```

Cells accept Markdown.

## chart (AntV G2 v5)

`spec` is passed straight to `chart.options(spec)` ([G2 docs](https://g2.antv.antgroup.com/en/manual/core/api)). Theme (light or dark) and sizing are handled for you.

```json
{ "kind": "chart", "title": "p95 latency by region", "height": 260,
  "spec": {
    "type": "interval",
    "data": [ { "region": "us-central1", "ms": 120 }, { "region": "europe-west1", "ms": 210 } ],
    "encode": { "x": "region", "y": "ms", "color": "region" },
    "axis": { "y": { "title": "ms" } }
  },
  "caption": "Illustrative numbers." }
```

Common marks: `interval` (bars), `line`, `point`, `area`, `cell` (heatmap). For several marks use `"type": "view"` with `children`. **Label made-up numbers as illustrative** in the caption. Never present invented data as the learner's real metrics.

## svg

```json
{ "kind": "svg", "svg": "<svg viewBox='0 0 200 80'>…</svg>" }
```

Sanitised with DOMPurify's SVG profile (scripts and event handlers are removed). Use `currentColor`, or no fills, so it works in dark mode.

## Choosing a visual

- **"What talks to what?"**: `flow`
- **"In what order?"**: `sequence`
- **"What sits on top of what?"**: `layers`
- **"Which should I use?"**: `comparison`
- **"How much / how fast?"**: `chart`
- **"How do these ideas connect?"**: `concept-map`

One visual per idea. Put it right after the paragraph that introduces the idea, and refer to it in the next activity ("Using the diagram, …").
