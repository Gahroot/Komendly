import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SERVICE_DIRS, sharedPaths } from '../src/checks.js';

describe('PR E ops-coder checks', () => {
  it('SERVICE_DIRS includes extension and zapier packages', () => {
    assert.ok(SERVICE_DIRS.includes('packages/komendly-extension'));
    assert.ok(SERVICE_DIRS.includes('packages/komendly-zapier'));
  });

  it('sharedPaths parses multi-source COPY lines, flags, engine/src, docs/ops, and public/brand', () => {
    const dockerfile = [
      'FROM node:22-slim',
      'COPY prisma/schema.prisma prisma/schema.prisma',
      'COPY --chown=app:app src/lib/ads/a.ts src/lib/ads/b.ts src/lib/ads/',
      'COPY engine/src/providers/ engine/src/providers/',
      'COPY docs/ops/fixed-costs.json docs/ops/obligations.json docs/ops/',
      'COPY public/brand/ public/brand/',
      'COPY kly/ ./',
    ].join('\n');
    assert.deepEqual(sharedPaths(dockerfile), [
      'src/lib/ads/a.ts',
      'src/lib/ads/b.ts',
      'engine/src/providers/',
      'docs/ops/fixed-costs.json',
      'docs/ops/obligations.json',
      'public/brand/',
    ]);
  });
});
