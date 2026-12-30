---
name: repo-verification
description: Fast, accurate typecheck, lint, test, and build verification across Komendly web, engine, kly, and CLI packages.
---

# Repository Verification Guide

Komendly contains multiple TypeScript workspaces in one repository. Verify every workspace you touch before opening or merging a PR.

## Per-Workspace Commands

- **Web / Next.js root** (`src/`):
  - `npm run typecheck` (or `npx tsc --noEmit`)
  - `npm test` (or `npx vitest run`; DB integration tests auto-skip via `describe.skipIf(!hasDb)` when `DATABASE_URL` is absent)
  - `npx eslint src/` (or `npm run lint`; `eslint.config.mjs` excludes `engine/**`, `kly/**`, `blog-engine/**`, `ops-coder/**`, `packages/**`, and generated `public/ozzy/sdf-worker.js`)
  - `npx next build`
- **Engine worker** (`engine/`):
  - `npm run typecheck --prefix engine`
  - `npm test --prefix engine` (`engine/Dockerfile` copies an explicit file whitelist, enforced by `engine/test/dockerfile-shared.test.ts` and `engine/test/dockerfile-transitive.test.ts`; static render tests need `ffmpeg` and Playwright Chromium)
- **Outbound worker** (`kly/`):
  - `npm run typecheck --prefix kly`
  - `npm test --prefix kly` (`kly/Dockerfile` also enforces an explicit copy whitelist via `kly/test/dockerfile-shared.test.ts`)
- **Blog engine** (`blog-engine/`):
  - `npm test --prefix blog-engine`
- **Ops coder** (`ops-coder/`):
  - `npm test --prefix ops-coder`
- **CLI package** (`packages/komendly-cli/`):
  - `npm run typecheck --prefix packages/komendly-cli`
  - `npm run build --prefix packages/komendly-cli`
  - `npm test --prefix packages/komendly-cli`
- **Chrome extension** (`packages/komendly-extension/`):
  - `npm run typecheck --prefix packages/komendly-extension`
  - `npm run build --prefix packages/komendly-extension`
  - `npm test --prefix packages/komendly-extension`
- **Zapier app** (`packages/komendly-zapier/`):
  - `npm test --prefix packages/komendly-zapier`
  - `npm run validate --prefix packages/komendly-zapier`

## Codegen & Derived Bundle Invariants

- Whenever you modify `src/components/ozzy/sdf/*` or `src/components/ozzy/types.ts`, rebuild the prebundled WebWorker:
  ```bash
  node scripts/build-ozzy-worker.mjs
  ```
  `src/components/ozzy/__tests__/sdf-worker.test.ts` fails if `public/ozzy/sdf-worker.js` or `src/components/ozzy/sdf/worker-version.ts` is stale.
- There is no `prisma/migrations`. When modifying `prisma/schema.prisma`, regenerate all three Prisma clients: `npx prisma generate` (root), `node scripts/prisma-generate.mjs` in `engine/`, and `node scripts/prisma-generate.mjs` in `kly/`, and ship concurrent index SQL under `docs/ops/` when changing indexes.
