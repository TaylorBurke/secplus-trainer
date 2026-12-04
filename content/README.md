# Content authoring guide

Everything in this folder is JSON, checked by `npm run validate:content` (it also runs in CI and before every build). The schemas live in `src/lib/content/schema.ts`; the rules below are what they enforce. Run the validator before you commit: each problem prints as `file  ID  reason`.

All content must be original, written against the public SY0-701 objectives. Never copy or paraphrase real exam or commercial practice-test questions.

## Layout

| Path | Contents |
|---|---|
| `objectives.json` | Domains, weights and objectives (one file) |
| `questions/**/*.json` | A JSON array of questions. Any file name and depth; suggested `questions/domain-<n>.json`, or `questions/domain-<n>/<objective>.json` to avoid merge conflicts when several people write for one domain |
| `cards/<deck>.json` | One deck: `{ "deck", "title", "cards": [] }`. `deck` must equal the file name |
| `pbqs/<id>.json` | One PBQ per file. The file name must equal its `id` |
| `reads/<id>.json` | One case-study read per file. The file name must equal its `id` |

Any other `.json` file is an error. Non-JSON files (like this README) are ignored.

## IDs

IDs are how progress is stored, so **never change or reuse an ID** once it is merged. Fixing a typo in a question keeps its ID; replacing a question with a different one gets a new ID. IDs must be unique across all files.

| Kind | Pattern | Example | Rule |
|---|---|---|---|
| Question | `q-<objective>-<nnn>` | `q-2.4-007` | The objective segment must equal the question's `objective` |
| Card | `c-<deck>-<nnn>` | `c-ports-012` | The deck segment must equal the deck it is in |
| PBQ | `pbq-<type>-<nnn>` | `pbq-log-analysis-003` | The type segment must equal its `type` |
| Read | `read-<nnn>` | `read-004` | Number order is the curated reading order (see Reads) |

`<nnn>` is exactly three digits, numbered from `001` within its objective, deck or type (reads have one sequence). Take the next unused number; gaps are fine. Deck names and every ID inside a PBQ payload are lowercase kebab-case (`a-z`, `0-9`, `-`), and may not be a name every JavaScript object already has, such as `constructor`.

## Objectives and topics

`objectives.json`:

```json
{
  "exam": "CompTIA Security+ SY0-701",
  "version": "<version of the official objectives document>",
  "domains": [
    {
      "id": "1",
      "title": "General Security Concepts",
      "weight": 12,
      "objectives": [{ "id": "1.1", "title": "…", "topics": ["…", "…"] }]
    }
  ]
}
```

- Domain weights must sum to 100. Objective IDs start with their domain ID (`2.4` lives in domain `2`) and are unique.
- Every objective has at least one key topic. Topics are the coverage checklist for content writers.
- Every question, card and PBQ has an `objective` that must exist here.
- Any item may have an optional `topics` array. Each entry must be one of its objective's topics, copied exactly (same case and spelling), so coverage can be counted with plain string equality. Tag the topics an item really tests; this is how topic coverage is measured.

## Questions

```json
{
  "id": "q-1.2-001",
  "objective": "1.2",
  "stem": "Which two choices apply least privilege? (Choose two.)",
  "options": ["…", "…", "…", "…"],
  "answers": [0, 2],
  "explanations": ["…", "…", "…", "…"],
  "difficulty": 2,
  "topics": ["Least privilege"]
}
```

- `options`: 2 to 6, usually 4. No two may match (case and spacing ignored).
- `answers`: zero-based indexes into `options`, unique and in range. One answer is single-select; more than one is multi-select (say "Choose two." in the stem). At least one option must be wrong.
- `explanations`: one per option, same order, saying why that option is right or wrong.
- `difficulty`: `1` recall, `2` apply, `3` analyse.

## Cards

```json
{
  "deck": "ports",
  "title": "Ports and protocols",
  "cards": [{ "id": "c-ports-001", "objective": "4.5", "front": "22", "back": "SSH" }]
}
```

## PBQs

Every PBQ has `id`, `objective`, `type`, `prompt`, `payload`, `solution`, `explanation` and optional `topics`. `payload` is what the learner sees; `solution` is the answer key. Every ID, index or value in `solution` must exist in `payload`.

### `match`: drag items into targets

```json
"payload": {
  "items": [{ "id": "lock", "label": "Door lock" }, { "id": "coffee", "label": "Coffee machine" }],
  "targets": [{ "id": "physical", "label": "Physical" }],
  "allowMultiplePerTarget": true
},
"solution": { "placements": { "lock": "physical", "coffee": null } }
```

Every item appears in `placements`; `null` marks a distractor that belongs nowhere. With `allowMultiplePerTarget: false` no two items share a target. Item and target labels are unique.

### `ordering`: put items in order

```json
"payload": { "items": [{ "id": "collect", "label": "…" }, …], "pick": 3 },
"solution": { "order": ["collect", "baseline", "alert"] }
```

Items may be listed in any order; the app shuffles them. If `order` uses only some of the items (the "pick and order the N relevant steps" variant), `pick` is required and equals `order.length`.

### `log-analysis`: read an exhibit, answer questions

```json
"payload": {
  "exhibits": [{ "id": "auth", "title": "auth.log", "lines": ["…", "…"] }],
  "questions": [
    { "id": "kind", "kind": "single", "prompt": "…", "options": ["…", "…"] },
    { "id": "who", "kind": "multi", "prompt": "…", "options": ["…", "…", "…"] },
    { "id": "src", "kind": "dropdown", "prompt": "…", "options": ["…", "…"] },
    { "id": "bad", "kind": "lines", "prompt": "Select the offending lines.", "exhibit": "auth" }
  ]
},
"solution": { "answers": { "kind": 0, "who": [0, 2], "src": 1, "bad": [2, 3] } }
```

- An exhibit is one string per line; the app numbers lines from 1. More than one exhibit shows as tabs.
- Answers by kind: `single` and `dropdown` take one option index; `multi` takes an array of option indexes (at least one option wrong); `lines` takes 1-based line numbers in its exhibit, scored on an exact match.
- Each question may have its own optional `explanation`.

### `config-fill`: fill blanks in a table from dropdowns

```json
"payload": {
  "scenario": "The web server is 10.0.0.10. Everything else is denied.",
  "columns": [
    { "id": "src", "label": "Source" },
    { "id": "port", "label": "Port", "options": ["22", "80", "443"] }
  ],
  "rows": [{ "id": "web", "cells": ["any", { "blank": "web-port" }] }]
},
"solution": { "blanks": { "web-port": ["443"] } }
```

- Each row has one cell per column. A string is a fixed cell; `{ "blank": "<id>" }` is a blank. Blank IDs are unique in the PBQ.
- A column with any blank needs `options` (its dropdown choices).
- `solution.blanks` lists the accepted values for every blank; any one of them scores. Each must be one of the column's options.
- Optional `scenario` text and `image` (`{ "src", "alt" }`) show above the table.

### Scoring

Every PBQ scores one point per unit, so partial credit is `earned / possible` whatever the type (the scorers are in `src/lib/pbq/score.ts`):

| Type | One point per | Scores when |
|---|---|---|
| `match` | item, distractors included | a real item is on its target; a distractor is left out. Placing nothing at all scores 0 |
| `ordering` | position in `solution.order` | that position holds the right item. Entries past `pick` are ignored |
| `log-analysis` | question | `single`/`dropdown`: the exact option; `multi`/`lines`: exactly the answer set, no partial credit |
| `config-fill` | blank | the chosen value is one of the accepted values |

Write the solution with this in mind: for example, a `multi` question with five right options is all or nothing, so split it if partial credit matters.

## Reads

Short case studies that make the objectives stick: a story first, the exam concepts woven in. One read per file in `reads/`.

```json
{
  "id": "read-007",
  "title": "The invoice that wasn't",
  "summary": "One or two sentences for the index and the Home card.",
  "objectives": ["2.2", "5.6"],
  "topics": ["Message-based vectors", "Phishing awareness"],
  "series": { "id": "night-shift", "title": "Night shift at Harbour Street", "part": 1 },
  "body": [
    { "type": "paragraph", "text": "Text with **bold** for key terms." },
    { "type": "heading", "text": "What went wrong" },
    { "type": "list", "items": ["…", "…"], "ordered": true },
    { "type": "callout", "label": "Exam tip", "text": "…" }
  ],
  "check": [
    { "prompt": "…", "options": ["…", "…", "…", "…"], "answer": 0, "explanation": "…" },
    { "prompt": "…", "options": ["…", "…", "…"], "answer": 2, "explanation": "…" }
  ],
  "reveal": { "kind": "fictional", "text": "Optional note shown after the check." }
}
```

- **Length**: the body (headings, paragraphs, list items, callouts) must be 500 to 1300 words; aim for 600 to 1000, which is 3 to 5 minutes. The app shows `words / 200` rounded as the "N min read". Split a longer story into a series.
- **Body**: `paragraph`, `heading`, `list` (optionally `ordered`) and `callout` (a boxed aside with a short `label` such as "Exam tip" or "Key term"). Do not start with a heading; the title sits above the body. `**bold**` is the only inline formatting, and markers must be balanced.
- **Objectives**: one or more, main one first. The main objective drives the "Practise objective" quiz link, so it should have questions. `topics` may come from any of the listed objectives.
- **Check**: 2 or 3 single-answer questions with 3 or 4 options. Keep them easy: they reward reading, they don't test. Each has one `explanation`.
- **Series**: every part has the same `series.id` and `series.title`; parts run 1 to n with no gaps, and a later part must have a higher read ID, so reading order follows the story. Today's read continues a started series before anything else.
- **Reveal**: `fictional` (optional `text`), or `real` with `incident` (name and year), `text` (what really happened) and at least one `https://` source. Tell a real incident **without naming it** in the title, summary, body or check questions; the reveal is the payoff, and a test fails if the incident's name appears early. Search never looks at the reveal.
- **Accuracy**: every fact in a real read must come from its sources (official reports, court or government records first). Don't invent dialogue or details for real people. Fictional reads use made-up organisations and people, but real controls and attacks.

## Using content in the app

```ts
import { content } from './lib/content/loader' // bundled at build time
import type { Question, Pbq } from './lib/content' // types inferred from the schemas
```

`content` has `objectives` (null until the file exists), `questions`, `decks`, `cards`, `pbqs` and `reads`, each sorted by ID.
