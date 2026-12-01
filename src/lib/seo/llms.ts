import { ADS_GUARANTEE, ADS_TOPUPS, PLAN_TERMS, PLANS_FOR_SALE, planUsageLine } from '@/lib/ads/billing-config'
import { AUTOPILOT_SELLING, DIY_INCLUDES, DIY_PLAN, DIY_PRICE_LINE, FOUNDING_SPOTS_LINE, FREE_PACK_LINE, HERO_INCLUDES, HERO_OUTCOME, HERO_PLAN, HERO_PRICE_LINE, LEAD_PLAN, PUBLIC_OFFER, UNLOCK_LINE } from '@/lib/ads/public-offer'
import { DIY_OUTCOME } from '@/lib/ads/dream-copy'
import { CATEGORIES, type BlogPostMeta } from '@/lib/blog'
import { stripFootnotes } from '@/lib/blog-content'
import { SITE_URL } from '@/lib/site'
import { FREE_TOOLS } from '@/lib/growth/free-tools'
import { organicLlmsLines } from '@/lib/growth/organic/llms'
import { AUDIENCES, audiencePath } from '@/lib/growth/audiences'
import { INTEGRATIONS, statusLine } from '@/lib/integrations'
import { STUDIO_MAX_SECONDS, STUDIO_PRICE } from '@/lib/studio/contracts'

const usd = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`

/** Main plan line: Growth Autopilot (done for you) only while it is on sale; otherwise Ozzy Ad Department (LEAD_PLAN). */
const mainPlanSummary = () =>
  AUTOPILOT_SELLING
    ? `${HERO_PRICE_LINE}; ${HERO_OUTCOME.charAt(0).toLowerCase()}${HERO_OUTCOME.slice(1)}`
    : `${DIY_PRICE_LINE} (first month only within ${PUBLIC_OFFER.launchWindowHours} hours of the free ads). ${DIY_OUTCOME}`

/** Product facts, all derived from billing-config and the public pricing page. */
export function productFacts(): string[] {
  return [
    'Komendly turns a website URL into on-brand, ready-to-run ad creatives (static and animated) via Ozzy, its AI ad wizard.',
    ...(AUTOPILOT_SELLING
      ? [
          `Main paid plan (done for you): ${HERO_PRICE_LINE}. ${HERO_OUTCOME} Includes ${HERO_INCLUDES}. ${FOUNDING_SPOTS_LINE} Ad spend is paid by the business directly to Meta and never goes over its monthly limit. No guaranteed results.`,
          `Do-it-yourself plan: ${DIY_PRICE_LINE} (first month only within ${PUBLIC_OFFER.launchWindowHours} hours of the free ads): ${DIY_INCLUDES}.`,
        ]
      : [`Main paid plan (do it yourself, the business posts the ads): ${DIY_PRICE_LINE} (first month only within ${PUBLIC_OFFER.launchWindowHours} hours of the free ads): ${DIY_INCLUDES}. Price stays the same while subscribed. No guaranteed results.`]),
    `Free pack: ${FREE_PACK_LINE}. ${UNLOCK_LINE} (one free pack per website, device and network).`,
    `Other monthly plans: ${PLANS_FOR_SALE.filter((p) => p.key !== HERO_PLAN.key && p.key !== LEAD_PLAN.key && p.key !== DIY_PLAN.key).map((p) => `${p.name} ${usd(p.priceCents)}/month (${p.usageMultiple ? `${planUsageLine(p)}; 6 fresh ads every Monday; Ozzy Ad Coach${p.key === 'agency' ? '; 3 testimonial videos a month' : ''}` : `${p.monthlyCredits} credits`})`).join(', ')}.`,
    'Ad sizes: 4:5, 1:1 and 9:16. Ads cover all 5 awareness stages.',
    '1 credit = 1 static ad in one size; an animated ad costs 5 credits.',
    `${PLAN_TERMS}`,
    `One-time credit top-ups: ${ADS_TOPUPS.map((t) => `${t.credits} credits ${usd(t.priceCents)}`).join(', ')}.`,
    ADS_GUARANTEE,
    `Ozzy Studio (${SITE_URL}/ozzy-studio): chat with Ozzy to make video ads, motion graphics and animations, or edit your own footage with captions. 1 free video (no watermark), no card. A new video costs ${STUDIO_PRICE.newShort} credits (${STUDIO_PRICE.newLong} over ${STUDIO_PRICE.longOverSeconds}s); ${STUDIO_PRICE.includedRevisions} revisions included, then ${STUDIO_PRICE.revision} credit each. Videos up to ${STUDIO_MAX_SECONDS.free}s free, ${STUDIO_MAX_SECONDS.paid}s on paid plans. Credits are shared with ad packs.`,
    'Second product: AI video testimonials (https://www.komendly.com/testimonials) turn written customer reviews into AI-avatar videos.',
  ]
}

/** Ozzy Studio facts, from the Studio contract. */
export function studioFacts(): string[] {
  return [
    `What it is: a chat app at ${SITE_URL}/ozzy-studio. Tell Ozzy what you want; he streams his reply, shows each step, and delivers the video in the chat.`,
    'What you can make: promos, hype ads, logo animations, edits of your own footage with captions, launch videos, and reviews turned into motion graphics.',
    `Uploads: video, images and audio; up to 500 MB on paid plans, 200 MB on the free video.`,
    'No watermark on any video, free or paid. You own the videos you make.',
    'Referral: give a friend 2 free Studio videos; you get 1 more free video when they join.',
  ]
}

function postLine(p: BlogPostMeta): string {
  return `- [${p.title}](${SITE_URL}/blog/${p.slug}): ${stripFootnotes(p.answer ?? p.description)}`
}

/** Indexable /ad-examples industry pages listed in llms.txt. */
export interface GalleryLink {
  slug: string
  plural: string
  count: number
  /** Engine-written sample ads for fictional demo businesses (clearly labelled on the page). */
  samples?: number
  /** Hand-written trade playbook on the page (hooks, offers, copy templates, budget guidance). */
  guide?: boolean
}

/** Indexable /ad-examples intent pages (platform/format/occasion/combo) listed in llms.txt. */
export interface IntentLink { path: string; h1: string; also: string }

/** Data report line (only when indexable). */
export interface ReportLink { path: string; ads: number; sites: number }

/** Ad Library data report + indexable trade leaderboards (only when the report is indexable). */
export interface AdlibLink { path: string; advertisers: number; month: string; medianDays: number; medianLiveAds: number; leaderboards: ReadonlyArray<{ path: string; label: string; advertisers: number }> }

export function buildLlmsTxt(posts: BlogPostMeta[], galleries: readonly GalleryLink[] = [], report: ReportLink | null = null, intents: readonly IntentLink[] = [], adlib: AdlibLink | null = null): string {
  const sections = CATEGORIES.map((c) => {
    const inCat = posts.filter((p) => c.types.includes(p.type))
    return inCat.length ? `## Blog: ${c.name}\n\n${inCat.map(postLine).join('\n')}` : ''
  }).filter(Boolean)
  return [
    '# Komendly',
    '',
    `> Komendly turns a website into on-brand, ready-to-run static and animated ads with Ozzy, its AI ad wizard. Try it free: ${PUBLIC_OFFER.freeAds} ads from your website, no card required. Main plan: ${mainPlanSummary()}`,
    '',
    '## Product facts',
    '',
    ...productFacts().map((f) => `- ${f}`),
    '',
    '## Key pages',
    '',
    `- [Free ad studio (homepage)](${SITE_URL}/): paste a website URL to get free ads`,
    `- [Ozzy Studio](${SITE_URL}/ozzy-studio): make video ads, motion graphics and footage edits by chatting with Ozzy; 1 free video`,
    `- [Remix any ad](${SITE_URL}/remix): paste a link to any ad (TikTok, Reels, YouTube Shorts, Facebook, X) and Ozzy rebuilds its hook, pacing and style for your brand, never its footage, logos or words; first video free`,
    `- [Pricing](${SITE_URL}/pricing): one plan for Ozzy Studio, Ad Packs and Testimonials`,
    AUTOPILOT_SELLING
      ? `- [Ads pricing](${SITE_URL}/ads/pricing): ${PUBLIC_OFFER.heroName} (${PUBLIC_OFFER.heroPlanName}, ${PUBLIC_OFFER.heroPrice}/month founding price, ${PUBLIC_OFFER.foundingSpots} founding spots), ${PUBLIC_OFFER.diyName} (do it yourself, ${PUBLIC_OFFER.diyPrice}/month), other plans, credits and the free pack`
      : `- [Ads pricing](${SITE_URL}/ads/pricing): ${PUBLIC_OFFER.diyName} (do it yourself, ${PUBLIC_OFFER.diyFirstMonth} first month within ${PUBLIC_OFFER.launchWindowHours} hours of the free ads, then ${PUBLIC_OFFER.diyPrice}/month), other plans, credits and the free pack`,
    `- [Partner program](${SITE_URL}/partners): web designers, freelancers and agencies earn 30% of what referred clients pay for 12 months`,
    `- [Ad of the week](${SITE_URL}/ad-of-the-week): real customer ads made with Komendly, featured weekly`,
    `- [Examples](${SITE_URL}/examples): Ozzy Studio animated ads, Ad Pack static ads and a video testimonial, all made with Komendly`,
    `- [Ozzy for AI agents](${SITE_URL}/agents): let Claude, Cursor, ChatGPT or scripts make Studio videos and ad packs via the Komendly MCP server (https://www.komendly.com/api/mcp; add it as a connector and sign in) or the \`komendly\` CLI (personal API key), on the same plan and credits`,
    ...AUDIENCES.map((x) => `- [${x.name}](${SITE_URL}${audiencePath(x.slug)}): ${x.description}`),
    `- [Embed widget](${SITE_URL}/developers/embed): add a "Make ads from your website" box to any site`,
    `- [Integrations](${SITE_URL}/integrations): use Komendly from ChatGPT, Claude, Cursor, the CLI or a Shopify store`,
    ...INTEGRATIONS.map((i) => `- [${i.title}](${SITE_URL}/integrations/${i.slug}): ${i.description} ${statusLine(i.slug)}`),
    `- [Facebook ad examples by industry](${SITE_URL}/ad-examples): real customer ads made with Komendly, shared with permission, plus what works per industry`,
    ...(report ? [`- [Facebook ad creative statistics](${SITE_URL}${report.path}): original, daily-updated data on ${report.ads} ads made from ${report.sites} real small-business websites (headline length, questions, numbers and offers, CTA verbs, brand colours, image sizes), with a free CSV`] : []),
    ...(adlib ? [`- [State of Local Service Meta Ads](${SITE_URL}${adlib.path}): original data from the public Meta Ad Library (collected ${adlib.month}) on ${adlib.advertisers} US local service advertisers: live ads per advertiser (median ${adlib.medianLiveAds}), how long ads run (median ${adlib.medianDays} days), offers and hook words, by trade and state, with a free CSV`, ...adlib.leaderboards.map((l) => `- [Longest-running ${l.label.toLowerCase()} ads](${SITE_URL}${l.path}): monthly leaderboard from the public Meta Ad Library (n=${l.advertisers} advertisers)`)] : []),
    `- [Free ad tools](${SITE_URL}/tools): free, no-sign-up tools for small-business ads`,
    ...FREE_TOOLS.map((t) => `- [${t.name}](${SITE_URL}/tools/${t.slug}): ${t.description}`),
    ...organicLlmsLines(adlib ? adlib.path : null),
    `- [AI video testimonials](${SITE_URL}/testimonials): turn text reviews into AI-avatar videos`,
    `- [Blog](${SITE_URL}/blog): ad creative, Meta ads and small business marketing`,
    `- [Full blog digest](${SITE_URL}/llms-full.txt): answer and key facts for every post`,
    `- [Terms and refund policy](${SITE_URL}/terms): credits, subscriptions, cancellation and money-back guarantees`,
    `- [Privacy policy](${SITE_URL}/privacy): data collected, cookies, processors and your rights`,
    '',
    '## Ozzy Studio',
    '',
    ...studioFacts().map((f) => `- ${f}`),
    '',
    ...(galleries.length
      ? ['## Ad examples by industry', '', ...galleries.map((g) => `- [Facebook ad examples for ${g.plural}](${SITE_URL}/ad-examples/${g.slug}): ${[g.count ? `${g.count} real customer ads` : '', g.guide ? 'hooks, offers, ad copy templates and budget guidance' : '', g.samples ? `${g.samples} sample ads and what works` : ''].filter(Boolean).join(', ')}`), '']
      : []),
    ...(intents.length ? ['## Ad examples by platform, format, occasion and trade', '', ...intents.map((x) => `- [${x.h1}](${SITE_URL}${x.path})${x.also ? `: ${x.also}` : ''}`), ''] : []),
    ...sections.flatMap((s) => [s, '']),
  ].join('\n')
}

export function buildLlmsFullTxt(posts: BlogPostMeta[]): string {
  const blocks = posts.map((p) => {
    const lines = [
      `## ${p.title}`,
      '',
      `URL: ${SITE_URL}/blog/${p.slug}`,
      `Published: ${p.date.slice(0, 10)}. Updated: ${p.updated.slice(0, 10)}. Author: ${p.author}.`,
      '',
      stripFootnotes(p.answer ?? p.description),
    ]
    if (p.keyTakeaways.length) lines.push('', 'Key facts:', ...p.keyTakeaways.map((k) => `- ${stripFootnotes(k)}`))
    if (p.faq.length) lines.push('', 'FAQ:', ...p.faq.map((f) => `- Q: ${stripFootnotes(f.q)}\n  A: ${stripFootnotes(f.a)}`))
    if (p.sources.length) lines.push('', 'Sources:', ...p.sources.map((s) => `- [${s.id}] ${s.title}${s.publisher ? `, ${s.publisher}` : ''}: ${s.url}`))
    return lines.join('\n')
  })
  return ['# Komendly: full blog digest', '', '## Product facts', '', ...productFacts().map((f) => `- ${f}`), '', '## Ozzy Studio', '', ...studioFacts().map((f) => `- ${f}`), '', ...blocks.flatMap((b) => [b, ''])].join('\n')
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

const IMAGE_TYPES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif' }

/** media:content (+ media:description for the alt text) for a post's hero image. */
function rssImage(img: NonNullable<BlogPostMeta['image']>): string {
  const url = img.src.startsWith('http') ? img.src : `${SITE_URL}${img.src}`
  const type = IMAGE_TYPES[img.src.split('?')[0].split('.').pop()?.toLowerCase() ?? '']
  const size = img.width && img.height ? ` width="${img.width}" height="${img.height}"` : ''
  return `      <media:content url="${esc(url)}" medium="image"${type ? ` type="${type}"` : ''}${size}>
        <media:description type="plain">${esc(img.alt)}</media:description>
      </media:content>
`
}

export function buildRss(posts: BlogPostMeta[]): string {
  const items = posts
    .map(
      (p) => `    <item>
      <title>${esc(p.title)}</title>
      <link>${SITE_URL}/blog/${p.slug}</link>
      <guid isPermaLink="true">${SITE_URL}/blog/${p.slug}</guid>
      <pubDate>${new Date(p.date).toUTCString()}</pubDate>
      <dc:creator>${esc(p.author)}</dc:creator>
      <description>${esc(stripFootnotes(p.answer ?? p.description))}</description>
${p.tags.map((t) => `      <category>${esc(t)}</category>`).join('\n')}
${p.image ? rssImage(p.image) : ''}    </item>`,
    )
    .join('\n')
  const lastBuild = posts.map((p) => p.updated).sort().at(-1)
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/">
  <channel>
    <title>The Komendly Journal</title>
    <link>${SITE_URL}/blog</link>
    <description>Ad creative, Meta ads, social proof and marketing for small businesses.</description>
    <language>en</language>
${lastBuild ? `    <lastBuildDate>${new Date(lastBuild).toUTCString()}</lastBuildDate>\n` : ''}    <atom:link href="${SITE_URL}/blog/feed.xml" rel="self" type="application/rss+xml"/>
${items}
  </channel>
</rss>
`
}
