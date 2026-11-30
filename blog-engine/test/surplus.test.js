import test from 'node:test';
import assert from 'node:assert/strict';
import { parseUsage, surplusMode, codexUsage, clearUsageCache, usageDeps } from '../src/usage.js';
import { decide, tally, run } from '../src/jobs/surplus.js';
import { codexDeps, codexBlock, recordUsage, codexCallsLastWeek, setState } from '../src/codex.js';
import { tryCodex } from '../src/llm.js';
import { memDb } from './helpers.js';
import { EventEmitter } from 'node:events';
import { writeFile } from 'node:fs/promises';

const H = 3_600_000;
const quiet = { log() {}, error() {} };
const RESET = new Date('2026-11-08T22:00:00Z');
const IN = new Date(RESET.getTime() - 5 * H);   // 5h before reset (17:00 UTC Sun = 12:00 EST, daytime)
const usage = (pct) => ({ pct, resetAt: RESET });

test('parseUsage reads rate_limit.primary_window', () => {
  const body = { rate_limit: { primary_window: { used_percent: 42.5, limit_window_seconds: 604800, reset_at: 1794139200, reset_after_seconds: 1000 } } };
  assert.deepEqual(parseUsage(body), { pct: 42.5, resetAt: new Date(1794139200 * 1000) });
  assert.deepEqual(parseUsage({ rate_limit: { primary_window: { used_percent: 10, reset_after_seconds: 60 } } }, 1000), { pct: 10, resetAt: new Date(61000) });
  assert.deepEqual(parseUsage({ rate_limit: { primary_window: { used_percent: 0 } } }), { pct: 0, resetAt: null });
  for (const bad of [null, {}, { rate_limit: {} }, { rate_limit: { primary_window: { reset_at: 5 } } }, { rate_limit: { primary_window: { used_percent: 'x' } } }]) assert.equal(parseUsage(bad), null);
});

test('codexUsage: token in header only, account id, 15 min cache, null on failure', async () => {
  const seen = [];
  let t = 0;
  Object.assign(usageDeps, { now: () => t, readAuth: async () => ({ accessToken: 'tok', accountId: 'acc' }),
    fetch: async (url, o) => { seen.push([url, o.headers]); return { ok: true, json: async () => ({ rate_limit: { primary_window: { used_percent: 30, reset_at: 2000 } } }) }; } });
  clearUsageCache();
  assert.deepEqual(await codexUsage({}), { pct: 30, resetAt: new Date(2_000_000) });
  assert.equal(seen[0][0], 'https://chatgpt.com/backend-api/wham/usage');
  assert.equal(seen[0][1].authorization, 'Bearer tok');
  assert.equal(seen[0][1]['chatgpt-account-id'], 'acc');
  assert.equal(seen[0][1]['user-agent'], 'codex_cli_rs');
  await codexUsage({}); t = 14 * 60_000; await codexUsage({});
  assert.equal(seen.length, 1, 'cached');
  t = 16 * 60_000; usageDeps.fetch = async () => ({ ok: false, status: 401, json: async () => ({}) });
  assert.equal(await codexUsage({}), null);
  clearUsageCache(); usageDeps.fetch = async () => { throw new Error('net'); };
  assert.equal(await codexUsage({}), null);
  clearUsageCache(); usageDeps.readAuth = async () => { throw new Error('no file'); };
  assert.equal(await codexUsage({}), null);
  clearUsageCache(); usageDeps.readAuth = async () => ({ accessToken: null });
  assert.equal(await codexUsage({}), null);
  Object.assign(usageDeps, { fetch: null, readAuth: null, now: () => Date.now() }); clearUsageCache();
});

test('surplusMode: window, pct threshold, unknown reset', () => {
  assert.equal(surplusMode({ pct: 40, resetAt: RESET, now: IN }), true);
  assert.equal(surplusMode({ pct: 60, resetAt: RESET, now: IN }), false, 'pct must be < maxPct');
  assert.equal(surplusMode({ pct: 40, resetAt: RESET, now: new Date(RESET.getTime() - 25 * H) }), false, 'too early');
  assert.equal(surplusMode({ pct: 40, resetAt: RESET, now: new Date(RESET.getTime() - 25 * H), windowHours: 30 }), true);
  assert.equal(surplusMode({ pct: 40, resetAt: RESET, now: new Date(RESET.getTime() + 1) }), false, 'after reset');
  assert.equal(surplusMode({ pct: 40, resetAt: null, now: IN }), false);
  assert.equal(surplusMode({ pct: null, resetAt: RESET, now: IN }), false);
  assert.equal(surplusMode({ pct: 70, resetAt: RESET, now: IN, maxPct: 80 }), true);
});

test('decide: drafts first up to SURPLUS_EXTRA_DRAFTS, then audits, then done; stop conditions', () => {
  const draftRun = { result: { kind: 'draft', slug: 'a', number: 1 } };
  const auditRun = { result: { kind: 'audit', audited: 1 } };
  assert.equal(decide({ env: {}, usage: usage(40), now: IN }).action, 'draft');
  assert.equal(decide({ env: {}, usage: usage(40), now: IN, runs: [draftRun, draftRun, draftRun] }).action, 'draft');
  assert.equal(decide({ env: {}, usage: usage(40), now: IN, runs: Array(4).fill(draftRun) }).action, 'audit');
  assert.equal(decide({ env: { SURPLUS_EXTRA_DRAFTS: '1' }, usage: usage(40), now: IN, runs: [draftRun] }).action, 'audit');
  assert.equal(decide({ env: {}, usage: usage(40), now: IN, runs: [{ result: { kind: 'draft', skipped: 'no open topics' } }] }).action, 'audit', 'empty backlog -> audits');
  assert.equal(decide({ env: {}, usage: usage(40), now: IN, runs: [{ result: { kind: 'draft', error: 'boom' } }, ...Array(3).fill(draftRun)] }).action, 'audit', 'failed drafts count');
  assert.match(decide({ env: {}, usage: usage(40), now: IN, runs: [...Array(4).fill(draftRun), ...Array(4).fill(auditRun)] }).reason, /done this window/);
  assert.equal(decide({ env: {}, usage: usage(40), now: IN, runs: [{ result: { skipped: 'not in surplus window' } }] }).action, 'draft', 'idle runs do not count');
  // stop conditions
  assert.match(decide({ env: { SURPLUS: '0' }, usage: usage(40), now: IN }).reason, /disabled/);
  assert.match(decide({ env: {}, usage: null, now: IN }).reason, /unknown/);
  assert.match(decide({ env: {}, usage: usage(85), now: IN, runs: [draftRun] }).reason, /85% >= 85%/);
  assert.match(decide({ env: {}, usage: usage(65), now: IN }).reason, /not in surplus window/, 'cannot start at >= 60%');
  assert.equal(decide({ env: {}, usage: usage(65), now: IN, runs: [draftRun] }).action, 'draft', 'once started, continues until 85%');
  assert.match(decide({ env: {}, usage: usage(40), now: new Date(RESET.getTime() - 30 * H) }).reason, /not in surplus window/);
  assert.match(decide({ env: {}, usage: usage(40), now: IN, codexRunning: ['draft'] }).reason, /codex job running/);
  assert.match(decide({ env: {}, usage: usage(40), now: IN, backoffUntil: new Date(IN.getTime() + H).toISOString() }).reason, /backing off/);
  assert.deepEqual(tally([{ result: JSON.stringify({ kind: 'audit', audited: 2 }) }]).audits, 2);
});

test('surplus calls: daytime allowed, not in weekly cap, own cap, back-off + 85% still block', async () => {
  const db = await memDb();
  Object.assign(codexDeps, { available: async () => true, notify: async () => {} });
  const ENV = { LLM_PROVIDER_ORDER: 'codex', CODEX_MAX_CALLS_PER_WEEK: '2' };
  const S = { ...ENV, _SURPLUS_RUN: '1' };
  let pct = 40;
  Object.assign(usageDeps, { readAuth: async () => ({ accessToken: 't' }), fetch: async () => ({ ok: true, json: async () => ({ rate_limit: { primary_window: { used_percent: pct, reset_at: RESET.getTime() / 1000 } } }) }) });
  clearUsageCache();
  for (let i = 0; i < 2; i++) await recordUsage(db, { job: 'draft' });
  assert.match(await codexBlock(db, 'draft', { env: ENV, now: IN }), /daytime/);
  assert.equal(await codexBlock(db, 'draft', { env: S, now: IN }), null, 'surplus ignores night window and weekly cap');
  codexDeps.spawn = (cmd, args) => { // minimal fake `codex exec` that replies "ok"
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.kill = () => {};
    child.stdin = Object.assign(new EventEmitter(), { end: async () => { await writeFile(args[args.indexOf('--output-last-message') + 1], 'ok'); child.emit('close', 0); } });
    return child;
  };
  await tryCodex('', 'hi', { db, env: S, job: 'gate', now: IN, log: quiet });
  const jobs = (await db.query("SELECT job FROM ai_usage ORDER BY id")).rows.map((r) => r.job);
  assert.deepEqual(jobs, ['draft', 'draft', 'surplus:gate']);
  assert.equal(await codexCallsLastWeek(db, IN), 2, 'surplus calls excluded from the weekly cap');
  assert.match(await codexBlock(db, 'draft', { env: { ...S, SURPLUS_MAX_CALLS: '1' }, now: IN }), /surplus call cap/);
  await setState(db, 'backoff_until', new Date(IN.getTime() + H).toISOString());
  assert.match(await codexBlock(db, 'draft', { env: S, now: IN }), /backing off/);
  await setState(db, 'backoff_until', null);
  pct = 85; clearUsageCache();
  assert.match(await codexBlock(db, 'draft', { env: S, now: IN }), /85% >= 85%/);
  Object.assign(usageDeps, { fetch: null, readAuth: null }); clearUsageCache();
});

test('surplus job: runs an extra draft past DRAFTS_PER_DAY with the surplus env, records it, then audits', async () => {
  const db = await memDb();
  const calls = [];
  const deps = {
    usage: async () => usage(40), available: async () => true, now: () => IN,
    draft: async (a) => { calls.push(['draft', a.env._SURPLUS_RUN, a.surplus]); return { slug: `s${calls.length}`, number: calls.length }; },
    audit: async (a) => { calls.push(['audit', a.env._SURPLUS_RUN, a.env.AUDIT_MAX_PER_RUN]); return { audited: 1, results: [] }; }
  };
  const env = { SURPLUS_EXTRA_DRAFTS: '2', SURPLUS_EXTRA_AUDITS: '1', DRAFTS_PER_DAY: '0' };
  const record = async (result) => db.query("INSERT INTO job_runs (job, slot, status, started_at, result) VALUES ('surplus', $1, 'ok', $1, $2)", [IN, JSON.stringify(result)]);
  for (let i = 0; i < 4; i++) await record(await run({ db, env, log: quiet, deps }));
  assert.deepEqual(calls, [['draft', '1', true], ['draft', '1', true], ['audit', '1', '1']]);
  assert.match((await run({ db, env, log: quiet, deps })).skipped, /done this window/);
  const r = await run({ db, env, log: quiet, deps: { ...deps, draft: async () => { throw new Error('boom'); } } });
  assert.match(r.skipped, /done/);
  const db2 = await memDb();
  await db2.query("INSERT INTO job_runs (job, slot, status) VALUES ('draft', now(), 'running')");
  assert.match((await run({ db: db2, env, log: quiet, deps })).skipped, /codex job running: draft/);
  assert.match((await run({ db: db2, env, log: quiet, deps: { ...deps, usage: async () => null } })).skipped, /unknown/);
  const fail = await run({ db: await memDb(), env, log: quiet, deps: { ...deps, draft: async () => { throw new Error('boom'); } } });
  assert.deepEqual([fail.kind, fail.error], ['draft', 'boom']);
});

test('draft quota: surplus drafts do not use up DRAFTS_PER_DAY; surplus=true bypasses it', async () => {
  const { run: draftRun } = await import('../src/jobs/draft.js');
  const db = await memDb();
  const deps = { topics: async () => [], existing: async () => [], knowledge: async () => ({}), competitors: async () => [] };
  const env = { GITHUB_TOKEN: 't', DRAFTS_PER_DAY: '1' };
  await db.query("INSERT INTO posts (slug, status, kind, pr_number) VALUES ('x', 'draft', 'new', 3)");
  assert.match((await draftRun({ db, env, log: quiet, deps })).skipped, /daily quota/);
  assert.match((await draftRun({ db, env, log: quiet, deps, surplus: true })).skipped, /no open topics/);
  await db.query("INSERT INTO job_runs (job, slot, status, result) VALUES ('surplus', now(), 'ok', $1)", [JSON.stringify({ kind: 'draft', slug: 'x', number: 3 })]);
  assert.match((await draftRun({ db, env, log: quiet, deps })).skipped, /no open topics/, 'surplus draft not counted');
});
