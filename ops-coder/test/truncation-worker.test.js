import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../src/exec.js';
import { createRepo } from '../src/repo.js';
import { runCodex } from '../src/codex.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

test('exec run flags truncated stdout and tailOnOverflow preserves trailing complete JSONL lines', async () => {
  const script = "for (let i = 0; i < 40; i++) console.log(JSON.stringify({ i, pad: 'x'.repeat(20) })); console.log(JSON.stringify({ type: 'turn.failed', error: 'rate_limit' }));";
  const prefix = await run(process.execPath, ['-e', script], { maxOut: 200 });
  assert.equal(prefix.truncated, true);
  assert.ok(!prefix.stdout.includes('turn.failed'));

  const tail = await run(process.execPath, ['-e', script], { maxOut: 200, tailOnOverflow: true });
  assert.equal(tail.truncated, true);
  assert.ok(tail.stdout.includes('"turn.failed"'));
  const lines = tail.stdout.trim().split('\n');
  for (const l of lines) assert.doesNotThrow(() => JSON.parse(l));
});

test('repo.staged throws when diff output is truncated instead of returning a corrupt patch', async () => {
  const repo = createRepo({
    cfg: { dataDir: '/tmp/nonexistent-ops-repo-test', runUid: 1000, runGid: 1000, gitName: 't', gitEmail: 't@t' },
    env: {},
    runner: async (_cmd, args) => {
      if (args.includes('--binary')) {
        assert.ok(args.includes('core.quotePath=false'));
        return { code: 0, stdout: 'diff --git a/x b/x\n', stderr: '', timedOut: false, truncated: true };
      }
      return { code: 0, stdout: '', stderr: '', timedOut: false, truncated: false };
    },
  });
  await assert.rejects(() => repo.staged(), /exceeded 64 MB limit/);
});

test('runCodex enables tailOnOverflow for spawnRun', async () => {
  const tmp = await mkdtemp(path.join(tmpdir(), 'ops-codex-tail-'));
  try {
    let seenOpts = null;
    const res = await runCodex('hi', {
      cfg: { dataDir: tmp, codexTimeoutMs: 1000, model: 'test' },
      cwd: tmp,
      tmpParent: tmp,
      creds: { accountId: 'a', idToken: 'i', accessToken: 't', refreshToken: 'r', lastRefresh: new Date().toISOString() },
      spawnRun: async (_cmd, _args, opts) => {
        seenOpts = opts;
        return { code: 1, stdout: '{"type":"error","error":"boom"}\n', stderr: '', timedOut: false, truncated: true };
      },
    });
    assert.equal(seenOpts?.tailOnOverflow, true);
    assert.equal(res.ok, false);
    assert.match(res.error, /boom/);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});
