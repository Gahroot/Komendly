"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Loader2 } from "lucide-react";
import { STUDIO_EXAMPLES, studioExamplePoster, studioExampleSrc } from "@/lib/studio/examples";
import { sampleTrade, STUDIO_TOOL_MESSAGES, studioToolHref, type StudioToolErrorCode } from "@/lib/studio/tool";

type State =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "ready"; prompt: string; samples: string[] }
  | { kind: "error"; code: StudioToolErrorCode; message: string };

const IDEAS = ["A 10-second ad for our spring AC tune-up special", "A 15-second promo for our new cookie flavor", "A short ad for free roof checks after a storm"] as const;

/** Website + one sentence -> 2 real sample videos for the trade, then sign-up opens the Studio with it all prefilled. */
export function AnimatedAdTool({ on, freeAdsHref }: { on: boolean; freeAdsHref: string }) {
  const [website, setWebsite] = useState("");
  const [sentence, setSentence] = useState("");
  const [signedIn, setSignedIn] = useState(false);
  const [state, setState] = useState<State>({ kind: "idle" });

  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/auth/me", { signal: ctrl.signal }).then((r) => setSignedIn(r.ok)).catch(() => undefined);
    return () => ctrl.abort();
  }, []);

  async function check(site: string) {
    if (sentence.trim().length < 3) return setState({ kind: "error", code: "invalid", message: STUDIO_TOOL_MESSAGES.invalid });
    setState({ kind: "checking" });
    try {
      const r = await fetch("/api/tools/animated-video-ad", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ website: site, sentence }) });
      const data = (await r.json().catch(() => ({}))) as { prompt?: string; samples?: string[]; code?: StudioToolErrorCode; error?: string };
      if (r.ok && data.prompt) return setState({ kind: "ready", prompt: data.prompt, samples: data.samples ?? [] });
      const code = data.code ?? "internal";
      setState({ kind: "error", code, message: data.error ?? STUDIO_TOOL_MESSAGES[code] ?? STUDIO_TOOL_MESSAGES.internal });
    } catch {
      setState({ kind: "error", code: "internal", message: STUDIO_TOOL_MESSAGES.internal });
    }
  }

  if (!on) return <p className="rounded-2xl border border-border p-6 text-center text-muted-foreground">{STUDIO_TOOL_MESSAGES.off}</p>;

  const samples = state.kind === "ready" ? state.samples.map((id) => STUDIO_EXAMPLES.find((e) => e.id === id)).filter((e) => e !== undefined) : [];

  return (
    <div className="w-full text-left">
      <form onSubmit={(e) => { e.preventDefault(); void check(website); }} className="studio-frame space-y-3 rounded-2xl p-4 sm:p-5">
        <label className="block">
          <span className="text-sm font-medium">Your website</span>
          <input value={website} onChange={(e) => setWebsite(e.target.value)} inputMode="url" autoComplete="url" maxLength={300} placeholder="yourbusiness.com" className="mt-1 block h-11 w-full rounded-xl border border-border bg-transparent px-3 text-base focus:border-[var(--studio-gold)] focus:outline-none" />
        </label>
        <label className="block">
          <span className="text-sm font-medium">Your ad in one sentence</span>
          <textarea value={sentence} onChange={(e) => setSentence(e.target.value)} rows={2} maxLength={300} placeholder="A 10-second ad for our spring AC tune-up special" className="mt-1 block w-full resize-none rounded-xl border border-border bg-transparent px-3 py-2 text-base focus:border-[var(--studio-gold)] focus:outline-none" />
        </label>
        <div className="flex flex-wrap gap-2">
          {IDEAS.map((idea) => (
            <button key={idea} type="button" onClick={() => setSentence(idea)} className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground hover:text-foreground">{idea}</button>
          ))}
        </div>
        <button type="submit" disabled={state.kind === "checking"} className="spellbar__cta inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl px-5 font-semibold disabled:opacity-70">
          {state.kind === "checking" ? <><Loader2 className="size-4 animate-spin" aria-hidden /> Reading your site…</> : <>Make my video <ArrowRight className="size-4" aria-hidden /></>}
        </button>
        <p className="text-center text-xs text-muted-foreground">Your first video is free. No card.</p>
      </form>

      <div aria-live="polite">
        {state.kind === "error" && (
          <div className="mt-4 rounded-2xl border border-border p-5 text-sm">
            <p>{state.message}</p>
            <div className="mt-3 flex flex-wrap gap-3">
              {state.code === "site_unreadable" && <button type="button" onClick={() => void check("")} className="font-medium text-[var(--studio-gold)] hover:underline">Go on without my website</button>}
              {(state.code === "busy" || state.code === "internal") && <button type="button" onClick={() => void check(website)} className="font-medium text-[var(--studio-gold)] hover:underline">Try again</button>}
              {state.code === "cap_reached" && <Link href={freeAdsHref} className="font-medium text-[var(--studio-gold)] hover:underline">Make free image ads</Link>}
            </div>
          </div>
        )}
        {state.kind === "ready" && (
          <div className="mt-6 space-y-4">
            <p className="font-display text-xl">Here is what Ozzy makes for a {samples[0] ? sampleTrade(samples[0]).toLowerCase() : "business"} like yours</p>
            <ul className="grid grid-cols-2 gap-3">
              {samples.map((v) => (
                <li key={v.id} className="space-y-1">
                  <video className="aspect-[9/16] w-full rounded-xl border border-border bg-[#0c0820] object-cover" src={studioExampleSrc(v)} poster={studioExamplePoster(v)} muted autoPlay loop playsInline preload="metadata" aria-label={`Sample: ${v.label}`} />
                  <p className="text-xs text-muted-foreground">Sample · demo {sampleTrade(v).toLowerCase()}</p>
                </li>
              ))}
            </ul>
            <p className="text-sm text-muted-foreground">Yours uses your logo, colors and your sentence. Sign up with your email and Ozzy starts it right away.</p>
            <a href={studioToolHref(state.prompt, signedIn)} className="spellbar__cta inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl px-5 font-semibold">
              {signedIn ? "Make my video now" : "Sign up and make my video"} <ArrowRight className="size-4" aria-hidden />
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
