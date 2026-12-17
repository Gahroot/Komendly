// Komendly self-scorecard card for /admin/ads/ops: renders the latest stored komendly_scorecard event (written daily by
// /api/cron/komendly-scorecard) and the growth_action ledger. Nothing is recomputed here, so the page cannot disagree with the record.
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { loadGrowthLedger } from "@/lib/exec/growth-action";
import { prisma } from "@/lib/prisma";
import type { Scorecard } from "@/lib/ops/self/scorecard";

const usd = (c: number | null) => (c === null ? "n/a" : `$${(c / 100).toFixed(c % 100 === 0 ? 0 : 2)}`);
const fmt = (unit: string, v: number | null) => (v === null ? "n/a" : unit === "cents" ? usd(v) : unit === "pct" ? `${v}%` : unit === "minutes" ? `${v} min` : String(v));

export async function KomendlyScorecardCard() {
  const row = await prisma.adsEvent.findFirst({ where: { name: "komendly_scorecard" }, orderBy: { createdAt: "desc" }, select: { props: true, createdAt: true } }).catch(() => null);
  const ledger = await loadGrowthLedger(prisma, new Date(), 60).catch(() => []);
  if (!row) return <Card><CardHeader><CardTitle className="text-base">Komendly runs on Ozzy: scorecard</CardTitle></CardHeader><CardContent className="text-sm text-muted-foreground">Not recorded yet. Turn on flag sys_komendly_scorecard (docs/ops/komendly-runs-on-ozzy.md); the first daily run writes it and records the baseline.</CardContent></Card>;
  const s = row.props as unknown as Scorecard;
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Komendly runs on Ozzy: scorecard ({s.day}{s.period ? `, completed week ${s.period.label}` : ""})</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p>{s.unattended.claim}. Operating cycles {s.unattended.operatingCycles} in {s.unattended.windowDays} days; current unattended streak {s.unattended.currentStreak}.</p>
        {s.acquisition && <section aria-labelledby="entry-cohorts" className="space-y-2 border-t pt-3">
          <h3 id="entry-cohorts" className="font-medium">Where buyers came from · signups in the last 28 days</h3>
          <p className="text-muted-foreground">First visit attribution. Each account gets a full week before we count downloads and qualifying first payments. Returns are second-week downloads, not renewals.</p>
          {s.acquisition.map(c => <p key={c.label} className="tabular-nums"><strong>{c.label}</strong>: {c.signups} signed up · {c.observed ? `${c.observed} finished week one, ${c.downloads} downloaded, ${c.paid} paid` : "No complete first weeks"} · {c.eligible ? `${c.returned} of ${c.eligible} downloaded again` : "No eligible returns yet"}</p>)}
        </section>}
        {s.packTest && <section aria-labelledby="pack-outcomes" className="space-y-2 border-y py-3">
          <h3 id="pack-outcomes" className="font-medium">Free downloads to paid unlocks · {s.packTest.stop ? "Test paused" : "Testing"}</h3>
          <p className="text-muted-foreground">First 7 days after download. Only live, fulfilled pack purchases count. Refunded accounts are excluded from sales.</p>
          {s.packTest.counts.map(c => <p key={c.variantId} className="tabular-nums"><strong>{c.variantId === "guide" ? "Posting guide" : "Guide with preview link"}</strong>: {c.conversions} paid out of {c.exposures} · {c.checkouts} started checkout · {c.pending} still in the first week</p>)}
          <p>{s.packTest.best ? `Stronger result: ${s.packTest.best === "guide" ? "posting guide" : "guide with preview link"}. No automatic rollout.` : "Not enough evidence to pick a winner."}</p>
        </section>}
        <table><thead><tr className="text-left text-xs text-muted-foreground"><th className="pr-4">Metric</th><th className="pr-4">This week</th><th className="pr-4">Previous week</th><th>Baseline</th></tr></thead><tbody>
          {s.comparison.map((m) => (
            <tr key={m.key}><td className="py-0.5 pr-4 text-muted-foreground">{m.label}</td>
              <td className="py-0.5 pr-4 font-medium">{fmt(m.unit, m.current.value)} <Badge variant={m.current.confidence === "measured" ? "default" : "secondary"}>{m.current.confidence}</Badge></td>
              <td className="py-0.5 pr-4 text-muted-foreground">{m.previous ? fmt(m.unit, m.previous.value) : "n/a"}</td>
              <td className="py-0.5 text-muted-foreground">{m.baseline ? fmt(m.unit, m.baseline.value) : "not recorded"}</td></tr>
          ))}
        </tbody></table>
        <p className="text-muted-foreground">Retention: {s.retention.map((r) => `day ${r.days}: ${r.rate.value === null ? "n/a (not yet elapsed)" : `${r.rate.value}% ${r.rate.confidence}`}`).join(" · ")}</p>
        <p className="text-muted-foreground">First 10 payers: {s.first10.verified}/{s.first10.target} · Own-ads cap: {s.paidAcquisition.capCentsPerDay > 0 ? `${usd(s.paidAcquisition.capCentsPerDay)}/day (mandate ${s.paidAcquisition.mandateStatus})` : `closed ($0; mandate ${s.paidAcquisition.mandateStatus})`}</p>
        <div>
          <p className="font-medium">Growth action ledger ({ledger.length} in 60 days)</p>
          {ledger.length === 0 ? <p className="text-muted-foreground">No autonomous action recorded yet.</p> : (
            <ul className="list-disc space-y-1 pl-5">{ledger.slice(0, 8).map((r) => (
              <li key={r.id}>{r.summary} <span className="text-muted-foreground">[{r.state}{r.outcome ? `: ${r.outcome.verdict}` : r.state === "measuring" ? `, reads ${r.measureAfter.slice(0, 10)}` : ""}] before: {r.before ? `${r.before.metric} ${r.before.value}` : "none recorded"} · revert: {r.revert.kind} {r.revert.ref.slice(0, 50)}</span></li>
            ))}</ul>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
