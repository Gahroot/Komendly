import { CHANGELOG } from '@/lib/changelog'
import { SITE_URL } from '@/lib/site'

export const dynamic = 'force-static'

// XML element text (same escaping as src/lib/growth/trade-feed.ts); backticks are dropped in the feed.
const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const plain = (s: string) => esc(s.replaceAll('`', ''))

export function GET() {
  const page = `${SITE_URL}/changelog`
  const items = CHANGELOG.map((e) => {
    const link = `${page}#d-${e.date}`
    const html = `<ul>${e.items.map((i) => `<li>${i.replaceAll('`', '')}</li>`).join('')}</ul>${e.films ? `<p><a href="${link}">Watch the films</a></p>` : ''}`
    return `<item><title>${plain(e.title ?? `What's new on ${e.date}`)}</title><link>${link}</link><guid isPermaLink="true">${link}</guid><pubDate>${new Date(`${e.date}T12:00:00Z`).toUTCString()}</pubDate><description>${esc(html)}</description></item>`
  })
  const xml = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>What's new with Ozzy</title><link>${page}</link><description>What changed in Komendly, in Ozzy's words. Newest first.</description>${items.join('')}</channel></rss>`
  return new Response(xml, { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400' } })
}
