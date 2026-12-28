import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../src/api.js';
import { isAcceptableUrl, verifyUrl } from '../src/sources.js';
import { fetchSourceText } from '../src/jobs/gate.js';
import { createScheduler } from '../src/scheduler.js';
import { memDb } from './helpers.js';

test('api handler returns 400 on malformed request URL', async () => {
  const handle = createHandler({ db: null, adminToken: 'secret' });
  let code = 0;
  let body = '';
  const res = {
    writeHead(c) { code = c; },
    end(b) { body = b; },
  };
  await handle({ url: 'http://[::1', method: 'GET', headers: {} }, res);
  assert.equal(code, 400);
  assert.deepEqual(JSON.parse(body), { error: 'bad_request' });
});

test('isAcceptableUrl blocks IPv6 literals, credentials, and internal domains; verifyUrl checks redirects', async () => {
  assert.equal(isAcceptableUrl('https://[::1]/a'), false);
  assert.equal(isAcceptableUrl('https://[fe80::1]/a'), false);
  assert.equal(isAcceptableUrl('https://user:pass@example.net/a'), false);
  assert.equal(isAcceptableUrl('https://service.railway.internal/a'), false);
  assert.equal(isAcceptableUrl('https://metadata.google.internal/a'), false);
  assert.equal(isAcceptableUrl('https://reputable.net/guide'), true);

  let cancelled = 0;
  const r = await verifyUrl('https://reputable.net/start', {
    fetchImpl: async () => ({
      status: 302,
      headers: { get: (k) => (k.toLowerCase() === 'location' ? 'https://[::1]/admin' : null) },
      body: { cancel: async () => { cancelled++; } },
    }),
  });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'invalid_or_blocked_host');
  assert.equal(cancelled, 1);
});

test('fetchSourceText rejects non-text content-types and caps streamed reads at 1 MB', async () => {
  let pdfCancelled = false;
  const pdf = await fetchSourceText('https://reputable.net/doc.pdf', async () => ({
    status: 200,
    headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'application/pdf' : null) },
    body: { cancel: async () => { pdfCancelled = true; } },
  }));
  assert.equal(pdf, null);
  assert.equal(pdfCancelled, true);

  let streamCancelled = false;
  const stream = new ReadableStream({
    pull(ctrl) {
      ctrl.enqueue(new Uint8Array(400_000).fill(97));
    },
    cancel() {
      streamCancelled = true;
    },
  });
  const text = await fetchSourceText('https://reputable.net/huge.html', async () => new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  }));
  assert.ok(text && text.length >= 40);
  assert.equal(streamCancelled, true);
});

test('scheduler.stop() waits for active job before resolving', async () => {
  const db = await memDb();
  let release;
  let finished = false;
  const gate = new Promise((r) => { release = r; });
  const sched = createScheduler({
    db,
    jobs: {
      slow: {
        schedule: { hourly: true },
        run: async () => {
          await gate;
          finished = true;
          return { ok: true };
        },
      },
    },
  });
  assert.equal(sched.trigger('slow'), true);
  const stopPromise = sched.stop();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(finished, false);
  release();
  await stopPromise;
  assert.equal(finished, true);
});
