import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { run as gateRun } from '../src/jobs/gate.js';
import { extractJson } from '../src/llm.js';

describe('PR E blog-engine reliability and efficiency', () => {
  it('checkTracked skips rejected/closed rows, marks closed unmerged PRs closed, and isolates errors', async () => {
    const queries = [];
    const db = {
      async query(sql, params) {
        queries.push({ sql, params });
        if (sql.includes('FROM posts WHERE status NOT IN')) {
          return {
            rows: [
              { slug: 'closed-one', pr_number: 10 },
              { slug: 'error-one', pr_number: 11 },
              { slug: 'merged-one', pr_number: 12 },
            ],
          };
        }
        return { rows: [] };
      },
    };
    const gh = async (_method, route) => {
      if (route.includes('pulls?state=open')) return [];
      if (route.endsWith('/pulls/10')) return { state: 'closed', merged_at: null };
      if (route.endsWith('/pulls/11')) throw new Error('github 502');
      if (route.endsWith('/pulls/12')) return { state: 'closed', merged_at: '2026-12-20T00:00:00Z' };
      return null;
    };
    await assert.rejects(
      gateRun({ db, env: { GITHUB_TOKEN: 'tok', GITHUB_REPO: 'Gahroot/Komendly' }, deps: { gh } }),
      /PR #11 \(error-one\): github 502/,
    );
    assert.ok(queries.some((q) => q.sql.includes("status = 'closed'") && q.params?.[0] === 'closed-one'));
    assert.ok(queries.some((q) => q.sql.includes("status = 'published'") && q.params?.[0] === 'merged-one'));
  });

  it('extractJson returns quickly on brace-heavy prose without quadratic blowup', () => {
    const noise = '{'.repeat(5000);
    const t0 = Date.now();
    assert.throws(() => extractJson(noise));
    assert.ok(Date.now() - t0 < 500, 'extractJson should abort unbalanced scanning promptly');
  });
});
