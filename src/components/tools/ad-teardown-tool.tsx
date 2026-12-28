"use client";
// Competitor ad teardown form (/tools/competitor-ad-teardown): queue a scan, poll until done, show the full teardown
// on the page. The branded "3 better versions" need the free pack sign-up (the visitor's own website).
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { FREEBIE_LIMITS, freebieMessage } from "@/lib/growth/freebies";
import { TEARDOWN_STALE_DAYS, type Teardown, type TeardownAi } from "@/lib/growth/ad-teardown";
import { FreebieError, FreebieHandoff, btn, field } from "./freebie-ui";
import { useAbortablePoll } from "./use-poll";

const SLUG = "competitor-ad-teardown";
const POLL_MS = 3000;
const MAX_WAIT_MS = 4 * 60_000;
const FORMAT: Record<string, string> = { image: "Image", video: "Video", carousel: "Carousel", unknown: "Ad" };

type Done = { teardown: Teardown; ai: TeardownAi | null };

export function AdTeardownTool() {
  const [competitor, setCompetitor] = useState("");
  const [city, setCity] = useState("");
  const [phase, setPhase] = useState<"idle" | "working" | "done" | "error">("idle");
  const [error, setError] = useState<{ message: string; limited?: boolean }>({ message: "" });
  const [done, setDone] = useState<Done | null>(null);
  const { start, sleep } = useAbortablePoll();

  async function run(e: React.FormEvent) {
    e.preventDefault();
    const signal = start();
    setPhase("working");
    setDone(null);
    const fail = (message: string, limited?: boolean) => { if (!signal.aborted) { setError({ message, limited }); setPhase("error"); } };
    const r = await fetch("/api/ad-teardown", { method: "POST", signal, headers: { "content-type": "application/json" }, body: JSON.stringify({ competitor, city }) }).catch(() => null);
    if (signal.aborted) return;
    const j = (await r?.json().catch(() => null)) as { token?: string; error?: string; limited?: boolean } | null;
    if (signal.aborted) return;
    if (!r?.ok || !j?.token) return fail(j?.error ?? "Something went wrong. Please try again.", j?.limited);
    const started = Date.now();
    while (!signal.aborted && Date.now() - started < MAX_WAIT_MS) {
      if (!(await sleep(POLL_MS, signal))) return;
      const p = (await fetch(`/api/ad-teardown/${j.token}`, { cache: "no-store", signal }).then((x) => x.json()).catch(() => null)) as
        | { status?: string; ok?: boolean; error?: string; teardown?: Teardown; ai?: TeardownAi | null } | null;
      if (signal.aborted) return;
      if (p?.status !== "done") continue;
      if (!p.ok || !p.teardown) return fail(p.error ?? freebieMessage(SLUG, "unavailable"));
      setDone({ teardown: p.teardown, ai: p.ai ?? null });
      setPhase("done");
      return;
    }
    fail(freebieMessage(SLUG, "slow"));
  }

  return (
    <div>
      <form className="space-y-3" onSubmit={run}>
        <label className="block text-sm font-medium" htmlFor="td-comp">Competitor&apos;s Facebook Page, website or business name</label>
        <input id="td-comp" type="text" required maxLength={300} value={competitor} onChange={(e) => setCompetitor(e.target.value)} placeholder="facebook.com/theirpage or Smith Roofing" className={field} />
        <input aria-label="City (only needed when you type a name)" type="text" maxLength={80} value={city} onChange={(e) => setCity(e.target.value)} placeholder="City (only if you typed a name)" className={field} />
        <button className={btn} disabled={phase === "working"}>{phase === "working" ? <><Loader2 className="size-4 animate-spin" /> Reading the Ad Library…</> : "Tear down their ads"}</button>
        {phase === "working" && <p className="text-xs text-muted-foreground">This usually takes under a minute. Keep this tab open.</p>}
        <p className="text-xs text-muted-foreground">Free, no sign-up, {FREEBIE_LIMITS[SLUG].perDay} teardowns a day. Only you see the result. We never publish it.</p>
      </form>
      {phase === "error" && <div className="mt-4"><FreebieError message={error.message} limited={error.limited} slug={SLUG} /></div>}
      {phase === "done" && done && <TeardownView {...done} />}
    </div>
  );
}

function TeardownView({ teardown: t, ai }: Done) {
  const well = ai?.well ?? t.well;
  const missing = ai?.missing ?? t.missing;
  return (
    <div className="mt-8 space-y-6">
      <div className="rounded-2xl border border-border p-6">
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--studio-gold)]">Teardown · {t.pageName || "this Page"} · scanned {t.scannedAt.slice(0, 10)}</p>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat value={String(t.liveCount)} label="live ads" />
          <Stat value={t.longestRunDays === null ? "–" : `${t.longestRunDays}d`} label="longest running" />
          <Stat value={String(t.withOffer)} label="name an offer" />
          <Stat value={String(t.stale)} label={`over ${TEARDOWN_STALE_DAYS} days`} />
        </div>
        <p className="mt-4 text-sm text-muted-foreground">Formats: image {t.formatMix.image}, video {t.formatMix.video}, carousel {t.formatMix.carousel}. Buttons: {t.ctaMix.map((c) => `${c.cta} (${c.n})`).join(", ") || "none"}.</p>
        {ai?.summary && <p className="mt-3">{ai.summary}</p>}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <List title="What they do well" items={well} />
        <List title="What's missing" items={missing} />
      </div>
      {ai?.plays && <List title="3 ways your ads can beat them" items={ai.plays} />}
      {t.ads.length > 0 && (
        <div>
          <h3 className="font-display text-xl font-medium">Their live ads</h3>
          <ul className="mt-3 space-y-3">
            {t.ads.map((a) => (
              <li key={a.adArchiveId} className="rounded-xl border border-border p-4 text-sm">
                <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground">{FORMAT[a.format]} · running {a.runDays} days (since {a.startedAt}){a.stale ? " · stale" : ""}</p>
                <p className="mt-2"><span className="text-muted-foreground">Hook:</span> {a.hook || "(no text)"}</p>
                {a.headline && <p className="mt-1"><span className="text-muted-foreground">Headline:</span> {a.headline}</p>}
                <p className="mt-1"><span className="text-muted-foreground">Offer:</span> {a.offer ?? "none"}</p>
                <p className="mt-1"><span className="text-muted-foreground">Button:</span> {a.cta ?? "none"}</p>
                <a href={a.snapshotUrl} target="_blank" rel="noopener noreferrer nofollow" className="mt-2 inline-block text-[var(--studio-gold)] hover:underline">See it in the Ad Library</a>
              </li>
            ))}
          </ul>
          {t.liveCount > t.ads.length && <p className="mt-2 text-xs text-muted-foreground">Showing {t.ads.length} of {t.liveCount}. <a href={t.adLibraryUrl} target="_blank" rel="noopener noreferrer nofollow" className="underline">See all in the Ad Library</a>.</p>}
        </div>
      )}
      <FreebieHandoff slug={SLUG} title="Make 3 better versions in your brand" body="Paste your website. Ozzy makes your free pack of 10 ads with your logo, colors and offer, including 3 that take the gaps above. Nothing is copied from them." label="Make my 3 better versions" />
    </div>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return <div className="rounded-xl bg-white/5 p-3 text-center"><p className="font-display text-2xl font-medium">{value}</p><p className="text-xs text-muted-foreground">{label}</p></div>;
}

function List({ title, items }: { title: string; items: string[] }) {
  return <div className="rounded-2xl border border-border p-5"><h3 className="font-display text-lg font-medium">{title}</h3><ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-muted-foreground">{items.map((x) => <li key={x}>{x}</li>)}</ul></div>;
}
