import test from 'node:test';
import assert from 'node:assert/strict';
import { createScheduler } from '../src/scheduler.js';
import { listMainPosts, _clearPostBlobCache } from '../src/github.js';
import { googleToken, _resetGoogleTokenCache } from '../src/gsc.js';
import { seedTopics } from '../src/seed.js';
import { memDb } from './helpers.js';
import crypto from 'node:crypto';

test('scheduler.start prevents overlapping ticks', async () => {
  const db = await memDb();
  let inFlight = 0;
  let maxInFlight = 0;
  let calls = 0;
  const s = createScheduler({
    db,
    now: () => new Date('2026-12-23T15:00:00Z'),
    jobs: {
      slow: {
        schedule: { hourly: true },
        run: async () => {
          calls++;
          inFlight++;
          maxInFlight = Math.max(maxInFlight, inFlight);
          await new Promise((r) => setTimeout(r, 60));
          inFlight--;
          return { ok: true };
        }
      }
    },
    log: { log() {}, error() {} }
  });
  await s.start(15);
  await new Promise((r) => setTimeout(r, 90));
  s.stop();
  assert.equal(maxInFlight, 1);
  assert.equal(calls, 1);
});

test('listMainPosts reuses unchanged file content by git blob SHA', async () => {
  _clearPostBlobCache();
  let bodyFetches = 0;
  const ghImpl = async (_method, route) => {
    if (route.includes('?ref=main') && !route.includes('/a.md') && !route.includes('/b.md')) {
      return [
        { name: 'a.md', sha: 'sha-a-1' },
        { name: 'b.md', sha: 'sha-b-1' }
      ];
    }
    bodyFetches++;
    return { content: Buffer.from(`# ${route}`).toString('base64') };
  };
  const first = await listMainPosts({ GITHUB_REPO: 'test/repo', GITHUB_TOKEN: 't' }, ghImpl);
  assert.equal(first.length, 2);
  assert.equal(bodyFetches, 2);
  const second = await listMainPosts({ GITHUB_REPO: 'test/repo', GITHUB_TOKEN: 't' }, ghImpl);
  assert.equal(second.length, 2);
  assert.equal(bodyFetches, 2, 'cached by blob SHA');
  assert.deepEqual(second, first);
  _clearPostBlobCache();
});

test('googleToken deduplicates concurrent token exchanges and passes a timeout signal', async () => {
  _resetGoogleTokenCache();
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const env = {
    GSC_SERVICE_ACCOUNT_JSON: JSON.stringify({
      client_email: 'bot@example.iam.gserviceaccount.com',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' })
    })
  };
  const origFetch = globalThis.fetch;
  let calls = 0;
  let sawSignal = false;
  globalThis.fetch = async (_url, init) => {
    calls++;
    sawSignal = Boolean(init?.signal);
    await new Promise((r) => setTimeout(r, 25));
    return new Response(JSON.stringify({ access_token: 'tok-1', expires_in: 3600 }), { status: 200 });
  };
  try {
    const [a, b, c] = await Promise.all([googleToken(env), googleToken(env), googleToken(env)]);
    assert.equal(a, 'tok-1');
    assert.equal(b, 'tok-1');
    assert.equal(c, 'tok-1');
    assert.equal(calls, 1);
    assert.equal(sawSignal, true);
  } finally {
    globalThis.fetch = origFetch;
    _resetGoogleTokenCache();
  }
});

test('seedTopics prefetches existing slugs in a single SELECT instead of per-topic SELECT 1', async () => {
  const queries = [];
  const existing = new Set();
  const db = {
    async query(sql, params) {
      queries.push({ sql, params });
      if (sql.startsWith('SELECT slug FROM topics')) {
        return { rows: params.filter((s) => existing.has(s)).map((slug) => ({ slug })) };
      }
      existing.add(params[0]);
      return { rows: [{ id: 1 }] };
    }
  };
  const added1 = await seedTopics(db, [
    { primary_keyword: 'meta ads test', slug: 'meta-ads-test' },
    { primary_keyword: 'meta ads two', slug: 'meta-ads-two' }
  ]);
  const added2 = await seedTopics(db, [
    { primary_keyword: 'meta ads test', slug: 'meta-ads-test' },
    { primary_keyword: 'meta ads two', slug: 'meta-ads-two' }
  ]);
  assert.equal(added1, 2);
  assert.equal(added2, 0);
  assert.equal(queries.filter((q) => q.sql.startsWith('SELECT')).length, 2);
  assert.equal(queries.filter((q) => q.sql.startsWith('INSERT')).length, 2);
});
