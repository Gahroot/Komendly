'use client';

import { useId, useMemo, useState } from 'react';
import { PILOT_DAILY_LIMIT, type Brief, type QuietHours } from '@/lib/owner-growth/contracts';
import { rehearse, type RehearsalPreview, type RehearsalResult } from '@/lib/owner-growth/rehearsal';

const focus = 'scroll-mt-24 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
const action = `${focus} min-h-11 px-3 font-medium text-primary hover:underline disabled:text-muted-foreground disabled:no-underline`;
const labels = { allow: 'Eligible', needs_approval: 'Handoff', deny: 'Blocked' };
const pageSize = 5;

type ReplayRow = RehearsalResult['rows'][number];

function Preview({ title, reply, cap }: { title: string; reply: RehearsalPreview; cap: number }) {
  return (
    <section className="min-w-0 space-y-2">
      <h4 className="font-semibold">{title}: {labels[reply.decision]}</h4>
      <p className="text-muted-foreground">{reply.usedBefore} of {cap} slots used in the previous 24 hours</p>
      <div className="rounded-xl bg-[var(--paper)] p-4 leading-relaxed text-[var(--paper-ink)]">
        <p className="border-b border-[var(--paper-rule)] pb-2 font-semibold">{reply.subject}</p>
        <p className="mt-3 whitespace-pre-wrap">{reply.text}</p>
      </div>
    </section>
  );
}

function Comparison({ row, cap }: { row: ReplayRow; cap: number }) {
  const common = row.after.reasons.filter(reason => row.before.reasons.includes(reason));
  return (
    <div className="space-y-3 pb-5">
      <div className="border-l-2 border-primary pl-3 leading-relaxed">
        {common.length > 0 && <p>Both rules: {common.join('; ')}</p>}
        {row.added.length > 0 && <p>Only in your draft: {row.added.join('; ')}</p>}
        {row.removed.length > 0 && <p>Only in the basic rule: {row.removed.join('; ')}</p>}
        <p>{row.wordingChanged ? 'The reply wording changed.' : 'Same reply wording.'}</p>
      </div>
      <div className="grid gap-4 @[36rem]:grid-cols-2">
        <Preview title="Basic rule" reply={row.before} cap={PILOT_DAILY_LIMIT} />
        <Preview title="Your draft" reply={row.after} cap={cap} />
      </div>
    </div>
  );
}

function changeLabel({ before, after, changed, added, removed }: ReplayRow) {
  const outcome = labels[after.decision];
  if (!changed) return `${outcome} (unchanged)`;
  if (before.decision !== after.decision) return `${labels[before.decision]} to ${outcome.toLowerCase()}`;
  return `${outcome} (${added.length || removed.length ? 'reason changed' : 'wording changed'})`;
}

function Questions({ result, cap, zone }: { result: RehearsalResult; cap: number; zone: string }) {
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(0);
  const rows = result.rows.filter(row => filter === 'all' || (filter === 'changed' ? row.changed : row.after.decision === filter));
  const start = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
  const offset = start * pageSize;
  const time = new Intl.DateTimeFormat('en-US', { timeZone: zone, dateStyle: 'medium', timeStyle: 'short' });
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex flex-wrap items-center gap-2 font-medium">
          Show
          <select className={`${focus} min-h-11 max-w-full border border-muted-foreground bg-background px-2 text-foreground`}
            value={filter} onChange={event => { setFilter(event.target.value); setPage(0); }}>
            <option value="all">All questions ({result.rows.length})</option>
            <option value="changed">Changed ({result.changed})</option>
            <option value="needs_approval">Handoffs ({result.draft.handoffs})</option>
            <option value="deny">Blocked ({result.draft.blocked})</option>
            <option value="allow">Eligible ({result.draft.eligible})</option>
          </select>
        </label>
        <div className="flex flex-wrap items-center gap-1">
          <span role="status" className="tabular-nums text-muted-foreground">
            {rows.length ? `${offset + 1}–${Math.min(offset + pageSize, rows.length)} of ${rows.length}` : 'No matching questions.'}
          </span>
          {rows.length > pageSize && <>
            <button className={action} type="button" disabled={!start} onClick={() => setPage(start - 1)}>Previous</button>
            <button className={action} type="button" disabled={offset + pageSize >= rows.length} onClick={() => setPage(start + 1)}>Next</button>
          </>}
        </div>
      </div>
      {rows.slice(offset, offset + pageSize).map((row, index) => (
        <details key={`${filter}-${row.at}-${offset + index}`} open={index === 0} className="border-t border-border">
          <summary className={`${focus} min-h-11 cursor-pointer py-3 marker:text-primary hover:text-primary`}>
            <time dateTime={row.at} className="text-muted-foreground">{time.format(Date.parse(row.at))} ({zone})</time>
            <span className="block py-1 text-base font-medium" dir="auto">{row.message}</span>
            <span className="text-primary">{changeLabel(row)}</span>
          </summary>
          <Comparison row={row} cap={cap} />
        </details>
      ))}
    </div>
  );
}

export function Rehearsal({ history, brief, cap, quietHours }: {
  history: { message: string; at: string }[]; brief: Brief; cap: number; quietHours: QuietHours | null;
}) {
  const title = useId();
  const result = useMemo(() => rehearse({ history, brief, cap, quietHours }), [history, brief, cap, quietHours]);
  const { basic, draft, rows, error } = result;
  return (
    <section aria-labelledby={title} className="@container min-w-0 space-y-4 rounded-2xl border border-border bg-card p-4 text-sm text-card-foreground [overflow-wrap:anywhere] sm:p-6">
      <header className="space-y-1">
        <h2 id={title} className="font-display text-2xl">Rehearse 90 days away</h2>
        <p className="font-medium text-primary">{result.isSample ? 'Sample simulation: no pricing history yet.' : 'Simulation with redacted pricing questions.'}</p>
        <p>Compare template replies, not actual deliveries. Nothing is sent or saved. No AI, credits or real reply slots are used.</p>
      </header>
      {result.skipped > 0 && <p>{result.skipped} skipped: missing text, invalid time or outside the 90-day window.</p>}
      {error ? <p role="alert">{error}</p> : !rows.length ? <p>No usable questions to replay.</p> : <>
        <p>Basic rule: {PILOT_DAILY_LIMIT} replies per 24 hours, no quiet hours. Your draft: {cap} per 24 hours, {quietHours
          ? `quiet from ${quietHours.start} to ${quietHours.end} (${quietHours.timezone})` : 'no quiet hours'}.</p>
        <table className="w-full table-fixed text-right tabular-nums">
          <caption className="sr-only">Simulated first replies by outcome</caption>
          <thead className="text-muted-foreground">
            <tr><th scope="col" className="py-2 text-left">Outcome</th><th scope="col">Basic rule</th><th scope="col">Your draft</th></tr>
          </thead>
          <tbody>
            {([['Eligible', 'eligible'], ['Handoffs', 'handoffs'], ['Blocked', 'blocked']] as const).map(([label, key]) => (
              <tr key={key} className="border-t border-border">
                <th scope="row" className="py-2 text-left font-medium">{label}</th>
                <td>{basic[key]}</td><td className="font-semibold text-primary">{draft[key]}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p role="status">{result.changed} of {rows.length} differed in outcome, reason or wording. Your draft had {draft.quietHandoffs} quiet-hour handoffs and {draft.limitBlocks} blocks at the limit.</p>
        <details className="text-muted-foreground">
          <summary className={`${focus} min-h-11 cursor-pointer py-3 font-medium text-primary hover:underline`}>How the simulation works</summary>
          <div className="space-y-2 pb-2 leading-relaxed">
            <p>The basic rule uses only your business name and type, not past settings. Your draft also uses your brief’s reply details, handoff topics and capacity.</p>
            <p>We replay all questions, oldest first, as new requests from verified visitors who asked for email. Only eligible replies count toward the rolling limit. A full limit blocks even during quiet hours.</p>
            <p>Eligible means the example passes these rules, not that Ozzy would send it. We assume a successful draft without extra flags. The template doesn’t use learned answers. A real fallback needs review. We don’t check live permissions, duplicates, opt-outs, other activity or translation.</p>
          </div>
        </details>
        <Questions result={result} cap={cap} zone={quietHours?.timezone ?? 'UTC'} />
      </>}
    </section>
  );
}
