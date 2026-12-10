<!-- gg:init:start -->
# Komendly
Paid SaaS: one Next.js app plus `engine/` and `kly/` Railway workers sharing one Postgres.

- Web, engine and kly talk only through Postgres rows (`AdJob`, `StudioEvent`), never HTTP. `AdJob.payload` is untyped Json: build/parse each job type with one shared function.
- engine/kly Dockerfiles COPY a whitelist of shared `src/lib` files. A new shared import needs a COPY line, and its packages must be in that service's `package.json`. Web tsc misses it; engine/kly `npm test` catches it. Copied files must stay pure TS + zod; Prisma/Next code goes in a `foo-server.ts` sibling.
- Schema is shared and there are no migrations (README's `migrate dev` is wrong). Prod gets an additive `prisma db push` after a backup. Then run `node scripts/prisma-generate.mjs` in `engine/` and `kly/`, and ship all three services together.
- Middleware only checks that a cookie exists. Gated routes must check the subscription in the DB. New public endpoints go in `publicPrefixes` in `src/middleware.ts`
- `Bearer kmd_` requests skip middleware auth. CLI/MCP routes use `getCurrentUser()`; human-only routes go in `REFUSED_PREFIXES` (`src/lib/agent-keys/policy.ts`). Changing that file or the `x-kmd-route` stamping breaks published CLI versions.
- Ads Stripe objects need `metadata.product: "ads"`; without it the testimonials webhook processes them too. Ads credits change only through `src/lib/ads/credits.ts`; its note strings (`release:<runId>:<adId>`, `*_NOTE` constants) are matched in queries, so don't reword them.
- `CreditPurchase.stripePaymentId @unique` is the replay guard: create it before incrementing minutes, never upsert. A renewal reset of `minutesLimit` must add `bonusMinutes` back. Checkout-success and the webhook both sync; keep both idempotent.
- Read env keys inside functions; module-level ones were undefined on Vercel (don't copy `facebook-capi.ts`, which still does).
- A new authenticated top-level route goes in the no-cache exclusion regex in `next.config.ts` `headers()`. A route that reads repo files at runtime (OG images, `process.cwd()`) needs `outputFileTracingIncludes`, or it breaks only in prod.
- `.vercelignore` drops `*.png` outside `public/` and `src/app/*.png`; `.gitignore` drops `*.mp4` outside `public/`.
- Growth/ops AI uses the AI gateway (`webText`/`gatewayText`), not `OPENAI_API_KEY` (`docs/ops/ai-policy.md`). A new system that sends or posts needs its flag in `EMERGENCY_FLAGS` (`src/lib/ops/control/emergency.ts`).
- `public/ozzy/sdf-worker.js` is generated: run `node scripts/build-ozzy-worker.mjs` after editing `src/components/ozzy/sdf/*`.
- Web tests are `npx vitest run <path>` (there's no script). They load `.env.local` and may hit real services. engine/kly don't load env: run `set -a; . ../.env.local; set +a` first. Scripts: env loading is per file header; many are dry runs until given `--live`/`--apply`.
- Deploy runbooks: `docs/ops/operating-manual.md`. Deploy engine/kly with `railway up` from a clean `git worktree`, single replica only, because ticks must not overlap.
<!-- gg:init:end -->

## Blog & SEO
- **Content contract:** posts are `content/blog/<slug>.md(x)`; frontmatter per `docs/blog-contract.md` (title, description, date, updated, author, type, tags, published, answer, key_takeaways, competitors, cta, faq, sources...). `published: false` = draft (404, not in sitemap/feeds). Body cites `[^n]` = `sources[].id`; the site renders the Sources list and CTAs itself. `blog-engine/` writes posts; don't hand-edit its folder.
- Blog tests: `npx vitest run src/lib/__tests__/blog`.
- Titles: the root template appends ` | Komendly`; never add it in page titles.
- **Attribution:** middleware stores the first visit's UTM params in the `kmd_ft` cookie; `/api/ads/auth/signup` records `AdsEvent` `signed_up` with `props.firstTouch` (blog CTAs: `utm_campaign` = post slug, `utm_content` = inline|end).
- IndexNow key file: `public/78c8478292a52ad65d0087edc113df99.txt`.
- `blog-engine/` (separate Railway service `blog-engine`, own Postgres) writes posts as PRs and auto-merges them after its gate. See `blog-engine/README.md`.

