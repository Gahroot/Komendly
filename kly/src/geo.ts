// "Clearly not a US store", from the homepage we already fetched for the email search (no extra request, no AI).
// Kly targets US sellers (KlySettings.targetCountries = US). The qualifier only judges fit, not country, and bulk store lists
// (.com Shopify stores) include many UK / EU / Australian shops, which would waste about half of the sends. We drop a store only on
// an EXPLICIT signal (page language, og:locale, or a currency other than USD); a store that says nothing is kept.
const NON_US_CURRENCY = /^(GBP|EUR|AUD|NZD|CAD|INR|ZAR|SGD|HKD|AED|SEK|NOK|DKK|CHF|PLN|JPY|BRL|MXN|PHP|MYR|THB|TRY)$/;

/** The reason a store is clearly outside the US, or null (keep). Pure. */
export function nonUsReason(html: string): string | null {
  const h = html.slice(0, 400_000);
  const lang = /<html[^>]*\blang=["']?([A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,4})?)/i.exec(h)?.[1]?.toLowerCase().replace("_", "-");
  if (lang) {
    if (!lang.startsWith("en")) return `page language ${lang}`;
    if (/^en-(gb|au|nz|ie|in|za|sg|ca|ph|my|hk|ae)$/.test(lang)) return `page language ${lang}`;
  }
  const locale = /property=["']og:locale["'][^>]*content=["']([A-Za-z_-]+)["']|content=["']([A-Za-z_-]+)["'][^>]*property=["']og:locale["']/i.exec(h);
  const loc = (locale?.[1] ?? locale?.[2])?.toLowerCase().replace("_", "-");
  if (loc && loc !== "en-us" && loc !== "en") return `og:locale ${loc}`;
  const cur = /(?:["']?(?:priceCurrency|currency|currencyCode|currency_code|active)["']?\s*[:=]\s*["']|og:price:currency["']\s+content=["'])([A-Z]{3})["']/.exec(h)?.[1];
  if (cur && NON_US_CURRENCY.test(cur)) return `currency ${cur}`;
  return null;
}
