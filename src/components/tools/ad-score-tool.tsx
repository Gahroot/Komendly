"use client";
// Ad score form (/tools/ad-score, also reached from /tools/ad-copy-grader): rule score + one AI rewrite from the server
// (3 per visitor per day). "Make 10 ads like this" hands the visitor's website to the free pack sign-up.
import { useState } from "react";
import { Check, Copy, Loader2 } from "lucide-react";
import { FREEBIE_LIMITS } from "@/lib/growth/freebies";
import type { AdRewrite, AdScore } from "@/lib/growth/ad-score";
import { FreebieError, FreebieHandoff, btn, field } from "./freebie-ui";

const SLUG = "ad-score";

export function AdScoreTool() {
  const [headline, setHeadline] = useState("");
  const [text, setText] = useState("");
  const [cta, setCta] = useState("");
  const [phase, setPhase] = useState<"idle" | "working" | "done" | "error">("idle");
  const [error, setError] = useState<{ message: string; limited?: boolean }>({ message: "" });
  const [res, setRes] = useState<{ score: AdScore; rewrite: AdRewrite | null; rewriteScore: number | null } | null>(null);

  async function run(e: React.FormEvent) {
    e.preventDefault();
    setPhase("working");
    setRes(null);
    const r = await fetch("/api/ad-score", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ headline, text, cta }) }).catch(() => null);
    const j = (await r?.json().catch(() => null)) as { score?: AdScore; rewrite?: AdRewrite | null; rewriteScore?: number | null; error?: string; limited?: boolean } | null;
    if (!r?.ok || !j?.score) { setError({ message: j?.error ?? "Something went wrong. Please try again.", limited: j?.limited }); setPhase("error"); return; }
    setRes({ score: j.score, rewrite: j.rewrite ?? null, rewriteScore: j.rewriteScore ?? null });
    setPhase("done");
  }

  return (
    <div>
      <form className="space-y-3" onSubmit={run}>
        <input aria-label="Headline" type="text" maxLength={200} value={headline} onChange={(e) => setHeadline(e.target.value)} placeholder="Headline (optional)" className={field} />
        <textarea aria-label="Ad text" required maxLength={2000} rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste your ad text" className={field} />
        <input aria-label="Button text" type="text" maxLength={60} value={cta} onChange={(e) => setCta(e.target.value)} placeholder="Button (optional), e.g. Book now" className={field} />
        <button className={btn} disabled={phase === "working"}>{phase === "working" ? <><Loader2 className="size-4 animate-spin" /> Scoring and rewriting…</> : "Score my ad"}</button>
        {phase === "working" && <p className="text-xs text-muted-foreground">The rewrite can take up to 40 seconds.</p>}
        <p className="text-xs text-muted-foreground">Free, no sign-up, {FREEBIE_LIMITS[SLUG].perDay} scores a day. We don&apos;t keep your text.</p>
      </form>
      {phase === "error" && <div className="mt-4"><FreebieError message={error.message} limited={error.limited} slug={SLUG} /></div>}
      {phase === "done" && res && (
        <div className="mt-8 space-y-6">
          <div className="rounded-2xl border border-border p-6">
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--studio-gold)]">Your ad score</p>
            <p className="font-display mt-2 text-5xl font-medium">{res.score.score}<span className="text-2xl text-muted-foreground">/100</span></p>
            <ul className="mt-5 divide-y divide-border rounded-xl border border-border text-sm">
              {res.score.checks.map((c) => (
                <li key={c.id} className="px-4 py-3">
                  <div className="flex items-start justify-between gap-4"><span className="font-medium">{c.label}</span><span className={`shrink-0 font-mono ${c.pass ? "text-emerald-300" : "text-amber-300"}`}>{c.points}/{c.max}</span></div>
                  <p className="mt-1 text-muted-foreground">{c.fact}</p>
                  {c.fix && <p className="mt-1">Fix: {c.fix}</p>}
                </li>
              ))}
            </ul>
            {res.score.style.length > 0 && <p className="mt-3 text-xs text-muted-foreground">Style notes: {res.score.style.join("; ")}.</p>}
          </div>
          {res.rewrite ? <Rewrite r={res.rewrite} score={res.rewriteScore} /> : <p className="rounded-xl border border-border p-4 text-sm text-muted-foreground">The rewrite isn&apos;t ready right now. Use the fixes above, or try again in a few minutes.</p>}
          <FreebieHandoff slug={SLUG} title="Make 10 ads like this from your website" body="Paste your website. Ozzy makes your free pack of 10 finished ads with your logo, colors and offer, written to the same rules." label="Make my 10 ads" />
        </div>
      )}
    </div>
  );
}

function Rewrite({ r, score }: { r: AdRewrite; score: number | null }) {
  const [copied, setCopied] = useState(false);
  const all = `${r.headline}\n\n${r.text}\n\n${r.cta}`;
  return (
    <div className="rounded-2xl border border-[var(--studio-gold)]/40 p-6">
      <div className="flex items-center justify-between gap-3">
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--studio-gold)]">One better version{score !== null ? ` · scores ${score}/100` : ""}</p>
        <button type="button" aria-label="Copy" onClick={() => { void navigator.clipboard?.writeText(all); setCopied(true); setTimeout(() => setCopied(false), 1500); }} className="text-muted-foreground hover:text-foreground">{copied ? <Check className="size-4" /> : <Copy className="size-4" />}</button>
      </div>
      <p className="font-display mt-3 text-xl font-medium">{r.headline}</p>
      <p className="mt-2 whitespace-pre-line">{r.text}</p>
      <p className="mt-3 inline-flex rounded-lg bg-white/10 px-3 py-1.5 text-sm font-medium">{r.cta}</p>
      <p className="mt-3 text-xs text-muted-foreground">AI wrote this from your ad only. Check every fact before you run it.</p>
    </div>
  );
}
