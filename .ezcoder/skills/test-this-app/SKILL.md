---
name: test-this-app
description: How to test Ozzy Studio / Komendly changes: engine tests in a clean worktree, previewing a Studio project in the browser, checking prod through the MCP path.
---
# Testing Komendly / Ozzy Studio

## Engine (Studio, ad packs)
- The working tree usually holds other people's edits. Test and deploy from the clean worktree `/tmp/kmd-dep` (on `origin/main`; leave its `.railwayignore` unstaged).
- Copy only your own files in, `ln -s /Users/groot/Komendly/engine/node_modules engine/node_modules`, run `PLAYWRIGHT_BROWSERS_PATH=/Users/groot/.ezcoder/goals/ozzy-studio-buf/pw npm test` in `engine/`, then remove the symlink. Expect ~1119 passed, 43 skipped (~90 s).
- Before deploying, check for running `studio_turn` jobs (prod DB, AdJob status running): a deploy restarts them (they come back with a "starting again" note, and a turn cut off twice is closed). Railway drains for 60 s so a clean shutdown hands turns back.
- Deploy: `railway up --service engine --detach` (retry on `BadRecordMac` upload errors) from `/tmp/kmd-dep` (project 745c47e6-629f-47fd-8509-3ad974cc5a2c). Then `railway deployment list --service engine` until SUCCESS and check `railway logs --service engine` for "engine started" and no esbuild errors.
- Web: push to `main` (Vercel). Web tests: `npx vitest run <path>`.

## Live preview (chat iframe)
- A Studio project is served over http; its index.html gets `injectRuntime()` from `engine/src/studio/live.ts` (guard script + hyperframes runtime). Check with the `browser` tool: open a parent page with an iframe, read `contentWindow.__timelines.<id>`, sample scene `visibility` at several times (seek 0, 3, 9, 17); exactly one scene must be visible at a time.
- Render check without the runtime: `engine/node_modules/.bin/hyperframes snapshot <project dir> --at 1,3,6,9,16`.

## Production through MCP (sold@nolangrout.com, workspace cmw9fdw0d000242a5fejcaew5)
- Create a temporary agent key named "goal-proof (delete)" (30 jobs/hour per key), drive Studio via the MCP helper in the goal folder, poll `studio_get_session`.
- Prod DB = `DATABASE_URL` in `Komendly/meta.env` (`.env.local` is DEV). Never print secrets. Delete the temporary keys (table `AgentApiKey`) when done.
- Studio agent model is `STUDIO_AGENT_MODEL` (gpt-6.3-astra, thinking high); runs take ~15 min; `STUDIO_MAX_CONCURRENT=2`.
