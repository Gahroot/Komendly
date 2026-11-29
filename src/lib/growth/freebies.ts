// Paid-grade freebies (/tools/competitor-ad-teardown, /tools/meta-ads-audit, /tools/ad-score): shared limits and
// failure copy. Pure TS (no Next/Prisma). Per-IP daily limits are enforced server-side with rateLimit() (AdsRateLimit).

export type FreebieSlug = "competitor-ad-teardown" | "meta-ads-audit" | "ad-score";

/** Default free runs per IP per UTC-rolling day, and the env key that overrides it. */
export const FREEBIE_LIMITS: Readonly<Record<FreebieSlug, { perDay: number; env: string; noun: string }>> = {
  "competitor-ad-teardown": { perDay: 3, env: "FREEBIE_TEARDOWNS_PER_IP_DAY", noun: "teardowns" },
  "meta-ads-audit": { perDay: 3, env: "FREEBIE_AUDITS_PER_IP_DAY", noun: "audits" },
  "ad-score": { perDay: 3, env: "FREEBIE_SCORES_PER_IP_DAY", noun: "scores" },
};

export const FREEBIE_WINDOW_SECONDS = 86_400;

/** Runs allowed per IP per day (env override; a bad value falls back to the default). Read env inside the call. */
export function freebieDailyLimit(slug: FreebieSlug, env: Record<string, string | undefined>): number {
  const n = Number(env[FREEBIE_LIMITS[slug].env]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : FREEBIE_LIMITS[slug].perDay;
}

/** AdsRateLimit key for one tool and one hashed IP. */
export const freebieRateKey = (slug: FreebieSlug, ipHash: string) => `freebie:${slug}:${ipHash}`;

export type FreebieFailure = "rate_limited" | "daily_cap" | "not_found" | "unavailable" | "slow" | "off" | "bad_input";

/** Plain message + next step for each failure state (shown as-is under the tool). */
export function freebieMessage(slug: FreebieSlug, why: FreebieFailure, env: Record<string, string | undefined> = {}): string {
  const { noun } = FREEBIE_LIMITS[slug];
  switch (why) {
    case "rate_limited": return `You've used your ${freebieDailyLimit(slug, env)} free ${noun} for today. Come back tomorrow, or make 10 free ads from your website now.`;
    case "daily_cap": return "Today's free runs are used up for everyone. Come back tomorrow, or make 10 free ads from your website now.";
    case "not_found": return slug === "ad-score" ? "Paste the ad text you want to score." : "We couldn't find that Page in the Meta Ad Library. Paste the Facebook Page link (facebook.com/theirpage) or the website the ads link to.";
    case "unavailable": return "We couldn't reach the Meta Ad Library just now. Try again in a few minutes.";
    case "slow": return "The Meta Ad Library is slow right now. Try again in a few minutes.";
    case "off": return "This tool is taking a short break. Back soon! You can still make 10 free ads from your website.";
    case "bad_input": return slug === "ad-score" ? "Paste your ad text (at least a few words)." : "Paste a Facebook Page link (facebook.com/theirpage), a website, or a business name and city.";
  }
}

/** Client IP from proxy headers (same parsing as the other free tool routes). */
export function clientIp(h: { get(name: string): string | null }): string {
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
}

/**
 * Numbers in `text` that don't appear in `source` (AI output check: no invented stats). Commas in numbers are ignored.
 * Empty = every number is grounded.
 */
export function ungroundedNumbers(text: string, source: string): string[] {
  const src = source.replace(/(\d),(\d)/g, "$1$2");
  const out: string[] = [];
  for (const m of text.replace(/(\d),(\d)/g, "$1$2").match(/\d+(\.\d+)?/g) ?? []) {
    if (!new RegExp(`(^|[^\\d.])${m.replace(".", "\\.")}(?![\\d])`).test(src) && !out.includes(m)) out.push(m);
  }
  return out;
}
