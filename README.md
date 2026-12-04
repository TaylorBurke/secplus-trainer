# secplus-trainer

A single-purpose study app for the CompTIA Security+ (SY0-701) exam: practice quizzes, spaced-repetition cards, performance-based question (PBQ) exercises and short case-study reads, with progress that syncs between phone and desk. It is local-first and installable as an offline PWA.

Live: https://secplus-trainer.pages.dev

All study content in this repo is original and written against the public SY0-701 exam objectives. It contains no real exam questions. This project is not affiliated with or endorsed by CompTIA.

## What it does

- **Quizzes** (`/quiz`): single- and multi-select questions. Pick Mixed, By domain, By objective, Weak areas or Unseen. Every option has an explanation, shown after you answer.
- **Cards** (`/cards`): flashcards for acronyms, ports and protocols, and terms, scheduled with FSRS (ts-fsrs). Grade Again, Hard, Good or Easy; the last grade can be undone.
- **PBQs** (`/pbq`): four interactive exercise types: `match` (drag items into targets), `ordering`, `log-analysis` (read an exhibit, answer questions) and `config-fill`. Match and ordering also work with the keyboard.
- **Reads** (`/reads`): short case studies (3 to 5 minutes) that tell a security story and teach the objectives behind it. Longer stories are split into parts that follow each other. Each read ends with two easy check questions, then reveals whether the story was fictional or a real incident (with sources), and links to a quiz on its main objective. Home shows **Today's read**: the next part of a series you have started, otherwise the next unread read, and it stays put for the rest of the day once you finish one. The index has search (titles, topics, objective IDs and text, never the reveal) and All, Unread and Favourites filters. Finished reads and favourites sync like other progress.
- **Readiness**: per-objective mastery rolled up per domain and weighted by exam percentage. It is an estimate of how well you know the material, not a predicted exam score. It is shown on Home and on the Objectives page. Formula and tunable constants: [docs/readiness.md](docs/readiness.md).
- **Home** (`/`): the readiness estimate with its confidence band (low, medium or high confidence), per-domain bars, cards due today, the weakest objectives with quiz and card links, today's progress against daily goals (questions, cards, PBQs), the study streak and a countdown to your exam date when one is set.
- **Objectives page** (`/objectives`): coverage, accuracy and readiness for all 28 objectives across the 5 domains, sortable (exam order, weakest, coverage) and filterable (all, unseen, below 60%), with per-objective actions.
- **Settings** (`/settings`): daily study targets, optional exam date, sync passphrase, JSON backup export and import, and a reset of local progress.
- **Sync**: progress merges between devices through one small serverless function. See [Sync API](#sync-api) and [Sync setup](#sync-setup).
- **Offline PWA**: the app shell and bundled content are precached, so it works fully offline. `/api/*` is never cached. When a new version is ready an "Update available" prompt appears before reload.
- **Keyboard shortcuts**: press `?` anywhere for the overlay listing every shortcut that applies on the current screen. `g` then `h`, `q`, `c`, `p`, `r`, `o` or `s` jumps to Home, Quiz, Cards, PBQs, Reads, Objectives or Settings. In a quiz, `1` to `6` or `A` to `F` select options and `Enter` submits or advances. In cards, `Space` shows the answer, `1` to `4` grades and `U` undoes.

URL prefill: `/quiz?mode=weak|objective|domain|all|unseen&objective=<id>&domain=<id>&n=10|25|50&start=1` opens the quiz setup pre-filled, and with `start=1` begins the session straight away. `objective` or `domain` supplies the ID that mode needs, and `?objective=2.4` alone means objective mode. An unknown or unquizzable objective or domain is ignored. `/cards?objective=2.4` opens Cards filtered to that objective.

Phone use centres on cards and quick quizzes. PBQs are built for a desk.

Bundled content: 500 questions, 9 card decks (about 600 cards), 21 PBQs and 6 reads. Run `npm run content:report` for current counts and gaps.

## Local development

Requires Node 22 (`.node-version`).

```sh
npm ci
npm run dev
```

| Script | What it does |
|---|---|
| `npm run dev` | Start the Vite dev server |
| `npm run build` | `validate:content`, then `tsc -b`, `vite build`, then `check:sw`. Output in `dist/` |
| `npm run preview` | Serve the built `dist/` with Vite |
| `npm run lint` | ESLint and a Prettier check |
| `npm run typecheck` | `tsc -b` (app, node scripts and `functions/`) |
| `npm test` | Vitest, one run |
| `npm run validate:content` | Validate everything under `content/` against the Zod schemas |
| `npm run content:report` | Content coverage and quality report (see [Content](#content)) |
| `npm run check:sw` | Check the built `dist/sw.js`: `/api` stays network-only and out of the navigation fallback, and no precached file is over the size limit. Runs at the end of `build` |
| `npm run pages:dev` | Build, then serve `dist/` plus `functions/` with `wrangler pages dev` at http://localhost:8788 |
| `npm run -s hash-passphrase` | Generate a sync passphrase and its `SYNC_SECRET_HASH` value (see [Sync setup](#sync-setup)) |

CI runs `lint`, `validate:content`, `typecheck`, `test` and `build` on every PR.

## Stack

| Part | Choice |
|---|---|
| Frontend | React, Vite, TypeScript, Tailwind |
| Drag and drop | dnd-kit |
| Scheduling | ts-fsrs |
| Local storage | IndexedDB (idb) |
| Offline | PWA (vite-plugin-pwa / Workbox) |
| Hosting | Cloudflare Pages |
| Sync | One Pages Function + KV, passphrase auth |

## Architecture

| Path | Role |
|---|---|
| `src/lib/` | Pure logic with no React or DOM, unit tested: `quiz`, `cards` (FSRS), `pbq` (scoring), `readiness`, `stats`, `objectives`, `backup`, `content` (schemas, validator, loader), `store` (IndexedDB progress store and merge), `sync` (client sync engine) |
| `src/store/` | React provider and hooks over the progress store |
| `src/sync/` | Browser triggers (open, focus, online) and React hooks for sync |
| `src/components/`, `src/quiz/`, `src/pbq/`, `src/objectives/`, `src/settings/`, `src/shortcuts/`, `src/pwa/` | UI by feature |
| `functions/` | Cloudflare Pages Functions: `api/sync.ts`, with shared logic in `functions/_lib/` |
| `content/` | JSON content, bundled at build time |
| `scripts/` | Node scripts run with tsx: content validation and report, service worker check, passphrase hashing |

Progress is stored locally as per-item records, each with `updatedAt`. Sync merges per item, so the app never depends on the server copy.

## Content

Content lives in `content/` as JSON and is validated at build time. The authoring guide, ID conventions and an example of each content type (question, card, the four PBQ types and reads) are in [content/README.md](content/README.md).

| File | Shape |
|---|---|
| `objectives.json` | 5 domains with exam weights (12/22/18/28/20%) and 28 objectives (1.1 to 5.6) |
| `questions/**/*.json` | arrays of questions |
| `cards/<deck>.json` | `{deck, title, cards[]}` |
| `pbqs/<id>.json` | one PBQ per file; `type` is `match`, `ordering`, `log-analysis` or `config-fill` |
| `reads/<id>.json` | one case-study read per file: body blocks, check questions and the reveal |

To add or fix content:

1. Edit or add JSON under `content/`. Never change or reuse an ID once merged: fixing a typo keeps the ID; replacing an item gets a new one.
2. Run `npm run validate:content`. Each problem prints as `file  ID  reason`.
3. Run `npm run content:report` for counts, topics with no questions or cards, thin objectives, answer-position spread, answer-length bias and near-duplicate stems. `-- --strict` exits 1 when anything is flagged, `-- --json` prints JSON, and `-- <dir>` reads another folder.
4. Open a PR. CI runs the validator again.

Content must be original: never copy or paraphrase real exam or commercial practice-test questions.

## Testing

`npm test` runs Vitest (jsdom, Testing Library, `fake-indexeddb`). Pure logic has unit tests next to the code in `src/lib`, the UI has component tests, and the Pages Function and the scripts have their own tests (`functions/_lib/sync.test.ts`, `scripts/*.test.ts`). Every shipped PBQ is also tested against its own solution.

## Backup and restore

Settings, then Backup: **Export progress** downloads a JSON file, and **Import from a backup file** replaces local progress with that file after a confirmation (5 MB maximum). This works independently of sync. Settings also has **Reset local progress**, which deletes quiz, card and PBQ progress, finished reads and favourites, activity and study settings on this device, so export first.

## How readiness is calculated

Per objective, readiness blends recency-weighted practice accuracy (questions and PBQs, discounted when items are unseen or stale) with card recall, and domains are weighted by exam percentage. It is a study aid, not a prediction of the exam result, and it cannot say how your real exam will go. Details: [docs/readiness.md](docs/readiness.md).

## Deploy

Hosting is Cloudflare Pages (project `secplus-trainer`) connected to this repo through Cloudflare's GitHub integration. Cloudflare builds with `npm run build` (Node from `.node-version`) and serves `dist/`.

- **Production**: every push to `main` deploys to https://secplus-trainer.pages.dev.
- **Previews**: every PR branch gets its own preview deployment, and the Cloudflare bot posts the URL on the PR.
- **SPA fallback**: `public/_redirects` contains `/* /index.html 200`, so deep links such as `/cards` serve the app shell and React Router takes over. Vite copies `public/` into `dist/`.
- **Functions precedence**: Pages Functions (`functions/`) run before `_redirects` rules are applied. `functions/api/[[path]].ts` answers every unknown `/api/*` path with a JSON 404, so API calls never get the HTML fallback.
- **Config**: `wrangler.toml` holds the project name, output dir, compatibility date and the `SYNC_KV` bindings. It deliberately has no account ID (public repo). Deploys happen through the integration, not `wrangler pages deploy`.
- **Local Functions work**: `npm run pages:dev` builds, then serves `dist/` plus `functions/` with `wrangler pages dev` at http://localhost:8788.

## Sync setup

Sync is optional. Without a passphrase the app makes no network requests and works purely locally. To enable it on your own deployment:

1. Create the KV namespaces (production and preview) and put their IDs in `wrangler.toml`: [KV namespaces](#kv-namespaces).
2. Generate a passphrase and hash with `npm run -s hash-passphrase`, once for production and once for preview. Use a different passphrase for each, because preview deployments run whatever code is on a branch. Details: [Passphrase and `SYNC_SECRET_HASH`](#passphrase-and-sync_secret_hash).
3. Store each hash as a `SYNC_SECRET_HASH` secret in the matching Cloudflare Pages environment, then redeploy.
4. Optional: add a WAF rate-limiting rule on `/api/sync` (needs a custom domain).
5. On each device, open Settings, then Sync, and enter the passphrase for that environment (the production one on https://secplus-trainer.pages.dev, the preview one on a preview URL). The first sync runs at once.

Eventual consistency: KV is eventually consistent (a write can take about 60 seconds to reach other Cloudflare locations) and has no compare-and-set, so two devices syncing within that window can briefly overwrite each other on the server. Nothing is lost for good, because every device keeps its own records, merges after every pull and pushes everything it has. See [Sync API](#sync-api).

Sync is not a backup. Use Settings, Backup to export a JSON file (see [Backup and restore](#backup-and-restore)).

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

## Themes

Colours come from one swappable theme file. See [docs/themes.md](docs/themes.md) for the active theme, the two kept alternatives and how to switch.

## Licence

MIT, covering the code and the study content. See [LICENSE](LICENSE). CompTIA and Security+ are trademarks of CompTIA, Inc.; this project is not affiliated with or endorsed by CompTIA.
