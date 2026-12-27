import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MIGRATIONS } from '../src/db.js';
import { dropSources } from '../src/frontmatter.js';

describe('PR E blog-engine fixes', () => {
  it('dropSources strips dropped citations from key_takeaways as well as body/answer/faq', () => {
    const post = {
      body: 'Body claim [^1] and [^2].',
      answer: 'Answer [^1].',
      key_takeaways: ['Takeaway one [^1].', 'Takeaway two [^2].'],
      faq: [{ q: 'Q?', a: 'A [^1] [^2].' }],
      sources: [{ id: 1, title: 'S1' }, { id: 2, title: 'S2' }],
      claims: [{ text: 'C1', source: '1' }, { text: 'C2', source: '2' }],
    };
    const cleaned = dropSources(post, [1]);
    assert.equal(cleaned.body, 'Body claim  and [^2].');
    assert.equal(cleaned.answer, 'Answer .');
    assert.deepEqual(cleaned.key_takeaways, ['Takeaway one .', 'Takeaway two [^2].']);
    assert.equal(cleaned.faq[0].a, 'A  [^2].');
    assert.deepEqual(cleaned.sources.map((s) => s.id), [2]);
    assert.equal(cleaned.claims[0].source, '');
    assert.equal(cleaned.claims[1].source, '2');
  });

  it('appends job_runs_job_started index migration at the end of MIGRATIONS', () => {
    assert.match(MIGRATIONS.at(-1), /CREATE INDEX IF NOT EXISTS job_runs_job_started ON job_runs \(job, started_at DESC\)/);
  });
});
