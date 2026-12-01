# secplus-trainer

Security+ study app (React, Vite, TypeScript, Tailwind). See README.md for the design.

## Scripts

- `npm run dev` start the dev server
- `npm run build` typecheck and build to `dist/`
- `npm run preview` serve the build
- `npm run lint` ESLint and Prettier check
- `npm run typecheck` TypeScript project build check
- `npm test` run Vitest once (non-watch)

## Folders

- `src/` app code (components, pages, routes)
- `src/lib/` pure logic (scheduling, scoring); no React or DOM, unit tested
- `content/` JSON content (questions, cards, PBQs, objectives)
- `functions/` Cloudflare Pages Functions

## Rules

- Every PR must pass lint, typecheck, test and build (CI runs all four).
- Content must be original. Never include real exam questions or braindump material.
- Node 22 (`.node-version`); keep dependencies lean.
