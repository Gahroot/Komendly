import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fixTask } from '../src/fix.js';
import { loadConfig } from '../src/config.js';
import { createCodexAuth, encryptToken } from '../src/codex-auth.js';

describe('PR E ops-coder reliability', () => {
  it('cleans up temporary patchFile even when checks fail', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'ops-coder-pr7-'));
    const tmpDir = path.join(dataDir, 'tmp');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(tmpDir, { recursive: true });
    try {
      const repo = {
        dir: dataDir,
        async reset() { return 'abcdef1234567'; },
        async staged() {
          return {
            files: [
              { path: 'src/lib/a.ts', add: 1, del: 1, binary: false, status: 'M' },
              { path: 'src/lib/__tests__/a.test.ts', add: 1, del: 0, binary: false, status: 'M' },
            ],
            patch: 'diff --git a/src/lib/a.ts b/src/lib/a.ts\n',
          };
        },
        async install() {},
        async applyOnly() {},
        async applyAll() {},
      };
      const out = await fixTask(
        { key: 't1', title: 'bug', area: 'web', severity: 'p2', detail: 'e' },
        {
          cfg: { ...loadConfig({ OPS_CODER_DRY: '1' }), dataDir },
          repo,
          creds: { accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 60_000 },
          sandbox: { mode: 'none' },
          codex: async () => ({ ok: true, text: 'done' }),
          checks: async () => ({ ok: false, results: [{ label: 'test', ok: false, secs: 1, detail: 'fail' }] }),
          log: {},
        },
      );
      assert.equal(out.status, 'failed');
      assert.deepEqual(await readdir(tmpDir), []);
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it('rejects malformed Codex token refresh payload without overwriting DB row', async () => {
    const key = Buffer.alloc(32, 7);
    const row = {
      accessToken: encryptToken('old', key),
      refreshToken: encryptToken('old-r', key),
      expiresAt: '1',
      accountId: 'acc_1',
    };
    let wrote = false;
    const client = {
      async query(sql) {
        if (sql.includes('SELECT "accessToken"')) return { rows: [row] };
        if (sql.includes('INSERT') || sql.includes('UPDATE')) wrote = true;
        return { rows: [] };
      },
      release() {},
    };
    const pool = {
      async query(sql) {
        if (sql.includes('SELECT "accessToken"')) return { rows: [row] };
        return { rows: [] };
      },
      async connect() { return client; },
    };
    const auth = createCodexAuth({
      pool,
      env: { ADS_TOKEN_KEY: key.toString('base64') },
      fetchImpl: async () => new Response(JSON.stringify({ access_token: 'only-access' }), { status: 200 }),
    });
    await assert.rejects(() => auth.lease(60_000), /invalid payload/);
    assert.equal(wrote, false);
  });
});
