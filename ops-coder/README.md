# ops-coder

Node 24 service on Railway (project `komendly-ads`, service `ops-coder`, volume at `/data`, **single replica**).
It picks up bug reports filed by Komendly's ops agent, has Codex (`codex exec`, model `gpt-6.2-sol`, on the owner's
ChatGPT subscription) write a fix plus a test that reproduces the bug, runs the tests, and ships the fix to `main` itself
(founder decision, 30 Nov 2026: ship when the tests pass, roll back on its own if the site gets worse).
It shares the app's Postgres (`DATABASE_URL`) and owns no tables.

## Contract (shared with the ops agent)
- **Input:** `AdsEvent` rows `name='ops_task'`, `props.kind='code_fix'`, props `{key (unique), title, detail, area: web|engine|kly|blog-engine|unknown, severity: p1|p2|p3, createdBy}`.
- **Output:** new `AdsEvent` rows `name='ops_task_update'`, props `{key, status: claimed|shipped|rolled_back|failed|needs_human, note, commit?}`.
  A task is done once it has `shipped`, `rolled_back`, `failed` or `needs_human`. A task claimed twice without finishing
  (crash, redeploy) is marked `failed`. To retry a task, file it again with a new key.
- One task at a time: a global session advisory lock (`hashtext('ops-coder')`) plus one per key.

## Fix flow (`src/worker.js`, `src/fix.js`)
1. Every `OPS_CODER_POLL_MS` (60 s): if `AdsFeatureFlag ops_coder` is on, take the open task (p1 first, then oldest).
2. Politeness (`src/codex.js`): p1 runs at any hour; p2/p3 wait for 23:00–08:00 NY (`OPS_CODER_ANYTIME=1` lifts this).
   It also waits on: weekly plan usage ≥ `OPS_CODER_MAX_USAGE_PCT` (70); more than `OPS_CODER_MAX_ENGINE_QUEUE` (25)
   queued customer AdJobs (p2/p3 only); `OPS_CODER_MAX_TASKS_PER_DAY` (4) claims in 24 h; and a 24 h back-off after a
   usage-limit reply. A waiting task gets no update row.
3. Write `claimed`. Reset the repo cache `/data/repo` to `origin/main` (`git clean`, keeping node_modules), then `npm ci` where lockfiles changed.
4. `codex exec` in the clone. The prompt carries the repo's CLAUDE.md, the task evidence and the hard rules.
   Sandbox: `OPS_CODER_SANDBOX=auto` (default) probes the Linux sandbox once. It uses `workspace-write` if that works,
   otherwise it runs unsandboxed. Either way the repo, npm and Codex run as the unprivileged `node` user with a scrubbed
   env (no DB URL, tokens or keys).
5. Guard (`src/guard.js`) → `needs_human` if any of these holds:
   - the diff is over 400 lines or 15 files;
   - it touches `prisma/`, `src/lib/agent-keys/policy.ts`, billing-config, Stripe, coupons, credits, the email caps, the emergency flags, middleware, `package.json` or lockfiles, deploy config or `ops-coder/`;
   - it changes a Dockerfile beyond added COPY lines;
   - it mentions db push or migrations, Stripe price/coupon APIs or send caps;
   - it contains a secret;
   - it has no test.
6. Tests (`src/checks.js`):
   - **web:** `npx vitest run <changed tests>`, `npx vitest related --run <changed src>`, and `npx tsc --noEmit` (only errors in touched files fail it).
   - **engine / kly / blog-engine:** `npm test` in that folder.
   - **Shared files:** a web file that engine or kly COPY in their Dockerfile also runs that service's tests.
   - **Repro check:** before the full run, the new test is run without the fix, and the result goes in the note.
7. **DRY** (`OPS_CODER_DRY` unset or `1`): stops here. It writes `shipped` with a note starting `[DRY RUN …]` that holds the diff stat, the test results and the patch. Nothing is committed.
8. **LIVE** (`OPS_CODER_DRY=0`):
   - Commits `ops-coder: <title> (task <key>)` and runs `git push origin HEAD:main` (never forced; if main moved, it rebases once).
   - **web:** waits for the commit's `Vercel` status (30 min). Then it probes `/`, `/pricing`, `/blog`, `/ads` 4 times over 10 min (`OPS_CODER_WEB_PAGES`, `OPS_CODER_WEB_WINDOW_MIN`). A page that was OK before the push and fails on 2+ probes, or a failed Vercel build, triggers a `git revert` commit, a push, and `rolled_back`.
   - **engine / kly / blog-engine:** pushes, then marks the task `needs_human` with "pushed <sha>, needs Railway deploy". The service has no `RAILWAY_TOKEN` yet, so it does not deploy those services or health-check them itself.

## Codex login (do not give this service its own `codex login`)
ChatGPT refresh tokens rotate. The engine and Kly share one login in the `CodexCredential` row `codex` (sealed with
`ADS_TOKEN_KEY`, protocol in `engine/src/providers/codex-store.ts`). ops-coder uses that same row (`src/codex-auth.js`):
- Before each run it leases an access token valid for the whole run (≥ 55 min).
- Only if the token is near expiry does it refresh. It does so exactly like the engine: in a transaction holding
  `pg_advisory_xact_lock(hashtext('codex-credential'))`, it re-reads the row, adopts a pair someone else rotated, and
  otherwise refreshes and writes the new pair back (`refreshedBy='ops-coder'`).
- The per-run `CODEX_HOME/auth.json` gets the access token, a **placeholder refresh token** and a fresh `last_refresh`.
  The Codex CLI therefore never refreshes, and can never spend or rotate the shared refresh token. The directory is deleted after the run.

blog-engine is different: it has its own separate device login on its volume, which is safe only because it is a
different login. Copying either login elsewhere would log someone out.

## Variables
| Name | Notes |
|---|---|
| DATABASE_URL | the app DB (same as engine) |
| ADS_TOKEN_KEY | opens the shared Codex login row |
| CODEX_SHARED_STORE | `db` (documentation only: the DB store is the only one) |
| GITHUB_TOKEN | Contents read/write + Commit statuses read on Gahroot/Komendly (same token as blog-engine) |
| OPS_CODER_DRY | `1` = dry (default when unset); `0` = live |
| CODEX_MODEL / CODEX_REASONING_EFFORT | `gpt-6.2-sol` / `high` |
| OPS_CODER_SANDBOX | `auto` (default) \| `workspace-write` \| `danger-full-access` |
| OPS_CODER_MAX_TASKS_PER_DAY, OPS_CODER_MAX_LINES, OPS_CODER_MAX_FILES, OPS_CODER_MAX_USAGE_PCT, OPS_CODER_MAX_ENGINE_QUEUE, OPS_CODER_ANYTIME, CODEX_NIGHT_START/END, CODEX_TIMEOUT_MS (40 min), OPS_CODER_POLL_MS | optional |
| SITE_URL, OPS_CODER_WEB_PAGES, OPS_CODER_WEB_WINDOW_MIN, OPS_CODER_VERCEL_TIMEOUT_MS, GATE_STATUS_CONTEXT (`Vercel`) | optional |
| GIT_AUTHOR_NAME / GIT_AUTHOR_EMAIL | default `Komendly ops-coder` / the owner's GitHub noreply address (so Vercel deploys the push) |
| RAILWAY_TOKEN | not set yet (founder). Once set, engine/kly deploys can be automated; until then those tasks end as `needs_human` |
| SCHEDULER | `off` = API only |

`GET /api/health` returns `{ok:true}`. `GET /api/status` returns dry/flag/worker state and the Codex login expiry; it never shows a token.

## Switches
- **Kill switch:** `AdsFeatureFlag ops_coder` (also part of the emergency stop in `src/lib/ops/control/emergency.ts`).
  Off = it picks nothing up.
- **Go live:** `railway variables --service ops-coder --set OPS_CODER_DRY=0` (this redeploys). Back to dry: `--set OPS_CODER_DRY=1`.

## Develop and deploy
```bash
cd ops-coder && npm ci && npm test          # offline unit tests (node --test)
# deploy from a clean worktree, build context = ops-coder/
railway up --service ops-coder --detach --path-as-root ops-coder
railway logs --service ops-coder
```
