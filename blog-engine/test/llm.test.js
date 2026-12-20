import test from 'node:test';
import assert from 'node:assert/strict';
import { extractJson } from '../src/llm.js';
import { zonedParts } from '../src/scheduler.js';

test('extractJson skips prose brackets that broke draft runs (Issue #30)', () => {
  assert.deepEqual(
    extractJson('[Name]\nOwner: Jane\n\n{"title":"Guide","slug":"guide"}'),
    { title: 'Guide', slug: 'guide' },
  );
  assert.deepEqual(
    extractJson('[observed fact] note\n[Campaign name] draft\n{"verdicts":[{"index":0,"verdict":"supported"}]}'),
    { verdicts: [{ index: 0, verdict: 'supported' }] },
  );
  assert.deepEqual(
    extractJson('Unclosed [bracket before {"ok":true,"note":"keep } and ] and ,}"}'),
    { ok: true, note: 'keep } and ] and ,}' },
  );
});

test('extractJson prefers json fences and repairs trailing commas', () => {
  const text = 'Example:\n```txt\n[not json]\n```\n```json\n{\n  "title": "Hi",\n  "tags": ["a", "b",],\n}\n```';
  assert.deepEqual(extractJson(text), { title: 'Hi', tags: ['a', 'b'] });
  assert.deepEqual(extractJson('[{"a":1},{"b":2}]'), [{ a: 1 }, { b: 2 }]);
  assert.throws(() => extractJson('plain text without json'), (e) => e.message === 'LLM did not return JSON' && e.maxAttempts === 2);
});

test('zonedParts caches formatter and preserves DST/boundary results', () => {
  assert.deepEqual(zonedParts(new Date('2026-11-07T07:00:00Z')), { dow: 6, hour: 2 }); // EST
  assert.deepEqual(zonedParts(new Date('2026-07-15T16:00:00Z')), { dow: 3, hour: 12 }); // EDT
  assert.deepEqual(zonedParts(new Date('2026-11-01T05:30:00Z')), { dow: 0, hour: 1 }); // before fall back
  assert.deepEqual(zonedParts(new Date('2026-11-01T06:30:00Z')), { dow: 0, hour: 1 }); // after fall back
  assert.deepEqual(zonedParts(new Date('2026-03-08T07:30:00Z')), { dow: 0, hour: 3 }); // spring forward
  assert.deepEqual(zonedParts(new Date('2026-12-20T05:00:00Z'), 'America/Los_Angeles'), { dow: 6, hour: 21 });
});
