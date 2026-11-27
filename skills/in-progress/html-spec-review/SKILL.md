---
name: html-spec-review
description: Make a one-page curated HTML review of an OpenSpec change with the vendored answer-me-with-html CLI (`am`) — a TL;DR, open questions, a diagram of the architecture or flow, risks, assumptions, and core decisions, written as a short `am` sheet draft. The explore-sdd review step embeds it as the Overview tab of `review.html`. Use whenever the user wants to review, read, walk through, visualize, summarize, or share an OpenSpec change before applying or archiving it — "make a review doc for this change", "render this spec so I can read it", "show me this change visually" — even if they don't say "HTML" or name a specific artifact.
---

# HTML Spec Review

> **Schema gate note:** the schema gates make `review.html` with
> `openspec/schemas/explore-sdd/bin/render-review.mjs`. That page shows every
> artifact word for word. This skill does not write `review.html`. It makes a
> curated one-page summary in `review-curated.html`. The explore-sdd review step
> runs this skill first, and the renderer shows the page as the Overview tab.

Turn an OpenSpec change into one `review-curated.html` that a reviewer reads in a
few minutes. The reviewer must *judge* the change. So the page shows what needs
judgment: open questions, the architecture, risks, assumptions, and decisions.

You write only a short `am` draft. The vendored CLI does the layout, the colors,
the dark mode, and the diagram layout. **Do not write HTML, CSS, or SVG by hand.**

## Inputs

The user gives a change directory (`openspec/changes/<name>/`) or a change name.
Resolve a name against `openspec/changes/`, then against `openspec/changes/archive/`.
Read **all** of these files that exist before you write the draft. Glob
`specs/**/spec.md` for nested delta specs.

`exploration.md`, `linear_ticket.md`, `technical-design.md`, `acceptance.md`, `brainstorm.md`,
`proposal.md`, `design.md`, `specs/**/spec.md`, `tasks.md`, `plan.md`,
`dev-test.md`, `verify.md`, `retrospective.md`, `.openspec.yaml` (the schema name only).

A missing artifact is normal. Skip it, and never invent content. If the
directory has none of these files, stop and tell the user.

## Output

Write `<change-dir>/review-curated.html`. Do not write or change the gate's
`review.html`.

**One exception:** a change pinned to `adversarial-review-sdd` or
`superpowers-workspace` (see `.openspec.yaml`) uses this skill as its review
gate. For such a change, write `<change-dir>/review.html` instead.

Render the draft in one Bash call from the repo root:

````bash
AM_NO_UPDATE_CHECK=1 node .agents/skills/answer-me-with-html/scripts/am.mjs render - \
  -o openspec/changes/<name>/review-curated.html --template sheet --theme shadcn --no-open <<'AM_EOF'
---
title: <change name>
subtitle: <one line: what changes and why>
schema: <schema from .openspec.yaml>
cols: 3
lang: en
---
<TL;DR: 3 to 5 sentences. What changes, why now, and the main trade-off.>

## Open questions {span=3}
...
AM_EOF
````

Then read the CLI output:

- `✓ <path>`: success.
- `✗ L<line> [component] …` with an example: fix that line as the example
  shows, and render again.
- `STE n warnings`: rewrite those lines and render again. Stop after two
  rounds, keep the page, and tell the user.

Open the page for the user with `open <abs-path>` (macOS). Then give the
relative path on its own line, for example
`openspec/changes/<name>/review-curated.html`. Do not open the page when the
explore-sdd review step runs this skill. Then `render-review.mjs` puts the page
in the Overview tab of `review.html`. The review step publishes `review.html`
and gives its link (`openspec-workflow`, "Publish the review page").

## Panels

Write these five panels, in this order, and no other panel. Write a panel only
when the artifacts give it content. Read
`node .agents/skills/answer-me-with-html/scripts/am.mjs help <component>` when
you are not sure of a component's syntax.

1. **Open questions** `{span=3}` — one ` ```callout warn <question> ` per item,
   with who or what resolves it. If the artifacts say there are none, write
   one ` ```callout ok No open questions ` with the artifact that says so.
2. **Architecture** `{span=3}` — one ` ```flow LR ` diagram of the target
   system or the main flow. Use only components that the artifacts name.
   Keep it to 15 nodes or fewer. Add a ` ```sequence ` diagram when the change
   has a protocol, a handshake, or a pipeline.
3. **Risks** `{span=2}` — a table with the columns Risk, Severity, and
   Mitigation. Start each Severity cell with `no` (high), `warn` (medium), or
   `ok` (low), then the word, for example `warn medium`. `am` shows these
   words as badges.
4. **Assumptions** — a list of the things that the change treats as settled
   with no external check: chosen defaults, environment facts, "the user said
   X, so we do Y".
5. **Decisions** `{span=3}` — one ` ```callout info D<n> <title> ` per
   decision (exploration D-numbers first, then design-time decisions): the
   choice, the reason in one line, and the rejected alternative.

## Rules

- Take every fact from the artifacts. Do not invent components, numbers, or
  decisions.
- One panel answers one question. Put the densest panel on the widest span.
- Do not use ` ```html ` or ` ```svg ` fences: the page holds no hand-written HTML.
- Write the draft in STE English: short sentences, active voice, one word for
  one idea.

## Self-check before you finish

1. The page opens, and its panels are the five above, in that order, with no other panel.
2. Each decision of the artifacts has a callout.
3. Each diagram node comes from an artifact.
4. `review.html` of the change has the same bytes as before (`shasum -a 256`
   before and after), unless the legacy-schema exception applies.
5. The page answers four questions: what changes, what am I approving
   (decisions), what can go wrong (risks), and what is not verified
   (assumptions, open questions).
