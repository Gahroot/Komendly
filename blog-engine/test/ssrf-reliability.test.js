import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAcceptableUrl } from '../src/sources.js';
import { serializePost, parsePost } from '../src/frontmatter.js';
import { reviseFromFeedback } from '../src/jobs/draft.js';
import { run as runOptimize } from '../src/jobs/optimize.js';

test('isAcceptableUrl blocks trailing-dot internal hosts, wildcard loopback DNS, and non-443 ports', () => {
  for (const bad of [
    'https://localhost./foo',
    'https://metadata.google.internal./computeMetadata/v1/',
    'https://127.0.0.1.nip.io/secret',
    'https://10.0.0.1.sslip.io/',
    'https://lvh.me/',
    'https://example.net:5432/db',
  ]) {
    assert.equal(isAcceptableUrl(bad), false, `expected blocked: ${bad}`);
  }
  assert.equal(isAcceptableUrl('https://www.ftc.gov/business-guidance'), true);
  assert.equal(isAcceptableUrl('https://www.ftc.gov:443/business-guidance'), true);
});

test('reviseFromFeedback preserves post.video frontmatter', async () => {
  const post = {
    title: 'Guide',
    slug: 'guide',
    description: 'Short description for guide.',
    date: '2026-12-01',
    updated: '2026-12-01',
    type: 'guide',
    cta: 'ads',
    primary_keyword: 'guide',
    video: '/blog/guide/demo.mp4',
    answer: 'Answer text.',
    body: 'Body text.',
    sources: [],
    claims: [],
    faq: [],
  };
  const next = await reviseFromFeedback({
    env: {},
    db: null,
    post,
    knowledge: {},
    completeImpl: async () => ({
      title: 'Guide',
      slug: 'guide',
      description: 'Short description for guide.',
      type: 'guide',
      cta: 'ads',
      primary_keyword: 'guide',
      answer: 'Updated answer.',
      body: 'Updated body.',
      sources: [],
      claims: [],
      faq: [],
    }),
  });
  assert.equal(next.video, '/blog/guide/demo.mp4');
  assert.equal(parsePost(serializePost(next)).video, '/blog/guide/demo.mp4');
});

test('optimize does not mark suggestion used when openPostPr skips with no changes', async () => {
  const queries = [];
  const db = {
    query: async (sql) => {
      queries.push(sql);
      if (sql.includes('FROM metrics_daily') && sql.includes('GROUP BY page')) {
        return { rows: [{ page: 'https://komendly.com/blog/test-post', impressions: 200, clicks: 1, position: 8 }] };
      }
      if (sql.includes('FROM posts')) return { rows: [] };
      if (sql.includes('FROM optimize_suggestions')) return { rows: [{ id: 42, suggestion: { title: 'Better', description: 'Better desc' } }] };
      if (sql.includes('GROUP BY query')) return { rows: [] };
      return { rows: [] };
    },
  };
  const md = '---\ntitle: "Test"\nslug: test-post\ndescription: "Desc"\ndate: 2026-12-01\npublished: true\n---\n\nBody.\n';
  const res = await runOptimize({
    db,
    env: { LLM_PROVIDER_ORDER: 'codex', GITHUB_TOKEN: 't', GITHUB_REPO: 'o/r', AUTO_PUBLISH: 'false' },
    deps: {
      gh: async () => ({ content: Buffer.from(md).toString('base64') }),
      openPr: async () => ({ skipped: 'no changes' }),
    },
  });
  assert.equal(res.skipped, 'no changes');
  assert.ok(!queries.some((q) => q.includes('UPDATE optimize_suggestions SET used = true')));
});
