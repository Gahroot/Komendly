"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { AuthCard } from "@/components/testimonials/auth-card";
import { TextField } from "@/components/hub/auth-fields";
import { AdsApiError, postJson } from "@/lib/ads/run-client";
import { PROOF_LIMITS, PROOF_REWARD, PROOF_REWARD_LINE, PROOF_REWARD_LINE_FEEDBACK, PROOF_VIDEO, proofInputProblem, shareNext, type ProofAnswer } from "@/lib/ads/proof-loop";

const AREA =
  "w-full rounded-xl border border-input bg-[oklch(0.12_0.05_290/0.7)] px-3 py-3 text-base text-foreground placeholder:text-muted-foreground/80 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring disabled:opacity-60";
const GOLD = "spellbar__cta inline-flex h-12 w-full items-center justify-center rounded-2xl text-base font-semibold disabled:opacity-70";

type Stage = "form" | "done";

/**
 * /ads/share, after the "How did your ads do?" tap. results = tell the story (may be shown on our site, only with a ticked
 * consent); not_right = private feedback (never shown); the other two answers just get a thank-you. `answer` null = dead link.
 */
export function OzzyShare({ answer, firstName, brand, runId = null, already }: { answer: ProofAnswer | null; firstName: string; brand: string; /** Newest finished pack (server-read); null = none. */ runId?: string | null; already: boolean }) {
  const [stage, setStage] = useState<Stage>("form");
  const [business, setBusiness] = useState(brand);
  const [made, setMade] = useState("");
  const [happened, setHappened] = useState("");
  const [displayName, setDisplayName] = useState(firstName);
  const [consent, setConsent] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [got, setGot] = useState<{ credits: number; editorPass: boolean } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  if (!answer) {
    return (
      <AuthCard title="This link has expired" description="No problem. Reply to my email and tell me how your ads did, and I'll read it myself." mood={{ form: "classic", expression: "confused", motion: "think" }}>
        <Link href="/ads/app" className={GOLD}>Go to my ads</Link>
      </AuthCard>
    );
  }
  const next = shareNext(answer, runId);
  if (answer === "early") {
    return (
      <AuthCard title="Thanks, that helps" description="Give it a little time. If you get a call or a lead, I'd love to hear about it: just reply to my email." mood={{ form: "classic", expression: "happy", motion: "wave", line: "Good luck!" }}>
        <Link href="/ads/app" className={GOLD}>Back to my ads</Link>
        {next ? <Link href={next.href} className="mt-3 flex min-h-11 items-center justify-center text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground">{next.label}</Link> : null}
      </AuthCard>
    );
  }
  if (answer === "not_posted") {
    // One gold button to the posting guide on her newest pack. No finished pack: the old screen with Back to my ads.
    if (next) {
      return (
        <AuthCard title="Here's how to post them" description="Posting is the hardest part, so I put the steps in one place. It walks you through it one step at a time. Stuck? Reply to my email and I'll read it myself." mood={{ form: "classic", expression: "happy", motion: "wave" }}>
          <Link href={next.href} className={GOLD}>{next.label}</Link>
        </AuthCard>
      );
    }
    return (
      <AuthCard title="Thanks for telling me" description="Posting is the hardest part. If you're stuck, just reply to my email and I'll read it myself." mood={{ form: "classic", expression: "happy", motion: "wave" }}>
        <Link href="/ads/app" className={GOLD}>Back to my ads</Link>
      </AuthCard>
    );
  }
  if (already && stage === "form") {
    return (
      <AuthCard title="I already have yours" description="Thank you. I read every one." mood={{ form: "classic", expression: "happy", motion: "wave" }}>
        <Link href="/ads/app" className={GOLD}>Back to my ads</Link>
      </AuthCard>
    );
  }
  if (stage === "done") {
    return (
      <AuthCard
        title="Thank you"
        description={got && got.credits > 0 ? `${got.credits} free credits are in your account${got.editorPass ? ", and your free 30-day editor pass is on" : ""}. I read every one of these myself.` : "I read every one of these myself."}
        mood={{ form: "classic", expression: "happy", motion: "wave", line: "Thank you!" }}
      >
        <Link href="/ads/app" className={GOLD}>Go to my ads</Link>
      </AuthCard>
    );
  }

  const story = answer === "results";
  const problem = proofInputProblem({ answer, happened, displayName, consent, videoKey: null });

  function upload(url: string, f: File): Promise<void> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", url);
      xhr.setRequestHeader("Content-Type", f.type);
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) setProgress(Math.round((e.loaded / e.total) * 100)); };
      xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error("upload")));
      xhr.onerror = () => reject(new Error("upload"));
      xhr.send(f);
    });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (problem) { setError(problem); return; }
    setBusy(true);
    setError(null);
    try {
      let videoKey: string | null = null;
      if (file) {
        if (!PROOF_VIDEO.types.includes(file.type)) throw new AdsApiError(400, "type", "Please send a normal phone video (MP4 or MOV).");
        const up = await postJson<{ url: string; key: string }>("/api/ads/proof-upload", { bytes: file.size, type: file.type });
        setProgress(0);
        try { await upload(up.url, file); } catch { throw new AdsApiError(0, "upload", "The video didn't go through. Check your signal and try again, or send the form without it."); }
        videoKey = up.key;
      }
      const res = await postJson<{ ok: boolean; credits: number; editorPass: boolean }>("/api/ads/proof-submit", { answer, business, made, happened, displayName, consent: story ? consent : false, videoKey });
      setGot({ credits: res.credits, editorPass: res.editorPass });
      setStage("done");
    } catch (err) {
      setError(err instanceof AdsApiError ? err.message : "We couldn't connect. Check your internet and try again.");
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  return (
    <AuthCard
      title={story ? "Tell me what happened" : "Sorry they missed. What wasn't right?"}
      description={story ? "A few lines is plenty. Write it however you'd say it." : "Be honest, it really helps. We never show this anywhere."}
      mood={{ form: "classic", expression: "happy", motion: "wave", line: story ? "Great to hear!" : "Tell me more" }}
      error={error}
    >
      <form onSubmit={submit} noValidate className="space-y-5">
        {story ? (
          <>
            <TextField id="business" label="What's your business?" value={business} onChange={(e) => setBusiness(e.target.value)} maxLength={PROOF_LIMITS.short} autoComplete="organization" disabled={busy} />
            <TextField id="made" label="What did you make with Komendly?" hint="For example: Facebook ads for my plumbing business." value={made} onChange={(e) => setMade(e.target.value)} maxLength={300} disabled={busy} />
          </>
        ) : (
          <TextField id="business" label="What's your business? (optional)" value={business} onChange={(e) => setBusiness(e.target.value)} maxLength={PROOF_LIMITS.short} autoComplete="organization" disabled={busy} />
        )}
        <div className="space-y-1.5">
          <label htmlFor="happened" className="block text-sm font-medium">{story ? "What happened?" : "What wasn't right?"}</label>
          <textarea id="happened" rows={5} value={happened} onChange={(e) => setHappened(e.target.value)} maxLength={story ? PROOF_LIMITS.storyMax : PROOF_LIMITS.feedbackMax} disabled={busy} className={AREA} placeholder={story ? "Did you post them? Did anyone call or message you?" : "The words, the pictures, anything."} />
        </div>
        {story ? (
          <>
            <div className="space-y-1.5">
              <label htmlFor="clip" className="block text-sm font-medium">A short video (optional)</label>
              <input id="clip" ref={fileRef} type="file" accept="video/*" disabled={busy} onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block w-full text-sm text-muted-foreground file:mr-3 file:rounded-xl file:border-0 file:bg-[var(--studio-gold)] file:px-4 file:py-3 file:text-sm file:font-semibold file:text-black" />
              <p className="text-xs text-muted-foreground">About 20 seconds, filmed on your phone. Just say what you told me above.</p>
              {progress !== null ? <p className="text-xs text-[var(--studio-gold)]" role="status">Sending your video… {progress}%</p> : null}
            </div>
            <TextField id="name" label="How should we show your name?" hint="Your first name is fine, like Sam." value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={80} autoComplete="given-name" disabled={busy} />
            <label className="flex items-start gap-3 text-sm">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} disabled={busy} className="mt-1 size-5 shrink-0 accent-[var(--studio-gold)]" />
              <span>Yes, Komendly can show my words{file ? " and video" : ""} with my name and business on komendly.com and in its ads. <span className="text-muted-foreground">If you leave this unticked, I&apos;ll read it but we won&apos;t show it anywhere.</span></span>
            </label>
          </>
        ) : null}
        <p className="rounded-xl border border-border bg-[oklch(0.2_0.07_295/0.5)] p-3 text-sm">{story ? PROOF_REWARD_LINE : PROOF_REWARD_LINE_FEEDBACK}</p>
        <button type="submit" disabled={busy} className={GOLD}>
          {busy ? <Loader2 aria-hidden className="mr-2 size-5 animate-spin" /> : null}
          Send it and get my {PROOF_REWARD.credits} credits
        </button>
      </form>
    </AuthCard>
  );
}
