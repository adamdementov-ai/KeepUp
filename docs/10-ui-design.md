# 10 · UI design

The wireframes live on a design canvas: dashboard, lesson player, phone dashboard, skill tree and lesson flow. This page records the decisions so the implementation can be checked against them.

## Direction: familiar

KeepUp borrows the layout conventions of coding-practice sites that developers already know. It does not copy any one site's branding.

| Convention | In KeepUp |
| --- | --- |
| Dark top bar with section tabs | Navy bar: **Dashboard · Skill tree · Learning path · Reviews**, a project switcher and the AI-mode pill |
| Light grey page, white cards, thin borders | `--bg #f3f6f9`, `--surface #fff`, `--border #dbe2ea` |
| One strong accent for primary actions | Green `#12813f` (5:1 on white). Outline-green for secondary "Start lesson" buttons. |
| Difficulty labels in colour | Foundational = green, Intermediate = amber `#a15c00`, Advanced = red `#c0322b` |
| A list of challenge rows with status on the right | Lesson rows: title, level, track, minutes, skills, then "Start lesson" or "Completed · 85%" |
| A filter rail | Right rail: *Your skills*, *Due for review*, and filters for status, level and technology |
| Split problem / editor view | Code exercises: prompt on the left, dark editor on the right, test-case tabs, **Run tests** and **Submit** bar |

Type: Inter for text, Space Grotesk for headings (system fonts as a fallback when offline).

## Visibility

- **Skill tree** (`#/p/<slug>/tree`): every capability as a card, in two lanes (Language & platforms, Architecture) and in columns by prerequisite depth, joined by prerequisite arrows. Colour shows the learner's state: **strong** (≥ 80%), **developing** (50-80%) or **review due**, **weak** (< 50%), or **not yet** (dashed). Hovering or focusing a card highlights the chain it depends on and what it unlocks. Clicking opens the capability.
- **Learning path** (`#/p/<slug>/path`): the active track's lessons on one row (the spine), with optional lessons reachable by branches in a row below. Each branch arrow is labelled with its condition ("score below 60%"). The learner's position is marked as **Up next**.

## States every screen must handle

Empty workspace · project without a course · loading · error · stale app (banner) · queued AI request · offline (CDN libraries missing: visuals fall back to text) · light and dark · phone width (navigation collapses, rails stack, wide diagrams scroll inside their box).
