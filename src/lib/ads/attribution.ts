// Tags every Komendly-published ad's landing link so a merchant's own store (Shopify customerJourneySummary,
// GA, etc.) can show which orders came through Komendly creative. Pure TS (engine COPYs this file).
export const KOMENDLY_UTM_SOURCE = "komendly";
export type KomendlyMedium = "paid_social" | "cpc" | "export";

export function komendlyUrlTags(o: { medium: KomendlyMedium; adId: string }): string {
  return new URLSearchParams({ utm_source: KOMENDLY_UTM_SOURCE, utm_medium: o.medium, utm_campaign: "ozzy", utm_content: o.adId.slice(0, 64) }).toString();
}

/** Adds the tags to a landing URL unless it already carries its own utm_source (never overwrite the owner's tags). */
export function withKomendlyTags(url: string, o: { medium: KomendlyMedium; adId: string }): string {
  try {
    const u = new URL(url);
    if (u.searchParams.has("utm_source")) return url;
    for (const [k, v] of new URLSearchParams(komendlyUrlTags(o))) u.searchParams.set(k, v);
    return u.toString();
  } catch { return url; }
}

/** The Komendly ad behind a visit, from a provider's UTM fields; null when the visit wasn't from a tagged Komendly link
 *  (or came from an Ozzy follow-up email link, which is an assist, not an ad). */
export function komendlyAdFrom(utm: { source?: string | null; content?: string | null } | null | undefined): string | null {
  if (!utm || utm.source?.toLowerCase() !== KOMENDLY_UTM_SOURCE || !utm.content || FOLLOW_UP_CONTENT.test(utm.content)) return null;
  return /^[A-Za-z0-9_-]{1,64}$/.test(utm.content) ? utm.content : null;
}

// ---------- Ozzy follow-up email links (first-party source evidence for a follow-up assist) ----------
// Follow-up action ids are `fu-act:<32 hex>` (src/lib/follow-up/live.ts actionId); the tag carries the hex part.
const FOLLOW_UP_CONTENT = /^fu-([0-9a-f]{32})$/;
export const FOLLOW_UP_UTM_CAMPAIGN = "ozzy_follow_up";
export const followUpTag = (actionId: string) => `fu-${actionId.replace(/^fu-act:/, "")}`;

/** Tags a follow-up email link with the action that sent it, unless the link already carries its own utm_source. */
export function withFollowUpTag(url: string, actionId: string): string {
  try {
    const u = new URL(url);
    const tag = followUpTag(actionId);
    if (u.searchParams.has("utm_source") || !FOLLOW_UP_CONTENT.test(tag)) return url;
    for (const [k, v] of Object.entries({ utm_source: KOMENDLY_UTM_SOURCE, utm_medium: "email", utm_campaign: FOLLOW_UP_UTM_CAMPAIGN, utm_content: tag })) u.searchParams.set(k, v);
    return u.toString();
  } catch { return url; }
}

/** The follow-up action id (`fu-act:<hex>`) behind a visit, from a provider's UTM fields; null when the visit wasn't from an Ozzy email link. */
export function followUpActionFrom(utm: { source?: string | null; content?: string | null } | null | undefined): string | null {
  const m = utm?.source?.toLowerCase() === KOMENDLY_UTM_SOURCE && utm.content ? FOLLOW_UP_CONTENT.exec(utm.content) : null;
  return m ? `fu-act:${m[1]}` : null;
}
