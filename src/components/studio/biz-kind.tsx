"use client";

// Homepage switch: any business / online store / service business. One state, read by the hero, the steps and the closing.
// The first value comes from ?for= on the server, so the page never flips after it loads.
import { createContext, useContext, useState } from "react";
import { BIZ_KINDS, BIZ_LABELS, OZZY_COPY, type BizKind, type OzzyCopy } from "@/lib/ads/ozzy-offer";
import { track } from "@/lib/analytics/track";
import { cn } from "@/lib/utils";

const Ctx = createContext<{ kind: BizKind; setKind: (k: BizKind) => void }>({ kind: "business", setKind: () => {} });

export function BizKindProvider({ initial, children }: { initial: BizKind; children: React.ReactNode }) {
  const [kind, set] = useState<BizKind>(initial);
  function setKind(k: BizKind) {
    set(k);
    track("goal_select", { goal: `biz_${k}`, placement: "hero" });
    const u = new URL(window.location.href);
    if (k === "business") u.searchParams.delete("for");
    else u.searchParams.set("for", k);
    window.history.replaceState(window.history.state, "", u);
  }
  return <Ctx.Provider value={{ kind, setKind }}>{children}</Ctx.Provider>;
}

export const useBizKind = () => useContext(Ctx);
export const useOzzyCopy = (): OzzyCopy => OZZY_COPY[useContext(Ctx).kind];

export function BizSwitch({ className }: { className?: string }) {
  const { kind, setKind } = useBizKind();
  return (
    <div role="group" aria-label="What kind of business do you have?" className={cn("inline-flex rounded-full border border-border bg-[oklch(0.2_0.07_295/0.6)] p-1 backdrop-blur", className)}>
      {BIZ_KINDS.map((k) => (
        <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={cn("min-h-10 whitespace-nowrap rounded-full px-3 text-[13px] font-medium transition-colors sm:px-4 sm:text-sm", kind === k ? "bg-[var(--studio-gold)] text-[#2a0f10]" : "text-muted-foreground hover:text-foreground")}>
          {BIZ_LABELS[k]}
        </button>
      ))}
    </div>
  );
}

/** The hero headline and the line under it, in the visitor's own terms. */
export function HeroCopy() {
  const c = useOzzyCopy();
  const [before, after] = c.headline.split(c.em);
  return (
    <>
      <h1 id="hero-title" aria-live="polite" className="studio-rise font-display mt-5 text-balance text-[2.6rem] font-medium leading-[1.02] tracking-[-0.025em] sm:text-6xl md:text-7xl" style={{ ["--rise-delay" as string]: "80ms" }}>
        {before}<em className="not-italic text-[var(--studio-gold)]">{c.em}</em>{after}
      </h1>
      <p className="studio-rise mt-5 max-w-xl text-pretty text-base text-muted-foreground sm:text-lg" style={{ ["--rise-delay" as string]: "160ms" }}>{c.sub}</p>
    </>
  );
}

export function MadeFromLine() {
  return <>{useOzzyCopy().madeFrom}</>;
}
