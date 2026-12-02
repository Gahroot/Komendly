// When a saved brand profile (or a run's extraction) must be re-crawled instead of reused. Shared by web
// (run-start "Generate more" / same-domain reuse) and engine (weekly drops, extract guard): pure TS, no imports.

/** Bot-protection / security interstitial URLs (SiteGround sgcaptcha, Cloudflare challenge, Sucuri, Imperva). */
const CHALLENGE_URL_RE = /\/\.well-known\/sgcaptcha|\/cdn-cgi\/challenge-platform|[?&]__cf_chl_|\/_incapsula_resource|\/sucuri-?firewall|\/\.well-known\/captcha/i;

/** Extraction text that says the crawl only reached a bot wall (what the LLM writes when it saw a challenge page). */
const BLOCKED_TEXT_RE = /\b(robot|bot|captcha|browser) (challenge|check|verification)\b|security challenge|challenge (screen|page)|checking the site connection|checking your browser|not determinable from the crawled content|only page reached was/i;

export function isChallengeUrl(url: string | null | undefined): boolean {
  return Boolean(url && CHALLENGE_URL_RE.test(url));
}

export function looksBlockedText(text: string | null | undefined): boolean {
  return Boolean(text && BLOCKED_TEXT_RE.test(text));
}

export interface ReusableBrand {
  url?: string | null;
  logoKey?: string | null;
  assets?: unknown;
  audience?: string | null;
  mainOffer?: string | null;
  /** When the profile/extraction was last written by a crawl. */
  updatedAt?: Date | null;
}

/** A profile missing photos or a logo is re-crawled once it is older than this (sites add photos; crawls get unblocked). */
export const MISSING_IMAGERY_REEXTRACT_MS = 24 * 3600_000;

/**
 * Why this profile must not be reused as-is (null = reuse it):
 * - "blocked": its crawl only reached a bot/security challenge page (URL or extracted text says so);
 * - "no_imagery": no photos and no logo at all (ads would be type-only);
 * - "missing_imagery": no photos or no logo, and the crawl is over a day old.
 */
export function brandReextractReason(b: ReusableBrand, now: Date = new Date()): "blocked" | "no_imagery" | "missing_imagery" | null {
  if (isChallengeUrl(b.url) || looksBlockedText(b.mainOffer) || looksBlockedText(b.audience)) return "blocked";
  const assets = Array.isArray(b.assets) ? b.assets.length : 0;
  const logo = Boolean(b.logoKey);
  if (assets === 0 && !logo) return "no_imagery";
  if ((assets === 0 || !logo) && b.updatedAt && now.getTime() - b.updatedAt.getTime() > MISSING_IMAGERY_REEXTRACT_MS) return "missing_imagery";
  return null;
}
