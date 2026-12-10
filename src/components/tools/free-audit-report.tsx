// The on-page free account audit report. Every section states what it was read from (AUDIT_HONESTY); no result numbers.
import Link from "next/link";
import { AUDIT_HONESTY, FREE_AUDIT_CTA_LINE, freeAuditCta, type FreeAuditReport } from "@/lib/growth/free-audit";

const Note = ({ children }: { children: React.ReactNode }) => <p className="mt-2 text-xs text-muted-foreground">{children}</p>;

export function FreeAuditReportView({ r, base }: { r: FreeAuditReport; base: string }) {
  const a = r.audit;
  return (
    <div className="space-y-8">
      <section aria-labelledby="fa-ads" className="glass rounded-2xl p-5 sm:p-6">
        <h2 id="fa-ads" className="font-display text-2xl font-medium">Your live ads</h2>
        {a ? (
          <>
            <p className="mt-2 text-lg"><span className="font-semibold tabular-nums">{a.score}/100</span> on our fixed checklist for {a.pageName}.</p>
            <ul className="mt-3 space-y-1.5 text-sm">{a.checks.map((c) => <li key={c.id}><span className="font-medium">{c.pass ? "OK" : "Fix"}: {c.label}.</span> <span className="text-muted-foreground">{c.fact}</span></li>)}</ul>
            <ul className="mt-3 space-y-1 text-sm text-muted-foreground">{a.comparison.map((c) => <li key={c}>{c}</li>)}</ul>
          </>
        ) : <p className="mt-2 text-sm text-muted-foreground">{r.adLibraryError ?? "We couldn't read your Page's ads."}</p>}
        <Note>{AUDIT_HONESTY.adLibrary}</Note>
        {r.adAccountLinkGiven ? <Note>{AUDIT_HONESTY.adAccountLink}</Note> : null}
      </section>

      <section aria-labelledby="fa-site" className="glass rounded-2xl p-5 sm:p-6">
        <h2 id="fa-site" className="font-display text-2xl font-medium">What a stranger sees on your website</h2>
        {r.site ? (
          <ul className="mt-3 space-y-1.5 text-sm">{r.site.lines.map((l) => <li key={l.label}><span className="font-medium">{l.seen ? "Seen" : "Not found"}: {l.label}.</span> <span className="text-muted-foreground">{l.note}</span></li>)}</ul>
        ) : <p className="mt-2 text-sm text-muted-foreground">{r.siteError ?? "We couldn't read your website."}</p>}
        <Note>{AUDIT_HONESTY.site}</Note>
      </section>

      {r.samples.length ? (
        <section aria-labelledby="fa-samples" className="glass rounded-2xl p-5 sm:p-6">
          <h2 id="fa-samples" className="font-display text-2xl font-medium">3 sample ads</h2>
          <ol className="mt-3 grid gap-3 sm:grid-cols-3">{r.samples.map((s) => <li key={s.headline} className="rounded-xl border border-border p-3 text-sm"><p className="font-medium">{s.headline}</p><p className="mt-1 text-muted-foreground">{s.primaryText}</p></li>)}</ol>
          <Note>{AUDIT_HONESTY.samples}</Note>
        </section>
      ) : null}

      {r.nextSteps.length ? (
        <section aria-labelledby="fa-next" className="glass rounded-2xl p-5 sm:p-6">
          <h2 id="fa-next" className="font-display text-2xl font-medium">Do these first</h2>
          <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm">{r.nextSteps.map((s) => <li key={s}>{s}</li>)}</ol>
          <Note>{AUDIT_HONESTY.noAccount}</Note>
        </section>
      ) : null}

      <section aria-labelledby="fa-cta" className="rounded-2xl border border-[var(--studio-gold)]/40 p-5 text-center sm:p-6">
        <h2 id="fa-cta" className="font-display text-2xl font-medium">Want the fix, not just the list?</h2>
        <p className="mx-auto mt-2 max-w-xl text-sm text-muted-foreground">{FREE_AUDIT_CTA_LINE}</p>
        <Link href={freeAuditCta(base, "report")} className="mt-4 inline-flex h-12 items-center justify-center rounded-xl bg-[var(--studio-gold)] px-6 font-semibold text-[#2a0f10]">See my 10 free ads</Link>
      </section>
    </div>
  );
}
