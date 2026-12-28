"use client";
// Meta ads audit form (/tools/meta-ads-audit, also reached from /tools/meta-ad-check): queue the Ad Library scan, poll,
// then show the score, benchmark comparison and 3-5 fixes on the page. Replacement ads need the free pack sign-up.
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { FREEBIE_LIMITS, freebieMessage } from "@/lib/growth/freebies";
import { AUDIT_STALE_DAYS, type MetaAdsAudit } from "@/lib/growth/meta-ads-audit";
import { FreebieError, FreebieHandoff, btn, field } from "./freebie-ui";
import { useAbortablePoll } from "./use-poll";

const SLUG = "meta-ads-audit";
const POLL_MS = 3000;
const MAX_WAIT_MS = 4 * 60_000;

export function MetaAdsAuditTool({ trades }: { trades: Array<{ slug: string; label: string }> }) {
  const [url, setUrl] = useState("");
  const [trade, setTrade] = useState("");
  const [phase, setPhase] = useState<"idle" | "working" | "done" | "error">("idle");
  const [error, setError] = useState<{ message: string; limited?: boolean }>({ message: "" });
  const [audit, setAudit] = useState<MetaAdsAudit | null>(null);
  const { start, sleep } = useAbortablePoll();

  async function run(e: React.FormEvent) {
    e.preventDefault();
    const signal = start();
    setPhase("working");
    setAudit(null);
    const fail = (message: string, limited?: boolean) => { if (!signal.aborted) { setError({ message, limited }); setPhase("error"); } };
    const r = await fetch("/api/meta-ads-audit", { method: "POST", signal, headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) }).catch(() => null);
    if (signal.aborted) return;
    const j = (await r?.json().catch(() => null)) as { token?: string; error?: string; limited?: boolean } | null;
    if (signal.aborted) return;
    if (!r?.ok || !j?.token) return fail(j?.error ?? "Something went wrong. Please try again.", j?.limited);
    const q = trade ? `?trade=${encodeURIComponent(trade)}` : "";
    const started = Date.now();
    while (!signal.aborted && Date.now() - started < MAX_WAIT_MS) {
      if (!(await sleep(POLL_MS, signal))) return;
      const p = (await fetch(`/api/meta-ads-audit/${j.token}${q}`, { cache: "no-store", signal }).then((x) => x.json()).catch(() => null)) as
        | { status?: string; ok?: boolean; error?: string; audit?: MetaAdsAudit } | null;
      if (signal.aborted) return;
      if (p?.status !== "done") continue;
      if (!p.ok || !p.audit) return fail(p.error ?? freebieMessage(SLUG, "unavailable"));
      setAudit(p.audit);
      setPhase("done");
      return;
    }
    fail(freebieMessage(SLUG, "slow"));
  }

  return (
    <div>
      <form className="space-y-3" onSubmit={run}>
        <label className="block text-sm font-medium" htmlFor="audit-url">Your Facebook Page or website</label>
        <input id="audit-url" type="text" inputMode="url" required maxLength={300} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="facebook.com/yourpage or yourbusiness.com" className={field} />
        <select aria-label="Your trade (for the benchmark)" value={trade} onChange={(e) => setTrade(e.target.value)} className={field}>
          <option value="">Trade (optional: compares with all local businesses)</option>
          {trades.map((t) => <option key={t.slug} value={t.slug}>{t.label}</option>)}
        </select>
        <button className={btn} disabled={phase === "working"}>{phase === "working" ? <><Loader2 className="size-4 animate-spin" /> Reading the Ad Library…</> : "Audit my ads"}</button>
        {phase === "working" && <p className="text-xs text-muted-foreground">This usually takes under a minute. Keep this tab open.</p>}
        <p className="text-xs text-muted-foreground">Free, no sign-up, {FREEBIE_LIMITS[SLUG].perDay} audits a day. We only read the public Meta Ad Library. Only you see your audit.</p>
      </form>
      {phase === "error" && <div className="mt-4"><FreebieError message={error.message} limited={error.limited} slug={SLUG} /></div>}
      {phase === "done" && audit && <AuditView a={audit} />}
    </div>
  );
}

function AuditView({ a }: { a: MetaAdsAudit }) {
  const tired = a.staleCount > 0;
  return (
    <div className="mt-8 space-y-6">
      <div className="rounded-2xl border border-border p-6">
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--studio-gold)]">Meta ads audit · {a.pageName || "your Page"} · scanned {a.scannedAt.slice(0, 10)}</p>
        <p className="font-display mt-3 text-5xl font-medium">{a.score}<span className="text-2xl text-muted-foreground">/100</span></p>
        <ul className="mt-5 divide-y divide-border rounded-xl border border-border text-sm">
          {a.checks.map((c) => (
            <li key={c.id} className="flex items-start justify-between gap-4 px-4 py-3">
              <span><span className="font-medium">{c.label}</span><span className="block text-muted-foreground">{c.fact}</span></span>
              <span className={`shrink-0 font-mono ${c.pass ? "text-emerald-300" : "text-amber-300"}`}>{c.points}/{c.max}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="rounded-2xl border border-border p-5">
        <h3 className="font-display text-lg font-medium">Compared with {a.benchmark.label}</h3>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-muted-foreground">{a.comparison.map((x) => <li key={x}>{x}</li>)}</ul>
        <p className="mt-3 text-xs text-muted-foreground">Benchmark: Komendly&apos;s Meta Ad Library snapshot of {a.benchmark.advertisers} advertisers, collected {a.benchmark.collectedOn}. <a href={a.benchmark.path} className="underline">See the data</a>.</p>
      </div>
      <div className="rounded-2xl border border-border p-5">
        <h3 className="font-display text-lg font-medium">Your {a.fixes.length} fixes</h3>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm">{a.fixes.map((x) => <li key={x}>{x}</li>)}</ol>
      </div>
      {a.ads.length > 0 && (
        <div>
          <h3 className="font-display text-xl font-medium">Your live ads</h3>
          <ul className="mt-3 space-y-2">
            {a.ads.slice(0, 12).map((ad) => (
              <li key={ad.adArchiveId} className="rounded-xl border border-border p-3 text-sm">
                <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground">{ad.format} · {ad.runDays} days (since {ad.startedAt}){ad.stale ? ` · stale (over ${AUDIT_STALE_DAYS} days)` : ""}{ad.offer ? " · offer" : " · no offer"}</p>
                {ad.firstLine && <p className="mt-1">{ad.firstLine}</p>}
                <a href={ad.snapshotUrl} target="_blank" rel="noopener noreferrer nofollow" className="mt-1 inline-block text-[var(--studio-gold)] hover:underline">See it in the Ad Library</a>
              </li>
            ))}
          </ul>
        </div>
      )}
      <FreebieHandoff
        slug={SLUG}
        title={tired ? "Get 3 replacement ads for your tired ads" : "Get 3 fresh ads to test next"}
        body="Paste your website. Ozzy makes your free pack of 10 ads with your logo, colors and offer, ready to swap in for the ads above."
        label="Get my replacement ads"
      />
    </div>
  );
}
