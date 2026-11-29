"use client";
// URL box into the free ads flow. One press: a valid site saves the pending run and goes to sign-up, like the /free-ads
// form does after its submit. Without JS it falls back to a GET to /free-ads (prefills ?url=). UTM = growth system attribution.
import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { FREE_TRIAL_ADS } from "@/lib/ads/bonus-access";
import { hostOf, SITE_COOKIE } from "@/lib/ads/lead-qualify";
import { savePendingRun } from "@/lib/ads/run-client";
import { checkTrialDomain } from "@/lib/ads/trial-check-client";
import { TRADE_COOKIE_MAX_AGE } from "@/lib/ads/trade";
import { urlBoxNextHref } from "@/lib/ads/url-box-href";
import { isValidSiteUrl } from "@/lib/ads/url-submit";

/** Shared submit for URL boxes: returns false when the site isn't valid (caller shows the error). */
export async function goFromUrlBox(raw: string, utm: URLSearchParams): Promise<boolean> {
  const url = raw.trim();
  if (!isValidSiteUrl(url)) return false;
  const host = hostOf(url);
  if (host) document.cookie = `${SITE_COOKIE}=${encodeURIComponent(host)}; path=/; max-age=${TRADE_COOKIE_MAX_AGE}; samesite=lax${location.protocol === "https:" ? "; secure" : ""}`;
  // Site already had its free pack: the /free-ads form explains that (dialog), so hand it over prefilled.
  if ((await checkTrialDomain(url)).used) {
    const q = new URLSearchParams(utm);
    q.set("url", url);
    window.location.href = `/free-ads?${q.toString()}`;
    return true;
  }
  savePendingRun({ url, goal: "auto" });
  window.location.href = urlBoxNextHref(url, utm);
  return true;
}

export function MakeYoursUrlBox({ href, label = "Make my free ads", id = "mk-url" }: { href: string; label?: string; id?: string }) {
  const u = new URL(href, "https://www.komendly.com");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const raw = String(new FormData(e.currentTarget).get("url") ?? "");
    setBusy(true);
    if (!(await goFromUrlBox(raw, u.searchParams))) {
      setBusy(false);
      setError("Enter your website, like yourbusiness.com");
    }
  }
  return (
    <form action={u.pathname} method="get" onSubmit={submit} noValidate className="mx-auto w-full max-w-xl">
      <div className="flex flex-col gap-2 sm:flex-row">
        {[...u.searchParams.entries()].map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        <label htmlFor={id} className="sr-only">Your website</label>
        <input id={id} name="url" type="text" inputMode="url" autoComplete="url" placeholder="yourbusiness.com" required onChange={() => setError(null)} aria-invalid={error ? true : undefined} className="h-12 flex-1 rounded-xl border border-border bg-white/5 px-4 text-base outline-none focus:border-[var(--studio-gold)]" />
        <button type="submit" disabled={busy} className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-[var(--studio-gold)] px-6 font-semibold text-[#2a0f10] transition hover:brightness-105 disabled:opacity-80">
          {busy ? "One moment…" : label} {!busy && <ArrowRight className="size-4" aria-hidden />}
        </button>
      </div>
      {error && <p role="alert" className="mt-1 text-left text-sm text-red-300">{error}</p>}
    </form>
  );
}

/** Free-pack box for the top of an example page, right under the intro. `note` explains what the free pack is. */
export function HeroFreePack({ href, note }: { href: string; note?: React.ReactNode }) {
  return (
    <div className="mx-auto mt-7 w-full max-w-xl" role="group" aria-label="Free ads from your website">
      <p className="font-display text-xl font-medium tracking-[-0.01em] sm:text-2xl">Paste your website. Get {FREE_TRIAL_ADS} ads. Free.</p>
      <div className="mt-3"><MakeYoursUrlBox id="mk-url-hero" href={href} /></div>
      <p className="mt-2 text-xs text-muted-foreground">{note ?? "No card. Ozzy, Komendly's AI ad maker, makes Facebook & Instagram ads from your own site. You post them yourself."}</p>
    </div>
  );
}
