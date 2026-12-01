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
- `functions/api/sync.ts` exposes `GET`/`PUT` for one JSON blob in KV, authorised by a passphrase checked against a hashed secret in a Pages environment variable. See [Sync API](#sync-api).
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
- **Functions precedence**: Pages Functions (`functions/`) run before `_redirects` rules are applied. `functions/api/[[path]].ts` answers every unknown `/api/*` path with a JSON 404, so API calls never get the HTML fallback.
- **Config**: `wrangler.toml` holds the project name, output dir, compatibility date and the `SYNC_KV` bindings. It deliberately has no account ID (public repo). Deploys happen through the integration, not `wrangler pages deploy`.
- **Local Functions work**: `npm run pages:dev` builds, then serves `dist/` plus `functions/` with `wrangler pages dev` at http://localhost:8788.

## Sync API

One Pages Function (`functions/api/sync.ts`, logic in `functions/_lib/`) stores one JSON object in KV under a single key.

### Contract

| Request | Result |
|---|---|
| `GET /api/sync` | `200 {"version", "updatedAt", "data"}` with `ETag: "<version>"`. An empty store returns all three as `null` and no `ETag`. |
| `PUT /api/sync` with `If-None-Match: *` | First upload. `412` if something is already stored. |
| `PUT /api/sync` with `If-Match: "<version>"` | Replace the blob only if it is still at that version (weak `W/"..."` tags are accepted). `412 {"error", "version"}` with the current `ETag` otherwise, so the client can GET, merge and retry. `If-Match: *` overwrites whatever is there. |
| `PUT` success | `200 {"version", "updatedAt"}` with the new `ETag`. |

Every request needs `Authorization: Bearer <passphrase>`. Other responses, all JSON with `Cache-Control: no-store`:

- `401` missing or wrong passphrase, sent after a fixed 1 second delay.
- `403` cross-origin request: an `Origin` that is not the deployment's own origin, or `Sec-Fetch-Site` other than `same-origin`/`none`. No CORS headers are ever sent.
- `405` any method other than GET and PUT.
- `413` body over 2 MiB. `415` `Content-Type` not `application/json`. `400` body not a JSON object. `428` PUT without `If-Match` or `If-None-Match`.
- `503` `SYNC_SECRET_HASH` or the `SYNC_KV` binding is missing or malformed. The function fails closed.

KV has no compare-and-set, so the version check is best-effort: two PUTs landing at the same instant could both pass. KV reads can also lag a write made from another region by up to about a minute. Both are fine for one person syncing a few devices.

### Passphrase and `SYNC_SECRET_HASH`

`SYNC_SECRET_HASH` is `<salt>:<hash>` in lowercase hex: a 16-byte random salt, then SHA-256 of the salt bytes followed by the UTF-8 passphrase. The function hashes the presented passphrase the same way and compares in constant time.

The hash is only salted SHA-256, so the passphrase itself must be strong: **long and random**, for example 24+ characters from a password manager. It travels in an HTTP header, so use printable ASCII with no leading or trailing spaces.

1. Generate the value. The script prompts twice with echo off and reads only stdin, never arguments, so the passphrase stays out of shell history:

   ```sh
   npm run -s hash-passphrase
   ```

   It prints one line, `<salt>:<hash>`. Piping from a password manager CLI also works (one trailing newline is dropped). Do not `echo` the passphrase into it.

2. Store it as a **secret** (not a plain variable) for production and for preview:
   - Production: `npx wrangler pages secret put SYNC_SECRET_HASH --project-name secplus-trainer`, and paste the value at the prompt.
   - Preview: the same command with `--env preview` added (or the dashboard: Workers & Pages, `secplus-trainer`, Settings, Variables and Secrets, Preview, type Secret).
   - Redeploy (push a commit or retry the deployment) so the new secret is picked up.

To change the passphrase, run the script again and replace the secret. Never commit the value: `.dev.vars` is gitignored for local use only.

### KV namespaces

Already created and bound in `wrangler.toml` as `SYNC_KV`: `secplus-trainer-sync` for production (top level) and `secplus-trainer-sync-preview` for previews (`[env.preview]`). To recreate them in another account:

```sh
npx wrangler kv namespace create secplus-trainer-sync
npx wrangler kv namespace create secplus-trainer-sync-preview
```

and put the printed IDs in `wrangler.toml`. Namespace IDs are not secrets. Because `wrangler.toml` is the source of truth, bindings are edited there, not in the dashboard.

### Local development

1. Make a throwaway passphrase and hash, and put the hash in `.dev.vars` (gitignored):

   ```sh
   echo "SYNC_SECRET_HASH=$(npm run -s hash-passphrase)" > .dev.vars
   ```

2. `npm run pages:dev`, then try it (KV is simulated locally in `.wrangler/`):

   ```sh
   curl -i http://localhost:8788/api/sync -H "Authorization: Bearer $PASS"
   curl -i -X PUT http://localhost:8788/api/sync -H "Authorization: Bearer $PASS" \
     -H 'Content-Type: application/json' -H 'If-None-Match: *' --data '{"hello":"world"}'
   ```

   where `PASS` holds the throwaway passphrase (`read -rs PASS`).

Tests (`functions/_lib/sync.test.ts`, `scripts/hash-passphrase.test.ts`) use an in-memory KV and a hash generated inside the test. `tsconfig.functions.json` type-checks `functions/` against `@cloudflare/workers-types`, separate from the app's DOM types; `npm run typecheck` covers it.
