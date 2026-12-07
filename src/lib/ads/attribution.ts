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

/** The Komendly ad behind a visit, from a provider's UTM fields; null when the visit wasn't from a tagged Komendly link. */
export function komendlyAdFrom(utm: { source?: string | null; content?: string | null } | null | undefined): string | null {
  if (!utm || utm.source?.toLowerCase() !== KOMENDLY_UTM_SOURCE || !utm.content) return null;
  return /^[A-Za-z0-9_-]{1,64}$/.test(utm.content) ? utm.content : null;
}
