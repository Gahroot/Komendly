import { SITE_URL } from '../site';
const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'); // XML element text
export interface FeedTrade { slug: string; plural: string; updatedAt?: string; intro?: string }
export function tradeFeed(rows: FeedTrade[]) {
  const items = rows.filter(x => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(x.slug) && x.updatedAt && Number.isFinite(Date.parse(x.updatedAt)) && x.intro?.trim())
    .sort((a,b) => Date.parse(b.updatedAt!) - Date.parse(a.updatedAt!) || a.slug.localeCompare(b.slug)).slice(0,30)
    .map(x => { const canonical = `${SITE_URL}/ad-examples/${x.slug}`; return `<item><title>${esc(`Ad examples for ${x.plural}`)}</title><link>${canonical}?utm_source=trade_feed&amp;utm_medium=rss&amp;utm_campaign=${x.slug}</link><guid isPermaLink="true">${canonical}</guid><pubDate>${new Date(x.updatedAt!).toUTCString()}</pubDate><description>${esc(`Demo ad ideas, not customer results. ${x.intro}`)}</description></item>`; });
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Komendly trade ad examples</title><link>${SITE_URL}/ad-examples</link><description>Updated creative ideas for local businesses and the agencies that serve them.</description>${items.join('')}</channel></rss>`;
}
