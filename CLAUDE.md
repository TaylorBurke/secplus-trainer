# secplus-trainer

Security+ study app (React, Vite, TypeScript, Tailwind). See README.md for what the app does, setup, deploy and sync.

## Scripts

- `npm run dev` start the dev server
- `npm run build` validate content, typecheck and build to `dist/`
- `npm run preview` serve the build
- `npm run lint` ESLint and Prettier check
- `npm run typecheck` TypeScript project build check
- `npm test` run Vitest once (non-watch)
- `npm run -s hash-passphrase` generate a sync passphrase and print its `SYNC_SECRET_HASH` value (`-- --custom` to bring your own, `-- --dev-vars` to write `.dev.vars`) (README "Sync API")
- `npm run content:report` content coverage and quality report (`-- --strict` fails on flags, `-- --json`)
- `npm run check:sw` check the built service worker (runs at the end of `build`)
- `npm run pages:dev` build and serve `dist/` plus `functions/` with wrangler at localhost:8788
- `npm run validate:content` check everything under `content/` (see content/README.md for the rules and ID conventions)

## Folders

- `src/` app code (components, pages, routes)
- `src/lib/` pure logic (scheduling, scoring); no React or DOM, unit tested
- `content/` JSON content (questions, cards, PBQs, reads, objectives); authoring guide in content/README.md
- `src/lib/content/` content schemas, inferred types, validator and loader
- `src/lib/store/` + `src/store/` progress store (IndexedDB) and its React hooks; `src/lib/sync/` + `src/sync/` client sync and `useSyncStatus` (README "Client sync")
- `scripts/` Node scripts run with tsx
- `functions/` Cloudflare Pages Functions (`functions/_lib/` shared logic and tests; typed by `tsconfig.functions.json` with Workers types)

## Rules

- Every PR must pass lint, validate:content, typecheck, test and build (CI runs all five).
- Content must be original. Never include real exam questions or braindump material.
- Node 22 (`.node-version`); keep dependencies lean.
