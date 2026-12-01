# secplus-trainer

A single-purpose study app for the CompTIA Security+ (SY0-701) exam: practice quizzes, spaced-repetition cards, and performance-based question (PBQ) exercises, with progress that syncs between phone and desk.

> Status: design complete, build tracked in [issues](../../issues) and [milestones](../../milestones). No app code yet.

All study content in this repo is original and written against the public SY0-701 exam objectives. It contains no real exam questions.

## Features

- **Quizzes**: single- and multi-select questions filtered by domain, objective, weak areas, or unseen. Every option has an explanation.
- **Cards**: FSRS-scheduled flashcards for acronyms, ports and protocols, and terms.
- **PBQs**: four interactive exercise types: match / drag-drop, ordering, log and output analysis, config fill-in.
- **Readiness**: per-objective mastery rolled up per domain and weighted by exam percentage. An estimate, not a predicted score.
- **Objectives tracker**: coverage and accuracy for all 28 objectives across the 5 domains.
- **Sync**: local-first; progress merges between devices through one small serverless function.

Phone use centres on cards and quick quizzes. PBQs are built for a desk.

## Stack

| Part | Choice |
|---|---|
| Frontend | React, Vite, TypeScript, Tailwind |
| Drag and drop | dnd-kit |
| Scheduling | ts-fsrs |
| Local storage | IndexedDB (idb) |
| Offline | PWA with service worker |
| Hosting | Cloudflare Pages |
| Sync | One Pages Function + KV, passphrase auth |

## Content model

Content lives in `content/` as JSON and is validated at build time (Zod schemas, `npm run validate:content`). The full rules and ID conventions are in [content/README.md](content/README.md).

| File | Shape |
|---|---|
| `objectives.json` | 5 domains with exam weights (12/22/18/28/20%) and 28 objectives (1.1 to 5.6) |
| `questions/**/*.json` | arrays of `{id, objective, stem, options[], answers[], explanations[], difficulty, topics?}` |
| `cards/<deck>.json` | `{deck, title, cards[]}`, each card `{id, objective, front, back, topics?}` |
| `pbqs/<id>.json` | `{id, objective, type, prompt, payload, solution, explanation, topics?}`, `type` one of `match`, `ordering`, `log-analysis`, `config-fill` |

IDs are stable so progress survives content edits.

Volume target: about 500 questions (split by domain weight), about 350 cards, about 20 PBQs.

## Progress and sync

- Progress is stored locally as per-item records, each with `updatedAt`: question attempt history, card scheduler state, PBQ results, settings.
- Sync merges per item, last write wins, so studying on two devices the same day loses nothing.
- `functions/api/sync.ts` exposes `GET`/`PUT` for one JSON blob in KV, authorised by a passphrase checked against a hashed secret in a Pages environment variable.
- Sync runs on app open, after each session, and on demand. The app works fully offline.
- JSON export/import is available as a backup independent of sync.

## Milestones

1. **Foundation**: scaffold, app shell, content schemas, objectives data, local store, deploy
2. **Quizzes**: engine, UI, attempt stats, seed questions
3. **Cards**: FSRS scheduler, review UI, seed decks
4. **PBQs**: framework, four renderers, seed PBQs
5. **Progress, readiness, sync**: readiness model, dashboard, objectives page, sync, settings
6. **Full content**: question bank per domain, card decks, PBQ set, review pass
7. **Polish**: PWA, phone pass, keyboard shortcuts, docs

## Deploy

Hosting is Cloudflare Pages (project `secplus-trainer`) connected to this repo through Cloudflare's GitHub integration. Cloudflare builds with `npm run build` (Node from `.node-version`) and serves `dist/`.

- **Production**: every push to `main` deploys to https://secplus-trainer.pages.dev.
- **Previews**: every PR branch gets its own preview deployment, and the Cloudflare bot posts the URL on the PR.
- **SPA fallback**: `public/_redirects` contains `/* /index.html 200`, so deep links such as `/cards` serve the app shell and React Router takes over. Vite copies `public/` into `dist/`.
- **Functions precedence**: Pages Functions (`functions/`, e.g. the future `/api/sync`) run before `_redirects` rules are applied, so `/api/*` routes are handled by Functions and never swallowed by the fallback.
- **Config**: `wrangler.toml` holds the project name, output dir and compatibility date. It deliberately has no account ID (public repo). Deploys happen through the integration, not `wrangler pages deploy`.
- **Local Functions work**: `npm run pages:dev` builds, then serves `dist/` plus `functions/` with `wrangler pages dev` at http://localhost:8788.
