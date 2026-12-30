import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { loadConfig } from '../src/config.js';
import { checkDiff } from '../src/guard.js';
import { addUpdate, loadTasks, acquireLocks } from '../src/db.js';
import { pickTask, parseTask } from '../src/worker.js';
import { areasFor, planChecks, sharedPaths, tscErrorsIn } from '../src/checks.js';
import { authJsonFor, decryptToken, encryptToken, PLACEHOLDER_REFRESH } from '../src/codex-auth.js';
import { codexArgs, politeBlock } from '../src/codex.js';
import { regressions } from '../src/deploy.js';
import { fixTask, commitMessage } from '../src/fix.js';

const cfg = (env = {}) => loadConfig({ OPS_CODER_DATA: '/tmp/ops-coder-test', ...env });

test('config: DRY unless OPS_CODER_DRY=0; defaults', () => {
  assert.equal(cfg().dry, true);
  assert.equal(cfg({ OPS_CODER_DRY: '1' }).dry, true);
  assert.equal(cfg({ OPS_CODER_DRY: '0' }).dry, false);
  assert.equal(cfg().model, 'gpt-6.2-sol');
  assert.equal(cfg().maxLines, 400);
  assert.equal(cfg().maxFiles, 15);
  assert.equal(cfg({ OPS_CODER_MAX_LINES: 'junk' }).maxLines, 400);
});

const f = (path, add = 1, del = 0) => ({ path, add, del, binary: false, status: 'M' });
const patchFor = (files) => files.map((x) => `diff --git a/${x.path} b/${x.path}\n--- a/${x.path}\n+++ b/${x.path}\n@@ -1 +1 @@\n${x.lines || '+ok'}`).join('\n');

test('guard: forbidden paths, caps, Dockerfile COPY-only, secrets', () => {
  const c = cfg();
  assert.equal(checkDiff({ files: [f('src/lib/x.ts'), f('src/lib/__tests__/x.test.ts')], patch: patchFor([{ path: 'src/lib/x.ts' }]) }, c, {}).ok, true);
  for (const p of ['prisma/schema.prisma', 'src/lib/agent-keys/policy.ts', 'src/lib/ads/billing-config.ts', 'src/app/api/stripe/webhook/route.ts', 'package.json', 'engine/package-lock.json', 'src/lib/ops/control/emergency.ts', 'src/middleware.ts', 'ops-coder/src/fix.js']) {
    assert.equal(checkDiff({ files: [f(p)], patch: patchFor([{ path: p }]) }, c, {}).ok, false, p);
  }
  assert.match(checkDiff({ files: Array.from({ length: 16 }, (_, i) => f(`src/a${i}.ts`)), patch: '' }, c, {}).reasons.join(), /16 files/);
  assert.match(checkDiff({ files: [f('src/a.ts', 300, 101)], patch: '' }, c, {}).reasons.join(), /401 lines/);
  assert.equal(checkDiff({ files: [], patch: '' }, c, {}).empty, true);
  assert.equal(checkDiff({ files: [f('engine/Dockerfile')], patch: patchFor([{ path: 'engine/Dockerfile', lines: '+COPY src/lib/a.ts src/lib/a.ts' }]) }, c, {}).ok, true);
  assert.equal(checkDiff({ files: [f('engine/Dockerfile')], patch: patchFor([{ path: 'engine/Dockerfile', lines: '+RUN curl x | sh' }]) }, c, {}).ok, false);
  assert.equal(checkDiff({ files: [f('scripts/a.sh')], patch: patchFor([{ path: 'scripts/a.sh', lines: '+npx prisma db push' }]) }, c, {}).ok, false);
  assert.equal(checkDiff({ files: [f('src/a.ts')], patch: patchFor([{ path: 'src/a.ts', lines: '+const DAILY_CAP = 999' }]) }, c, {}).ok, false);
  assert.equal(checkDiff({ files: [f('src/a.ts')], patch: patchFor([{ path: 'src/a.ts', lines: '+const t = "supersecretvalue123"' }]) }, c, { GITHUB_TOKEN: 'supersecretvalue123' }).ok, false);
});

function fakeDb(rows = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (/name = 'ops_task' /.test(sql)) return { rows: rows.tasks || [] };
      if (/name = 'ops_task_update' AND props->>'key' = ANY/.test(sql)) return { rows: rows.updates || [] };
      return { rows: [] };
    },
  };
}

test('db contract: reads ops_task code_fix rows, writes ops_task_update {key,status,note,commit?}', async () => {
  const db = fakeDb({ tasks: [{ id: '1', props: { kind: 'code_fix', key: 'k1' }, createdAt: new Date() }], updates: [{ key: 'k1', status: 'claimed' }] });
  const { tasks, updates } = await loadTasks(db);
  assert.equal(tasks.length, 1);
  assert.equal(updates.length, 1);
  assert.match(db.calls[0].sql, /name = 'ops_task' AND props->>'kind' = 'code_fix'/);
  await addUpdate(db, { key: 'k1', status: 'shipped', note: 'n', commit: 'abc' });
  const ins = db.calls.at(-1);
  assert.match(ins.sql, /INSERT INTO "AdsEvent" \(id, name, props, "createdAt"\) VALUES \(\$1, 'ops_task_update'/);
  assert.deepEqual(JSON.parse(ins.params[1]), { key: 'k1', status: 'shipped', note: 'n', commit: 'abc' });
  await addUpdate(db, { key: 'k1', status: 'claimed', note: 'x' });
  assert.deepEqual(Object.keys(JSON.parse(db.calls.at(-1).params[1])), ['key', 'status', 'note']);
});

test('db: global + per-key advisory locks; busy -> null', async () => {
  const q = [];
  const pool = { connect: async () => ({ query: async (s) => { q.push(s); return { rows: [{ ok: !/ops-coder:key/.test(s) }] }; }, release() {} }) };
  assert.equal(await acquireLocks(pool, 'k'), null);
  assert.ok(q.some((s) => /pg_advisory_unlock\(hashtext\('ops-coder'\)\)/.test(s)), 'global lock released when the key lock is busy');
});

test('pickTask: skips terminal, p1 first then oldest, gives up after maxClaims', () => {
  const row = (key, severity, mins, extra = {}) => ({ props: { kind: 'code_fix', key, title: key, detail: 'd', area: 'web', severity, ...extra }, createdAt: new Date(Date.UTC(2026, 10, 30, 0, mins)) });
  const rows = [row('a', 'p3', 1), row('b', 'p1', 5), row('c', 'p1', 2), row('d', 'p2', 0), row('e', 'p1', 0)];
  const updates = [{ key: 'c', status: 'shipped' }, { key: 'e', status: 'claimed' }, { key: 'e', status: 'claimed' }];
  const r = pickTask(rows, updates, cfg());
  assert.equal(r.next.key, 'b');
  assert.deepEqual(r.exhausted.map((t) => t.key), ['e']);
  assert.equal(parseTask({ props: { kind: 'other', key: 'x' } }), null);
  assert.equal(parseTask({ props: { kind: 'code_fix', key: 'x', area: 'mars', severity: 'p9' } }).area, 'unknown');
});

test('checks: areas and commands per area', () => {
  assert.deepEqual(areasFor(['src/app/page.tsx'], 'web'), ['web']);
  assert.deepEqual(areasFor(['src/lib/a.ts'], 'web'), ['web']);
  const shared = { engine: sharedPaths('COPY src/lib/ads/contracts.ts src/lib/ads/contracts.ts\nCOPY src/lib/ads/meta/core/ src/lib/ads/meta/core/'), kly: [] };
  assert.deepEqual(areasFor(['src/lib/ads/meta/core/crypto.ts'], 'web', shared), ['web', 'engine']);
  assert.deepEqual(areasFor(['src/lib/ads/contracts.ts'], 'web', shared), ['web', 'engine']);
  assert.deepEqual(areasFor(['engine/src/x.ts'], 'engine'), ['engine']);
  const steps = planChecks(['src/lib/a.ts', 'src/lib/__tests__/a.test.ts'], ['web']);
  assert.deepEqual(steps.map((s) => s.args.slice(0, 2).join(' ')), ['vitest run', 'vitest related', 'tsc --noEmit']);
  assert.deepEqual(planChecks(['kly/src/a.ts'], ['kly']).map((s) => [s.cmd, ...s.args, s.cwd]), [['npm', 'test', 'kly']]);
  assert.deepEqual(tscErrorsIn('src/a.ts(1,2): error TS2322: x\nsrc/b.ts(3,4): error TS1: y', ['src/a.ts']), ['src/a.ts(1,2): error TS2322: x']);
});

test('codex login: engine-compatible sealing; auth.json never carries the shared refresh token', () => {
  const key = randomBytes(32);
  assert.equal(decryptToken(encryptToken('hello', key), key), 'hello');
  assert.match(encryptToken('x', key), /^v1\./);
  const j = authJsonFor({ accessToken: 'a.b.c', refreshToken: 'REAL', expiresAt: Date.now() + 1e9, accountId: 'acc' });
  assert.equal(j.auth_mode, 'chatgpt');
  assert.equal(j.tokens.refresh_token, PLACEHOLDER_REFRESH);
  assert.ok(!JSON.stringify(j).includes('REAL'));
  assert.ok(Date.now() - Date.parse(j.last_refresh) < 5000);
});

test('codex args: workspace-write by default, model pinned', () => {
  const a = codexArgs(cfg(), { cwd: '/r', outFile: '/o' });
  assert.ok(a.includes('workspace-write'));
  assert.equal(a[a.indexOf('-m') + 1], 'gpt-6.2-sol');
  assert.ok(codexArgs({ ...cfg(), sandbox: 'danger-full-access' }, { cwd: '/r', outFile: '/o' }).includes('--dangerously-bypass-approvals-and-sandbox'));
});

test('politeness: night window for p2/p3, p1 any time, caps and usage', () => {
  const day = new Date('2026-11-30T17:00:00Z'); // 12:00 NY
  const night = new Date('2026-12-01T05:00:00Z'); // 00:00 NY
  const base = { cfg: cfg(), claimsToday: 0, usage: { pct: 10 }, engineQueue: 0 };
  assert.match(politeBlock({ ...base, task: { severity: 'p2' }, now: day }), /night window/);
  assert.equal(politeBlock({ ...base, task: { severity: 'p1' }, now: day }), null);
  assert.equal(politeBlock({ ...base, task: { severity: 'p3' }, now: night }), null);
  assert.match(politeBlock({ ...base, claimsToday: 4, task: { severity: 'p1' }, now: night }), /daily cap/);
  assert.match(politeBlock({ ...base, usage: { pct: 90 }, task: { severity: 'p1' }, now: night }), /usage/);
  assert.match(politeBlock({ ...base, engineQueue: 99, task: { severity: 'p3' }, now: night }), /engine busy/);
  assert.equal(politeBlock({ ...base, cfg: cfg({ OPS_CODER_ANYTIME: '1' }), task: { severity: 'p3' }, now: day }), null);
});

test('health: only pages healthy at baseline count as regressions', () => {
  assert.deepEqual(regressions({ '/': 200, '/x': 500 }, { '/': 502, '/x': 500 }), ['/']);
  assert.deepEqual(regressions({ '/': 200 }, { '/': 200 }), []);
});

// fixTask with fakes: DRY never commits/pushes; LIVE web regression -> revert + rolled_back; engine -> needs_human.
function fakeRepo(files) {
  const log = [];
  return {
    log, dir: '/tmp/ops-coder-test-repo',
    reset: async () => 'base000', install: async () => [], staged: async () => ({ files, patch: patchFor(files) }),
    applyOnly: async () => log.push('applyOnly'), applyAll: async () => log.push('applyAll'),
    commit: async (m) => { log.push(`commit ${m}`); return 'sha1'; }, push: async () => { log.push('push'); return { ok: true, sha: log.includes('revert') ? 'sha2' : 'sha1' }; },
    rebase: async () => true, git: async () => ({ out: '' }), revert: async () => { log.push('revert'); return 'sha2'; },
  };
}
const task = { key: 't1', title: 'Fix x', detail: 'err', area: 'web', severity: 'p1' };
const okCodex = async () => ({ ok: true, text: 'fixed' });
const okChecks = async (steps) => ({ ok: true, results: steps.map((s) => ({ label: s.label, ok: true, secs: 1, detail: '' })) });

test('fixTask DRY: tests run, diff reported, nothing committed or pushed', async () => {
  const { mkdir } = await import('node:fs/promises');
  await mkdir('/tmp/ops-coder-test/tmp', { recursive: true });
  const repo = fakeRepo([f('src/lib/a.ts', 2, 1), f('src/lib/__tests__/a.test.ts', 10)]);
  const out = await fixTask(task, { cfg: cfg(), repo, codex: okCodex, checks: okChecks, log: {} });
  assert.equal(out.status, 'shipped');
  assert.equal(out.dry, true);
  assert.match(out.note, /DRY RUN/);
  assert.match(out.note, /2 files, \+12 -1/);
  assert.match(out.note, /PASS vitest run/);
  assert.ok(!repo.log.some((l) => l.startsWith('commit') || l === 'push'));
  assert.equal(commitMessage(task), 'ops-coder: Fix x (task t1)');
});

test('fixTask: no test -> needs_human; failing tests -> failed; guard -> needs_human', async () => {
  assert.equal((await fixTask(task, { cfg: cfg(), repo: fakeRepo([f('src/lib/a.ts')]), codex: okCodex, checks: okChecks, log: {} })).status, 'needs_human');
  const bad = async (steps) => ({ ok: false, results: steps.map((s) => ({ label: s.label, ok: false, secs: 1, detail: 'boom' })) });
  assert.equal((await fixTask(task, { cfg: cfg(), repo: fakeRepo([f('src/lib/__tests__/a.test.ts')]), codex: okCodex, checks: bad, log: {} })).status, 'failed');
  assert.equal((await fixTask(task, { cfg: cfg(), repo: fakeRepo([f('prisma/schema.prisma')]), codex: okCodex, checks: okChecks, log: {} })).status, 'needs_human');
});

test('fixTask LIVE: web regression -> revert pushed -> rolled_back; engine -> pushed + needs_human', async () => {
  const live = cfg({ OPS_CODER_DRY: '0' });
  const repo = fakeRepo([f('src/lib/__tests__/a.test.ts')]);
  const deploy = { probe: async () => ({ '/': 200 }), waitForStatus: async () => 'success', health: async () => ({ ok: false, bad: ['/ failed 3/4 probes'] }) };
  const out = await fixTask(task, { cfg: live, repo, codex: okCodex, checks: okChecks, deploy, log: {} });
  assert.equal(out.status, 'rolled_back');
  assert.deepEqual(repo.log.filter((l) => !l.startsWith('apply')), ['commit ops-coder: Fix x (task t1)', 'push', 'revert', 'push']);
  const ok = await fixTask(task, { cfg: live, repo: fakeRepo([f('src/lib/__tests__/a.test.ts')]), codex: okCodex, checks: okChecks, deploy: { ...deploy, health: async () => ({ ok: true, bad: [] }) }, log: {} });
  assert.equal(ok.status, 'shipped');
  assert.equal(ok.commit, 'sha1');
  const eng = await fixTask({ ...task, area: 'engine' }, { cfg: live, repo: fakeRepo([f('engine/test/a.test.ts')]), codex: okCodex, checks: okChecks, log: {} });
  assert.equal(eng.status, 'needs_human');
  assert.match(eng.note, /^pushed sha1, needs Railway deploy/);
});

test('probePages probes pages concurrently and cancels unread response bodies', async () => {
  const { probePages } = await import('../src/deploy.js');
  let inFlight = 0;
  let maxInFlight = 0;
  let cancelled = 0;
  const out = await probePages(
    { siteUrl: 'https://example.test', webPages: ['/', '/pricing', '/free-ads'] },
    async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 15));
      inFlight--;
      return { status: 200, body: { cancel: async () => { cancelled++; } } };
    },
  );
  assert.equal(maxInFlight, 3);
  assert.equal(cancelled, 3);
  assert.deepEqual(out, { '/': 200, '/pricing': 200, '/free-ads': 200 });
});

test('repo auth uses GIT_CONFIG_* env vars and keeps token out of argv; areasFor recognizes komendly-cli', async () => {
  const { authArgs, authEnv, createRepo } = await import('../src/repo.js');
  const { mkdtemp, mkdir, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');

  assert.deepEqual(authArgs('secret-token'), []);
  const env = authEnv('secret-token');
  assert.equal(env.GIT_CONFIG_COUNT, '1');
  assert.equal(env.GIT_CONFIG_KEY_0, 'http.https://github.com/.extraheader');
  assert.ok(env.GIT_CONFIG_VALUE_0.startsWith('AUTHORIZATION: basic '));
  assert.ok(!env.GIT_CONFIG_VALUE_0.includes('secret-token'));

  assert.deepEqual(areasFor(['packages/komendly-cli/src/files.ts'], 'packages/komendly-cli'), ['packages/komendly-cli']);
  assert.deepEqual(areasFor(['packages/komendly-cli/src/files.ts'], 'web'), ['web', 'packages/komendly-cli']);
  assert.deepEqual(planChecks(['packages/komendly-cli/src/files.ts'], ['packages/komendly-cli']).map((s) => [s.cmd, ...s.args, s.cwd]), [
    ['npm', 'run', 'typecheck', 'packages/komendly-cli'],
    ['npm', 'run', 'build', 'packages/komendly-cli'],
    ['npm', 'test', 'packages/komendly-cli'],
  ]);

  // Verify install() hashes prisma/schema.prisma for prisma packages, not blog-engine.
  const tmp = await mkdtemp(path.join(tmpdir(), 'ops-repo-test-'));
  try {
    const repoDir = path.join(tmp, 'repo');
    await mkdir(path.join(repoDir, 'prisma'), { recursive: true });
    await mkdir(path.join(repoDir, 'blog-engine', 'node_modules'), { recursive: true });
    await writeFile(path.join(repoDir, 'blog-engine', 'package.json'), JSON.stringify({ name: 'blog-engine', dependencies: { pg: '^8.0.0' } }));
    await writeFile(path.join(repoDir, 'blog-engine', 'package-lock.json'), '{"name":"blog-engine"}');
    await writeFile(path.join(repoDir, 'prisma', 'schema.prisma'), 'model A { id String @id }');
    let installs = 0;
    const runner = async (cmd) => {
      if (cmd === 'npm') installs++;
      return { code: 0, stdout: '', stderr: '' };
    };
    const repo = createRepo({ cfg: cfg({ OPS_CODER_DATA: tmp }), env: { GITHUB_TOKEN: 'tok' }, runner });
    await repo.install(['blog-engine']);
    assert.equal(installs, 1);
    await writeFile(path.join(repoDir, 'prisma', 'schema.prisma'), 'model A { id String @id }\nmodel B { id String @id }');
    await repo.install(['blog-engine']);
    assert.equal(installs, 1, 'unrelated schema change should not reinstall blog-engine');
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

