import { describe, expect, it } from 'vitest';
import { parseBrief } from '../contracts';
import { rehearse, type RehearsalInput } from '../rehearsal';

const question = (at: string, message = 'Can I switch plans later?') => ({ at, message });
const settings: RehearsalInput = {
  history: [question('2026-06-01T12:00:00Z')],
  brief: parseBrief({ businessName: 'Komendly', businessType: 'professional_service' }),
  cap: 1,
  quietHours: null,
};
const quiet = { start: '21:00', end: '08:00', timezone: 'America/New_York' };

describe('rehearse', () => {
  it('replays oldest first, includes exactly 24 hours and releases a slot just after that', () => {
    const history = [
      question('2026-06-02T23:50:00.001Z'), question('2026-06-02T23:50:00Z'),
      question('2026-06-02T00:05:00Z'), question('2026-06-01T23:50:00Z'),
    ];
    const copy = structuredClone(history);
    const result = rehearse({ ...settings, history });
    expect(history).toEqual(copy);
    expect(result.rows.map(row => row.at)).toEqual(history.map(q => q.at));
    expect(result.rows.map(row => row.after.usedBefore)).toEqual([0, 1, 1, 0]);
    expect(result.draft).toEqual({ eligible: 2, handoffs: 0, blocked: 2, quietHandoffs: 0, limitBlocks: 2 });
    expect(result.basic.eligible).toBe(4);
    expect(result.rows[1].added).toEqual(['daily send limit reached']);
    expect(result.changed).toBe(2);
  });

  it('uses local quiet hours across DST, includes start, excludes end and only counts eligible replies', () => {
    const history = [
      question('2026-03-08T12:00:00Z'), // 08:00 EDT
      question('2026-03-08T11:59:00Z'),
      question('2026-03-07T21:00:00-05:00'), // 21:00 EST
    ];
    const result = rehearse({ ...settings, history, quietHours: quiet });
    expect(result.rows.map(row => row.after.decision)).toEqual(['allow', 'needs_approval', 'needs_approval']);
    expect(result.draft.quietHandoffs).toBe(2);
    expect(result.basic.eligible).toBe(3);
    expect(result.rows[0].after.usedBefore).toBe(0);
  });

  it('preserves hard-stop precedence even for an urgent question in quiet hours', () => {
    const history = [question('2026-06-02T04:00:00Z', 'Urgent, I need help'), ...settings.history];
    const result = rehearse({ ...settings, history, quietHours: quiet });
    expect(result.rows[0].removed).toEqual(['Sounds urgent']);
    expect(result.rows[0].after.reasons).toEqual(['daily send limit reached']);
    expect(result.draft.quietHandoffs).toBe(0);
  });

  it('shows changed reasons even when both scenarios hand off with identical wording', () => {
    const history = [question('2026-06-01T12:00:00Z', 'How much does the annual plan cost?')];
    const brief = { ...settings.brief, handoffTopics: ['annual'] };
    const result = rehearse({ ...settings, history, brief });
    expect(result.draft.handoffs).toBe(1);
    expect(result.basic.handoffs).toBe(1);
    expect(result.rows[0]).toMatchObject({ changed: true, wordingChanged: false,
      added: ['Mentions "annual"'], removed: ['Asks for a price'] });
  });

  it('uses the brief template and checks the example against the real message rules', () => {
    const brief = { ...settings.brief, signature: 'Sam at Komendly', responsePromise: 'We charge $20' };
    const [row] = rehearse({ ...settings, brief }).rows;
    expect(row.after.text).toContain(brief.signature);
    expect(row.before.text).not.toContain(brief.signature);
    expect(row.wordingChanged).toBe(true);
    expect(row.added).toEqual(['mentions a price']);
    expect(row.after.decision).toBe('needs_approval');
  });

  it('separates wording changes from routing and projects only the redacted inputs', () => {
    const history = [{ ...settings.history[0], paid: true, feedback: 'answered' }];
    const result = rehearse({ ...settings, history, brief: { ...settings.brief, signature: 'Team Komendly' } });
    expect(result.rows[0]).toMatchObject({ changed: true, wordingChanged: true, added: [], removed: [] });
    expect(result.rows[0]).not.toHaveProperty('paid');
    expect(result.rows[0]).not.toHaveProperty('feedback');
    expect(JSON.stringify(result)).not.toContain('@example.invalid');
    expect(result.basic).toEqual(result.draft);
  });

  it('uses a deterministic labelled sample only without history, including limit and handoff cases', () => {
    const input = { ...settings, cap: 5, history: [] };
    const sample = rehearse(input);
    expect(sample.isSample).toBe(true);
    expect(sample.draft.eligible).toBeGreaterThan(0);
    expect(sample.draft.limitBlocks).toBeGreaterThan(0);
    expect(sample.draft.handoffs).toBeGreaterThan(0);
    expect(sample.changed).toBe(0);
    expect(rehearse(input)).toEqual(sample);
    expect(rehearse({ ...settings, history: [question('not an instant')] })).toMatchObject({ rows: [], skipped: 1, isSample: false });
  });

  it('skips invalid, timezone-less, blank and out-of-window events without spending slots', () => {
    const history = [...settings.history, question('2026-01-01T00:00:00Z'), question('2026-06-01T11:00:00'),
      question('2026-06-01T11:30:00Z', ' '), question('2026-02-30T00:00:00Z')];
    const result = rehearse({ ...settings, history });
    expect(result.skipped).toBe(4);
    expect(result.rows).toHaveLength(1);
    expect(result.draft.eligible).toBe(1);
  });

  it('does not simulate an invalid pilot limit or timezone as if it were valid', () => {
    for (const cap of [0, 1.5, 6, NaN]) expect(rehearse({ ...settings, cap }).error).toBeTruthy();
    const result = rehearse({ ...settings, quietHours: { ...quiet, timezone: 'Missing/Zone' } });
    expect(result.error).toBeTruthy();
    expect(result.rows).toEqual([]);
  });
});
