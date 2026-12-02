"use client";

import type { CoachVerdict } from "@/lib/ads/coach/contracts";
import { PANEL } from "../ozzy-page-ui";
import { plainWords } from "./coach-helpers";

const TAG: Record<CoachVerdict["ads"][number]["verdict"], { label: string; cls: string }> = {
  keep: { label: "Keep", cls: "bg-emerald-500/15 text-emerald-400 border-emerald-500/40" },
  kill: { label: "Switch off", cls: "bg-rose-500/15 text-rose-400 border-rose-500/40" },
  watch: { label: "Watch", cls: "bg-amber-500/15 text-amber-300 border-amber-500/40" },
};

/** Order: the one-line answer, what to do next, the ads one by one, then the winner (with the "make more" button). */
export function CoachVerdictView({ verdict, action, example = false }: { verdict: CoachVerdict; action?: React.ReactNode; example?: boolean }) {
  return (
    <div className={`space-y-5 ${example ? "opacity-90" : ""}`}>
      {example ? <p className="w-fit rounded-full border border-[var(--studio-gold)]/40 bg-[var(--studio-gold)]/10 px-2.5 py-0.5 font-mono text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--studio-gold)]">Example</p> : null}
      <div className="rounded-2xl border-2 border-[#1a0f3a] bg-[#fff1d6] p-4 text-[#2a1a6e] shadow-[0_3px_0_#1a0f3a]">
        <p className="font-display text-lg font-medium leading-snug sm:text-xl">{plainWords(verdict.summary)}</p>
        <p className="mt-1.5 text-xs font-medium opacity-75">
          Ozzy is {verdict.confidence === "high" ? "pretty sure" : verdict.confidence === "medium" ? "fairly sure" : "not sure yet"} about this. It&apos;s his opinion, not a promise.
          {!verdict.enoughData && verdict.waitDays ? ` Let your ads run about ${verdict.waitDays} more day${verdict.waitDays === 1 ? "" : "s"}, then check again.` : ""}
        </p>
      </div>

      {verdict.actions.length ? (
        <section aria-labelledby="coach-next">
          <h3 id="coach-next" className="font-display mb-2 text-xl font-medium">Do this next</h3>
          <ol className="space-y-2">
            {verdict.actions.map((x, i) => (
              <li key={i} className={`${PANEL} flex gap-3 p-3.5 text-[15px] leading-snug`}>
                <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-[var(--studio-gold)] text-sm font-bold text-[#2a0f10]">{i + 1}</span>
                <span className="min-w-0 pt-0.5">{plainWords(x.text)}</span>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      <section aria-labelledby="coach-ads">
        <h3 id="coach-ads" className="font-display mb-2 text-xl font-medium">Your ads, one by one</h3>
        <ul className={`${PANEL} divide-y divide-white/10`}>
          {verdict.ads.map((a) => (
            <li key={a.name} className="flex flex-col gap-1.5 p-3.5 sm:flex-row sm:items-center sm:gap-3">
              <span className={`w-fit shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${TAG[a.verdict].cls}`}>{TAG[a.verdict].label}</span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{a.name}</span>
                <span className="block text-sm text-muted-foreground">{plainWords(a.reason)}</span>
              </span>
              <span className="shrink-0 text-sm font-semibold tabular-nums">{plainWords(a.keyNumber)}</span>
            </li>
          ))}
        </ul>
      </section>

      {verdict.winner ? (
        <section className="rounded-2xl border border-[var(--studio-gold)]/50 bg-[var(--studio-gold)]/10 p-4" aria-labelledby="coach-winner">
          <p id="coach-winner" className="font-mono text-[11px] font-bold uppercase tracking-[0.2em] text-[var(--studio-gold)]">Your winner</p>
          <p className="font-display mt-1 text-xl font-medium">{verdict.winner.name}</p>
          <dl className="mt-2 grid gap-1 text-[15px] sm:grid-cols-2">
            <div><dt className="inline text-muted-foreground">Idea: </dt><dd className="inline">{verdict.winner.angle}</dd></div>
            <div><dt className="inline text-muted-foreground">Opening line: </dt><dd className="inline">{verdict.winner.hook}</dd></div>
            <div className="sm:col-span-2"><dt className="inline text-muted-foreground">Look: </dt><dd className="inline">{verdict.winner.style}</dd></div>
          </dl>
          {action ? <div className="mt-4">{action}</div> : null}
        </section>
      ) : null}
    </div>
  );
}
