"use client";
// 30 days of ads: the plan runs in the browser (no AI, no sign-up); week 1 drafts come from the visitor's website.
import { useMemo, useRef, useState } from "react";
import { Download } from "lucide-react";
import { PLAYBOOKS } from "@/lib/growth/trade-playbooks-data";
import { PLAN_KIND_LABEL, build30DayPlan, parseStart, planCsv } from "@/lib/growth/organic/thirty-days";
import { ErrorView, PreviewResultView, UrlForm, download, field, usePreview } from "./generator-tool";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const TRADES = PLAYBOOKS.map((p) => ({ slug: p.slug, name: cap(p.term) })).sort((a, b) => a.name.localeCompare(b.name));
const today = () => new Date().toISOString().slice(0, 10);

export function ThirtyDaysTool({ fallbackHref }: { fallbackHref: string }) {
  const [trade, setTrade] = useState("roofers");
  const [start, setStart] = useState(today);
  const plan = useMemo(() => build30DayPlan(trade, parseStart(start)), [trade, start]);
  const sent = useRef(false);
  const touch = () => {
    if (sent.current) return;
    sent.current = true;
    void fetch("/api/free-tools/brand-preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tool: "30-days-of-ads", beacon: true }) }).catch(() => undefined);
  };
  const { state, run } = usePreview("30-days-of-ads");
  const [url, setUrl] = useState<string>();
  const tradeName = TRADES.find((t) => t.slug === trade)?.name ?? trade;
  const lab = "block text-sm font-medium text-muted-foreground";
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className={lab}>Your trade<select className={`${field} mt-1`} value={trade} onChange={(e) => { setTrade(e.target.value); touch(); }}>{TRADES.map((t) => <option key={t.slug} value={t.slug}>{t.name}</option>)}</select></label>
        <label className={lab}>Start date<input type="date" className={`${field} mt-1`} value={start} onChange={(e) => { setStart(e.target.value); touch(); }} /></label>
      </div>
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full text-left text-sm">
          <thead className="text-muted-foreground"><tr><th className="px-3 py-2 font-medium">Day</th><th className="px-3 py-2 font-medium">Ad</th><th className="px-3 py-2 font-medium">Idea</th></tr></thead>
          <tbody>{plan.map((d) => (
            <tr key={d.day} className={`border-t border-border align-top ${d.freeWeek ? "bg-[var(--studio-gold)]/5" : ""}`}>
              <td className="px-3 py-2 whitespace-nowrap"><span className="font-mono">{d.day}</span><br /><span className="text-xs text-muted-foreground">{d.date}</span></td>
              <td className="px-3 py-2"><span className="font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--studio-gold)]">{PLAN_KIND_LABEL[d.kind]}{d.freeWeek ? " · free" : ""}</span><br />{d.title}</td>
              <td className="px-3 py-2 text-muted-foreground">{d.idea}<br /><span className="text-xs">{d.format}</span></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <button type="button" className="inline-flex items-center gap-2 rounded-full border border-border px-4 py-2 text-sm" onClick={() => { touch(); download(`30-days-of-ads-${trade}-${start}.csv`, "text/csv", planCsv(plan)); }}><Download className="size-4" /> Download the plan (CSV)</button>
      <section className="space-y-4 rounded-xl border border-border p-5" aria-labelledby="week1">
        <h2 id="week1" className="font-display text-xl font-medium">Make week 1&apos;s ads from your website</h2>
        <p className="text-sm text-muted-foreground">Paste your site. You see 3 drafts for days 1 to 3 now. The finished ads come with a free account.</p>
        <UrlForm button="Make week 1" busy={state.phase === "working"} onSubmit={(u) => { setUrl(u); touch(); void run({ url: u, trade: tradeName }); }} />
        <ErrorView state={state} url={url} slug="30-days-of-ads" fallbackHref={fallbackHref} />
        {state.phase === "done" && state.res && <PreviewResultView res={state.res} variant="calendar" url={url} slug="30-days-of-ads" fallbackHref={fallbackHref} />}
      </section>
    </div>
  );
}
