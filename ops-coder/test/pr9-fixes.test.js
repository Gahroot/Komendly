import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fixTask } from '../src/fix.js';

describe('PR E ops-coder fix.js reliability', () => {
  it('scopes repro checks to testPaths areas and re-runs checks after rebase before second push', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'ops-coder-pr9-'));
    await mkdir(path.join(dataDir, 'tmp'), { recursive: true });
    try {
      const checkCalls = [];
      let pushCount = 0;
      let rebased = false;
      const repo = {
        dir: dataDir,
        reset: async () => 'abc1234',
        install: async () => {},
        staged: async () => ({
          files: [
            { status: 'M', path: 'src/lib/app.ts', add: 2, del: 1 },
            { status: 'M', path: 'engine/test/repro.test.ts', add: 5, del: 0 },
          ],
          patch: 'diff --git a/src/lib/app.ts b/src/lib/app.ts\n',
        }),
        applyOnly: async () => {},
        applyAll: async () => {},
        commit: async () => 'sha1',
        rebase: async () => { rebased = true; return true; },
        push: async () => {
          pushCount++;
          return pushCount === 1 ? { ok: false, behind: true } : { ok: true, sha: 'sha2' };
        },
        git: async () => ({ code: 0, stdout: '', stderr: '' }),
        revert: async () => {},
      };
      const out = await fixTask(
        { key: 't1', title: 'fix bug', detail: 'd', area: 'web', severity: 'p2' },
        {
          cfg: { dataDir, dry: false, maxFiles: 10, maxLines: 500, webWindowMin: 1, vercelTimeoutMs: 1000, sandbox: 'none' },
          repo,
          creds: {},
          log: { info: () => {} },
          codex: async () => ({ ok: true, text: 'done' }),
          checks: async (steps) => {
            checkCalls.push(steps.map((s) => s.area));
            // 1st call = repro (fails as expected), 2nd = full check (passes), 3rd = post-rebase (fails!)
            if (checkCalls.length === 1) return { ok: false, results: [] };
            if (checkCalls.length === 2) return { ok: true, results: [{ label: 'ok', ok: true, detail: '' }] };
            return { ok: false, results: [{ label: 'rebased', ok: false, detail: 'boom' }] };
          },
          deploy: { probe: async () => ({}) },
        },
      );
      assert.equal(rebased, true);
      assert.equal(pushCount, 1);
      assert.equal(out.status, 'failed');
      assert.match(out.note, /after rebasing/i);
      // Repro check should only run engine suite (testPaths only has engine/test/repro.test.ts), not web.
      assert.deepEqual(checkCalls[0], ['engine']);
      assert.equal(checkCalls.length, 3);
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});
