"use client";
// /tools/review-video-ad: paste a website -> we find a real review on it (or they paste one) -> one $0 engine render ->
// marked low-res preview here -> clean MP4 after a free account (sign-up lands on the free 10-ad pack start).
import { useEffect, useRef, useState } from "react";
import { Download, Loader2 } from "lucide-react";

type ErrorCode = "off" | "bad_url" | "unreadable" | "none" | "bad_paste" | "ip_limit" | "domain_used" | "cap" | "busy" | "error";
interface JobView {
  status: "rendering" | "ready" | "failed";
  businessName: string;
  reviewerName: string;
  quote: string;
  pasted: boolean;
  domain: string;
  previewUrl: string | null;
  downloadUrl: string | null;
  signupHref: string;
}
type Phase =
  | { k: "idle" }
  | { k: "finding" }
  | { k: "error"; code: ErrorCode; error: string }
  | { k: "rendering"; jobId: string; token: string; view?: JobView }
  | { k: "ready"; view: JobView }
  | { k: "failed"; view?: JobView };

const STORE = "kmd_review_video";
const POLL_MS = 3000;
const field = "w-full rounded-xl border border-border bg-white/5 px-4 py-3 text-base outline-none focus:border-[var(--studio-gold)]";
const btn = "inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-[var(--studio-gold)] px-6 font-semibold text-[#2a0f10] transition hover:brightness-105 disabled:opacity-60";

export function ReviewVideoTool({ freeAdsHref }: { freeAdsHref: string }) {
  const [url, setUrl] = useState("");
  const [review, setReview] = useState("");
  const [firstName, setFirstName] = useState("");
  const [confirmReal, setConfirmReal] = useState(false);
  const [showPaste, setShowPaste] = useState(false);
  const [phase, setPhase] = useState<Phase>({ k: "idle" });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  async function poll(jobId: string, token: string, tries = 0): Promise<void> {
    const r = await fetch(`/api/tools/review-video/${jobId}?t=${encodeURIComponent(token)}`, { cache: "no-store" }).catch(() => null);
    const view = r?.ok ? ((await r.json().catch(() => null)) as JobView | null) : null;
    if (!view) {
      if (r?.status === 404) { localStorage.removeItem(STORE); setPhase({ k: "idle" }); return; }
    } else if (view.status === "ready") return setPhase({ k: "ready", view });
    else if (view.status === "failed") return setPhase({ k: "failed", view });
    else setPhase({ k: "rendering", jobId, token, view });
    if (tries < 300) timer.current = setTimeout(() => void poll(jobId, token, tries + 1), POLL_MS);
  }

  // Coming back (e.g. after sign-up): pick up the last video made in this browser.
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE) ?? "null") as { jobId?: string; token?: string } | null;
      if (saved?.jobId && saved.token) {
        setPhase({ k: "rendering", jobId: saved.jobId, token: saved.token });
        void poll(saved.jobId, saved.token);
      }
    } catch { /* ignore */ }
    return () => { if (timer.current) clearTimeout(timer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPhase({ k: "finding" });
    const body = showPaste && review.trim() ? { url, review, firstName, confirmReal } : { url };
    const r = await fetch("/api/tools/review-video", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const j = (await r?.json().catch(() => null)) as { jobId?: string; token?: string; code?: ErrorCode; error?: string } | null;
    if (r?.ok && j?.jobId && j.token) {
      localStorage.setItem(STORE, JSON.stringify({ jobId: j.jobId, token: j.token }));
      setPhase({ k: "rendering", jobId: j.jobId, token: j.token });
      void poll(j.jobId, j.token);
      return;
    }
    const code = j?.code ?? "error";
    if (code === "none" || code === "unreadable") setShowPaste(true);
    setPhase({ k: "error", code, error: j?.error ?? "Something went wrong on our side. Please try again." });
  }

  function startOver() {
    localStorage.removeItem(STORE);
    if (timer.current) clearTimeout(timer.current);
    setPhase({ k: "idle" });
  }

  if (phase.k === "rendering" || phase.k === "ready" || phase.k === "failed") {
    const v = phase.view;
    return (
      <div className="studio-frame rounded-2xl p-5 text-left sm:p-6" aria-live="polite">
        {phase.k === "rendering" && (
          <div className="flex flex-col items-center py-8 text-center">
            <Loader2 className="size-8 animate-spin text-[var(--studio-gold)]" aria-hidden />
            <p className="mt-4 font-semibold">Making your video…</p>
            <p className="mt-1 text-sm text-muted-foreground">It takes about a minute. Keep this page open.</p>
          </div>
        )}
        {phase.k === "failed" && (
          <div className="py-6 text-center">
            <p className="font-semibold">We couldn&apos;t finish this video.</p>
            <p className="mt-1 text-sm text-muted-foreground">That&apos;s on us. Get 10 free ads from your website while we fix it.</p>
            <a href={v?.signupHref ?? freeAdsHref} className={`${btn} mt-4`}>Get my 10 free ads</a>
          </div>
        )}
        {phase.k === "ready" && v?.previewUrl && (
          <div className="grid items-start gap-5 sm:grid-cols-[minmax(0,15rem)_1fr]">
            <video src={v.previewUrl} controls playsInline autoPlay muted loop preload="metadata" className="mx-auto aspect-[9/16] w-full max-w-[15rem] rounded-2xl bg-black" />
            <div>
              <p className="font-display text-2xl font-medium">Your review video is ready</p>
              <p className="mt-2 text-sm text-muted-foreground">This is a small preview with our mark. Make a free account to download the full-size MP4 without the mark.</p>
              <a href={v.downloadUrl ?? v.signupHref} className={`${btn} mt-4 w-full sm:w-auto`}><Download className="size-5" aria-hidden />Get the clean MP4, free</a>
              <p className="mt-2 text-xs text-muted-foreground">Free account. No card. Next, Ozzy starts your 10 free ads for {v.domain}.</p>
            </div>
          </div>
        )}
        {v && (
          <figure className="mt-5 rounded-xl border border-border bg-white/[0.03] px-4 py-3 text-sm">
            <blockquote className="font-medium">&ldquo;{v.quote}&rdquo;</blockquote>
            <figcaption className="mt-1 text-muted-foreground">{v.reviewerName} · {v.pasted ? "a review you pasted" : `as published on ${v.domain}`}</figcaption>
          </figure>
        )}
        <button type="button" onClick={startOver} className="mt-4 text-sm text-muted-foreground underline">Try another website</button>
      </div>
    );
  }

  const busy = phase.k === "finding";
  const err = phase.k === "error" ? phase : null;
  return (
    <form onSubmit={submit} noValidate className="studio-frame rounded-2xl p-5 text-left sm:p-6">
      <label htmlFor="rv-url" className="text-sm font-semibold">Your website</label>
      <div className="mt-2 flex flex-col gap-3 sm:flex-row">
        <input id="rv-url" type="text" inputMode="url" autoComplete="url" placeholder="joesplumbing.com" value={url} onChange={(e) => setUrl(e.target.value)} className={field} required />
        {!showPaste && <button type="submit" disabled={busy || !url.trim()} className={`${btn} shrink-0`}>{busy ? <Loader2 className="size-5 animate-spin" aria-hidden /> : null}{busy ? "Looking for a review…" : "Make my video"}</button>}
      </div>
      {!showPaste && <p className="mt-2 text-xs text-muted-foreground">We look for a review on your own website. No sign-up.</p>}
      {showPaste && (
        <div className="mt-4 space-y-3">
          <div>
            <label htmlFor="rv-review" className="text-sm font-semibold">Paste one review you got</label>
            <textarea id="rv-review" rows={4} maxLength={2000} value={review} onChange={(e) => setReview(e.target.value)} placeholder="Copy the words exactly as your customer wrote them." className={`${field} mt-2`} />
          </div>
          <div>
            <label htmlFor="rv-name" className="text-sm font-semibold">Reviewer&apos;s first name</label>
            <input id="rv-name" type="text" maxLength={40} autoComplete="off" value={firstName} onChange={(e) => setFirstName(e.target.value)} placeholder="Sam" className={`${field} mt-2`} />
          </div>
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" checked={confirmReal} onChange={(e) => setConfirmReal(e.target.checked)} className="mt-1 size-4 accent-[var(--studio-gold)]" required />
            <span>This is a real review from a real customer. I didn&apos;t write or change it.</span>
          </label>
          <button type="submit" disabled={busy || !url.trim() || !review.trim() || !firstName.trim() || !confirmReal} className={`${btn} w-full`}>{busy ? <Loader2 className="size-5 animate-spin" aria-hidden /> : null}{busy ? "Starting…" : "Make my video"}</button>
        </div>
      )}
      {err && (
        <div role="alert" className="mt-4 rounded-xl border border-[var(--studio-gold)]/40 bg-[var(--studio-gold)]/10 px-4 py-3 text-sm">
          <p>{err.error}</p>
          {(["ip_limit", "domain_used", "cap", "off"] as ErrorCode[]).includes(err.code) && <a href={freeAdsHref} className="mt-2 inline-block font-semibold text-[var(--studio-gold)] underline">Get my 10 free ads</a>}
        </div>
      )}
      {!showPaste && <button type="button" onClick={() => setShowPaste(true)} className="mt-3 text-sm text-muted-foreground underline">No reviews on your site? Paste one instead</button>}
    </form>
  );
}
