"use client";
// The /giveaway entry box and what the visitor sees after it. The page is cached for everyone, so it renders the
// signed-out view; one read-only call (/api/ads/giveaway/viewer, 401 when signed out) says whether this visitor already
// entered and whether the runner-up $97 first month is open for them (the checkout enforces the same rule).
// Signed out: the answer + store link go into the kmd_gw cookie and the visitor goes through the free-pack sign-up
// (/ads/signup -> /ads/start), which records the entry. Signed in: POST /api/ads/giveaway/enter.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, Loader2 } from "lucide-react";
import { BillingActionButton } from "@/app/ads/billing/_components/billing-action-button";
import { hostOf, SITE_COOKIE } from "@/lib/ads/lead-qualify";
import { savePendingRun } from "@/lib/ads/run-client";
import { startHref } from "@/lib/ads/url-submit";
import { track } from "@/lib/analytics/track";
import { parseEntryInput, serializeGiveawayCookie } from "@/lib/ads/giveaway";
import {
  DRAW_AT, ENTRANT_FREE_ADS, ENTRY_ANSWER_MAX, ENTRY_CLOSES_AT, ENTRY_CONSENT_PARTS, ENTRY_QUESTION, GIVEAWAY_COOKIE, GIVEAWAY_COOKIE_MAX_AGE, PRIZE_PLAN_NAME, RUNNER_UP_ENDS_AT, RUNNER_UP_FIRST_MONTH_CENTS, RUNNER_UP_OFFER, RUNNER_UP_THEN_CENTS, shortDay, usd, whenWords, type GiveawayPhase,
} from "@/lib/ads/giveaway-config";

interface Viewer { signedIn: boolean; entered: boolean; drawnWinner: boolean; onPlan: boolean; offer: { open: boolean; expiresAt?: string } }
const SIGNED_OUT: Viewer = { signedIn: false, entered: false, drawnWinner: false, onPlan: false, offer: { open: false } };

function writeCookie(name: string, value: string) {
  document.cookie = `${name}=${value}; path=/; max-age=${GIVEAWAY_COOKIE_MAX_AGE}; samesite=lax${location.protocol === "https:" ? "; secure" : ""}`;
}

const card = "w-full rounded-2xl border border-border bg-white/5 p-5 text-left sm:p-6";

export function GiveawayEntry({ phase, winner }: { phase: GiveawayPhase; winner?: { drawn: boolean; publicName: string | null } }) {
  const router = useRouter();
  const [viewer, setViewer] = useState<Viewer>(SIGNED_OUT);
  const [storeUrl, setStoreUrl] = useState("");
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [closedNow, setClosedNow] = useState(false);

  useEffect(() => {
    const ac = new AbortController();
    fetch("/api/ads/giveaway/viewer", { signal: ac.signal, cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: Viewer | null) => { if (j && j.signedIn) setViewer({ ...SIGNED_OUT, ...j }); })
      .catch(() => undefined);
    // The page may be cached from before the close: switch to "closed" when the deadline passes in this browser.
    const ms = ENTRY_CLOSES_AT.getTime() - Date.now();
    const t = ms < 2_000_000_000 ? setTimeout(() => setClosedNow(true), Math.max(0, ms)) : undefined;
    return () => { ac.abort(); if (t) clearTimeout(t); };
  }, []);

  const effective: GiveawayPhase = phase === "open" && closedNow ? "closed" : phase;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = parseEntryInput({ answer, storeUrl });
    if (typeof parsed === "string") { setError(parsed); return; }
    setError(null);
    setBusy(true);
    track("url_submit", { signed_in: viewer.signedIn, goal: "auto", placement: "giveaway" });
    if (!viewer.signedIn) {
      // Same path as the free-ads form: the pending run survives sign-up and starts at /ads/start.
      writeCookie(GIVEAWAY_COOKIE, serializeGiveawayCookie(parsed));
      writeCookie(SITE_COOKIE, encodeURIComponent(hostOf(parsed.storeUrl) ?? ""));
      savePendingRun({ url: parsed.storeUrl, goal: "auto" });
      router.push(startHref(parsed.storeUrl, "auto", false));
      return;
    }
    try {
      const res = await fetch("/api/ads/giveaway/enter", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(parsed) });
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) { setError(j.error ?? "Something went wrong. Try again."); return; }
      setViewer((v) => ({ ...v, entered: true }));
    } catch {
      setError("Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (effective === "before") return <div className={card}><p className="text-lg font-semibold">Entries open soon.</p></div>;

  if (effective === "open") {
    if (viewer.entered) {
      return (
        <div className={card} role="status">
          <p className="flex items-center gap-2 text-xl font-semibold"><Check aria-hidden className="size-6 text-[var(--studio-gold)]" />You&apos;re entered. Winner drawn {shortDay(DRAW_AT)}.</p>
          <p className="mt-2 text-base text-foreground/85">One entry per person, so there&apos;s nothing more to do. We email you after the draw.</p>
          <Link href="/ads/app" className="mt-4 inline-flex min-h-11 items-center gap-1 font-semibold text-[var(--studio-gold)] underline-offset-4 hover:underline">See your ads <ArrowRight aria-hidden className="size-4" /></Link>
        </div>
      );
    }
    return (
      <form onSubmit={submit} noValidate className={card} aria-labelledby="enter-title">
        <h2 id="enter-title" className="font-display text-2xl font-medium">Enter for free</h2>
        <label htmlFor="gw-store" className="mt-4 block text-base font-semibold">Your store link</label>
        <input id="gw-store" value={storeUrl} onChange={(e) => { setStoreUrl(e.target.value); setError(null); }} placeholder="yourstore.com" inputMode="url" autoComplete="url" autoCapitalize="none" spellCheck={false} className="mt-1 h-14 w-full rounded-2xl border border-border bg-transparent px-4 text-lg outline-none focus:border-[var(--studio-gold)]" />
        <label htmlFor="gw-answer" className="mt-4 block text-base font-semibold">{ENTRY_QUESTION}</label>
        <input id="gw-answer" value={answer} onChange={(e) => { setAnswer(e.target.value); setError(null); }} maxLength={ENTRY_ANSWER_MAX} placeholder="e.g. our handmade candles" required className="mt-1 h-14 w-full rounded-2xl border border-border bg-transparent px-4 text-lg outline-none focus:border-[var(--studio-gold)]" />
        <p role="alert" className="mt-2 min-h-5 text-base text-[oklch(0.8_0.12_30)] empty:min-h-0">{error}</p>
        <button type="submit" disabled={busy} className="spellbar__cta mt-2 inline-flex h-14 w-full items-center justify-center gap-2 rounded-2xl px-6 text-lg font-semibold disabled:opacity-90">
          {busy ? <Loader2 aria-hidden className="size-5 animate-spin" /> : null}
          {busy ? "One moment…" : "Enter the giveaway"}
          {!busy && <ArrowRight aria-hidden className="size-5" />}
        </button>
        <p className="mt-3 text-sm text-foreground/80">
          {viewer.signedIn ? "You're signed in, so this enters with your account. " : `Next you add your email, and Ozzy starts your ${ENTRANT_FREE_ADS} free ads. `}
          {ENTRY_CONSENT_PARTS[0]}<Link href="/giveaway/rules" className="font-semibold text-[var(--studio-gold)] underline underline-offset-4">{ENTRY_CONSENT_PARTS[1]}</Link>{ENTRY_CONSENT_PARTS[2]}
        </p>
      </form>
    );
  }

  if (effective === "closed") {
    return (
      <div className={card} role="status">
        <p className="text-xl font-semibold">Entries closed, winner drawn {shortDay(DRAW_AT)}.</p>
        <p className="mt-2 text-base text-foreground/85">The draw is {whenWords(DRAW_AT)}.{viewer.entered ? " You're entered." : ""}</p>
      </div>
    );
  }

  if (effective === "over") return <div className={card}><p className="text-xl font-semibold">This giveaway has ended. Thanks to everyone who entered.</p></div>;

  // drawn: the winner line, then the runner-up offer for signed-in entrants until the deadline.
  return (
    <div className="w-full space-y-4">
      <div className={card} role="status">
        <p className="text-xl font-semibold">{winner?.publicName ? `Winner: ${winner.publicName}` : winner?.drawn ? "Winner notified" : `Winner drawn ${shortDay(DRAW_AT)}`}</p>
        <p className="mt-2 text-base text-foreground/85">{winner?.drawn ? "The winner was drawn at random and emailed." : `The draw is ${whenWords(DRAW_AT)}.`}</p>
      </div>
      {viewer.signedIn && viewer.entered && !viewer.drawnWinner ? (
        <div id="offer" className={`${card} scroll-mt-24`}>
          <h2 className="font-display text-2xl font-medium">Your offer: {usd(RUNNER_UP_FIRST_MONTH_CENTS)} for the first month</h2>
          <p className="mt-2 text-base text-foreground/85">As the rules say, every entrant who didn&apos;t win can start {PRIZE_PLAN_NAME} for {usd(RUNNER_UP_FIRST_MONTH_CENTS)} for the first month, then {usd(RUNNER_UP_THEN_CENTS)}/month, until {whenWords(RUNNER_UP_ENDS_AT)}. Cancel any time. Ad spend not included.</p>
          <div className="mt-4">
            {viewer.offer.open ? (
              <BillingActionButton endpoint="/api/ads-billing/checkout" body={{ kind: "offer", key: RUNNER_UP_OFFER.key, placement: "giveaway" }} label={`Start for ${usd(RUNNER_UP_FIRST_MONTH_CENTS)}`} className="h-12 text-base" />
            ) : viewer.onPlan ? (
              <p className="text-base">You&apos;re already on a plan. <Link href="/ads/billing" className="font-semibold text-[var(--studio-gold)] underline underline-offset-4">Billing</Link></p>
            ) : (
              <p className="text-base text-foreground/85">This offer isn&apos;t available on this account.</p>
            )}
          </div>
        </div>
      ) : !viewer.signedIn ? (
        <p id="offer" className="text-base"><Link href="/ads/login?next=%2Fgiveaway%23offer" className="inline-flex min-h-11 items-center font-semibold text-[var(--studio-gold)] underline underline-offset-4">Entered? Sign in to see your offer</Link></p>
      ) : null}
    </div>
  );
}
