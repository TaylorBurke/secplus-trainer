# secplus-trainer

A single-purpose study app for the CompTIA Security+ (SY0-701) exam: practice quizzes, spaced-repetition cards, and performance-based question (PBQ) exercises, with progress that syncs between phone and desk.

> Status: design complete, build tracked in [issues](../../issues) and [milestones](../../milestones). No app code yet.

All study content in this repo is original and written against the public SY0-701 exam objectives. It contains no real exam questions.

## Features

- **Quizzes**: single- and multi-select questions filtered by domain, objective, weak areas, or unseen. Every option has an explanation.
- **Cards**: FSRS-scheduled flashcards for acronyms, ports and protocols, and terms.
- **PBQs**: four interactive exercise types: match / drag-drop, ordering, log and output analysis, config fill-in.
- **Readiness**: per-objective mastery rolled up per domain and weighted by exam percentage. An estimate, not a predicted score. The formula and its tunable constants are in [docs/readiness.md](docs/readiness.md).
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
| Offline | PWA (vite-plugin-pwa / Workbox): app shell and bundled content precached, `/api/*` never cached, "Update available" prompt before reload |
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
- Sync merges per item. Card state and settings use last write wins. Question and PBQ attempt histories and daily activity take the union of both sides, so studying on two devices between syncs loses nothing.
- `functions/api/sync.ts` exposes `GET`/`PUT` for one JSON blob in KV, authorised by a passphrase checked against a hashed secret in a Pages environment variable. See [Sync API](#sync-api).
- Sync runs on app open, after each session, on reconnect or tab focus, and on demand. The app works fully offline. See [Client sync](#client-sync).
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

**The version check is best-effort, not a lock.** KV has no compare-and-set, and it is eventually consistent: a write can take about 60 seconds to reach other Cloudflare locations. A PUT can therefore pass `If-Match` against a stale read and overwrite newer data that another device wrote. The client (#24) must handle this:

- keep its own per-item records locally (never treat the server copy as the only copy), and
- re-merge after every pull, then push the merged result.

A write lost this way then self-heals: the device that made it still has its records, and they go back up on its next sync.

### Client sync

The client lives in `src/lib/sync/` (pure logic with an injectable `fetch`) and `src/sync/` (browser triggers and React hooks).

One sync round runs these steps:

1. `GET`, then merge the remote blob into the local store per item:
   - `cardProgress` and `settings`: the newer `updatedAt` wins.
   - `questionProgress` and `pbqProgress`: the union of attempts, de-duplicated by `at`, keeping the newest 20.
   - `activity`: the per-device union.
2. Export the local store. If it already matches the remote copy, stop: nothing is uploaded.
3. Otherwise `PUT` the whole local export with `If-Match: "<version>"`, or `If-None-Match: *` when the server is empty.
4. On `412`, wait briefly and start again from the `GET`. It gives up after 4 rounds.

Every pull is merged, and the push always sends everything this device has. So a write the server lost to a stale KV read comes back on the next sync of the device that made it. The client never uploads over a remote copy it cannot read, such as one from a newer app version.

When sync runs:

- On app open, after a quiz or card session or a saved PBQ result (`requestSync()` from `src/sync`), when the tab regains focus, when the device comes back online, and on demand ("Sync now").
- Automatic triggers are debounced (2 seconds), and two syncs never run at once. A request made during a sync queues one more round.
- Without a passphrase, sync makes no network requests at all.
- When offline, it reports `offline` without a request. After a `401` it stops retrying automatically until the passphrase changes or the user presses "Sync now". The rejection is remembered in IndexedDB meta (as a hash of the passphrase), so other tabs and reloads, including the app-open sync, don't retry it either. Without Web Crypto (an insecure context) this marker is simply off. Changing or removing the passphrase cancels a sync in progress.

The status (`useSyncStatus()`) is one of:

- `not-configured`
- `idle`
- `syncing`
- `ok`, with the time
- `error`, with a reason: `offline`, `network`, `auth`, `invalid-passphrase`, `too-large`, `conflict`, `unavailable`, `remote-invalid`, `store` or `server`.

The shell shows it as a small indicator.

**The passphrase is stored unencrypted on the device.** It is kept in the IndexedDB `meta` record, which is device-local. It is never exported, imported, merged or synced. Anyone with access to this browser profile can read it, so remove it (Settings) on a shared computer. Use `useSyncEngine().checkPassphrase()` to test a passphrase without saving it, and `setPassphrase()` to save it (it syncs at once) or to remove it with `null`.

### Passphrase and `SYNC_SECRET_HASH`

`SYNC_SECRET_HASH` is `<salt>:<hash>` in hex: a 16-byte random salt, then SHA-256 of the salt bytes followed by the UTF-8 passphrase. Uppercase hex is accepted too. The function hashes the presented passphrase the same way and compares in constant time.

**Why a generated passphrase.** The server-side defences are light:

- The 1 second delay on a failed attempt slows sequential guessing but not parallel requests.
- The stored hash is a single fast SHA-256, not a slow KDF.

What makes guessing infeasible is the secret itself. The script generates 24 random bytes (192 bits, 32 base64url characters). At even a billion guesses per second, offline against a leaked hash or online against the API, that is far beyond reach. A human-chosen passphrase is not, so `--custom` exists but refuses anything under 20 characters, with fewer than 10 distinct characters, or made of a short repeated pattern. Use it only for something equally random, such as a password manager's generator.

1. Generate the passphrase and hash:

   ```sh
   npm run -s hash-passphrase
   ```

   The passphrase is printed once, to stderr, with "store this in your password manager". Save it; it is not shown again. The `<salt>:<hash>` line goes to stdout.

   To bring your own passphrase instead, run `npm run -s hash-passphrase -- --custom`. It prompts twice with echo off, or reads piped stdin (one trailing newline is dropped). The script never accepts a passphrase as an argument, so it stays out of shell history. Do not `echo` it into the script.

2. **Use a different passphrase for production and for preview.** Run the script once for each environment. Preview deployments run whatever code is on a branch, so a preview secret must not unlock production data.

3. Store each value as a **secret** (not a plain variable):
   - Production: `npx wrangler pages secret put SYNC_SECRET_HASH --project-name secplus-trainer`, and paste the value at the prompt.
   - Preview: the same command with `--env preview` added. Or use the dashboard: Workers & Pages, `secplus-trainer`, Settings, Variables and Secrets, Preview, type Secret.
   - Redeploy (push a commit or retry the deployment) so the new secret is picked up.

4. Optional, recommended: a Cloudflare **WAF rate-limiting rule** on `/api/sync`:
   - Example rule: URI path equals `/api/sync`, counted per IP, block for a while after about 10 requests in 10 seconds.
   - This needs the site on a custom domain in your Cloudflare zone, because zone WAF rules do not apply to `*.pages.dev` hostnames.
   - It caps parallel guessing, which the per-request delay does not.

To change the passphrase, run the script again and replace the secret. Never commit the value: `.dev.vars` is gitignored and for local use only.

### KV namespaces

Already created and bound in `wrangler.toml` as `SYNC_KV`: `secplus-trainer-sync` for production (top level) and `secplus-trainer-sync-preview` for previews (`[env.preview]`). To recreate them in another account:

```sh
npx wrangler kv namespace create secplus-trainer-sync
npx wrangler kv namespace create secplus-trainer-sync-preview
```

and put the printed IDs in `wrangler.toml`. Namespace IDs are not secrets. Because `wrangler.toml` is the source of truth, bindings are edited there, not in the dashboard.

### Local development

1. Make a throwaway passphrase and write its hash to `.dev.vars` (gitignored). The script writes it through a private temp file and a rename, keeps any other lines (and their line endings), and only then prints the passphrase to stderr. If the write fails it exits 1 and shows no passphrase.

   ```sh
   npm run -s hash-passphrase -- --dev-vars
   ```

2. `npm run pages:dev`, then try it (KV is simulated locally in `.wrangler/`):

   ```sh
   curl -i http://localhost:8788/api/sync -H "Authorization: Bearer $PASS"
   curl -i -X PUT http://localhost:8788/api/sync -H "Authorization: Bearer $PASS" \
     -H 'Content-Type: application/json' -H 'If-None-Match: *' --data '{"hello":"world"}'
   ```

   where `PASS` holds the throwaway passphrase (`read -rs PASS`).

Tests (`functions/_lib/sync.test.ts`, `scripts/hash-passphrase.test.ts`) use an in-memory KV and a hash generated inside the test. `tsconfig.functions.json` type-checks `functions/` against `@cloudflare/workers-types`, separate from the app's DOM types; `npm run typecheck` covers it.
