import { filmPoster, filmSrc, OZZY_FILMS_DATE, type OzzyFilm } from '@/lib/ozzy-films'
import { ADS_GUARANTEE, PLANS_FOR_SALE, planUsageLine, type AdsPlanTier } from '@/lib/ads/billing-config'
import { DIY_INCLUDES, DIY_PLAN, FOUNDING_SPOTS_LINE, HERO_INCLUDES, HERO_OUTCOME, HERO_PLAN, PUBLIC_OFFER, UNLOCK_LINE } from '@/lib/ads/public-offer'
import { DIY_OUTCOME } from '@/lib/ads/dream-copy'
import { authorUrl, type Author } from '@/lib/authors'
import type { BlogPostMeta, FaqItem } from '@/lib/blog'
import { stripFootnotes } from '@/lib/blog-content'
import { LOGO_URL, ORG_ID, SITE_NAME, SITE_URL, WEBSITE_ID, absoluteUrl } from '@/lib/site'

type JsonLd = Record<string, unknown>

/** Serialize for a <script type="application/ld+json">, escaping `<` so content can't close the tag. */
export function jsonLdString(data: JsonLd): string {
  return JSON.stringify(data).replace(/</g, '\\u003c')
}

export function personId(author: Author): string {
  return `${authorUrl(author)}#person`
}

export function personJsonLd(author: Author): JsonLd {
  return {
    '@type': 'Person',
    '@id': personId(author),
    name: author.name,
    url: authorUrl(author),
    jobTitle: author.jobTitle,
    description: author.bio,
    worksFor: { '@id': ORG_ID },
    ...(author.image ? { image: absoluteUrl(author.image) } : {}),
    ...(author.sameAs.length ? { sameAs: author.sameAs } : {}),
  }
}

export function organizationJsonLd(founder: Author): JsonLd {
  return {
    '@type': 'Organization',
    '@id': ORG_ID,
    name: SITE_NAME,
    url: SITE_URL,
    logo: { '@type': 'ImageObject', url: LOGO_URL },
    founder: { '@type': 'Person', '@id': personId(founder), name: founder.name, url: authorUrl(founder) },
    sameAs: [],
  }
}

export function websiteJsonLd(description: string): JsonLd {
  return { '@type': 'WebSite', '@id': WEBSITE_ID, url: SITE_URL, name: SITE_NAME, description, publisher: { '@id': ORG_ID } }
}

/**
 * Offer text for a plan: the hero plan leads with its outcome and founding price; Ad Department is the DIY plan.
 * Only plans for sale are listed (PLANS_FOR_SALE), so Growth Autopilot drops out while it is paused and the DIY plan leads.
 */
function planOfferDescription(p: AdsPlanTier, creditsLine: string): string {
  if (p.key === HERO_PLAN.key) return `${HERO_OUTCOME} ${PUBLIC_OFFER.heroPrice}/month founding price, locked while subscribed (regular ${PUBLIC_OFFER.heroRegularPrice}/month). Includes ${HERO_INCLUDES}. ${FOUNDING_SPOTS_LINE} ${ADS_GUARANTEE}`
  if (p.key === DIY_PLAN.key) return `${DIY_OUTCOME} ${planUsageLine(p)}: ${DIY_INCLUDES}. ${PUBLIC_OFFER.diyFirstMonth} the first month within ${PUBLIC_OFFER.launchWindowHours} hours of the free ads, then ${PUBLIC_OFFER.diyPrice}/month. ${ADS_GUARANTEE}`
  return `${p.usageMultiple ? `${planUsageLine(p)}, 6 fresh ads every Monday and Ozzy Ad Coach` : creditsLine}. ${ADS_GUARANTEE}`
}

/** Website2ads product entity with real offers from billing-config. */
export function softwareApplicationJsonLd(): JsonLd {
  const dollars = (cents: number) => (cents / 100).toFixed(2)
  return {
    '@type': 'SoftwareApplication',
    '@id': `${SITE_URL}/#website2ads`,
    name: 'Komendly Website2ads',
    alternateName: 'Ozzy, the Komendly AI ad wizard',
    applicationCategory: 'BusinessApplication',
    applicationSubCategory: 'AI ad creative generator',
    operatingSystem: 'Web',
    url: SITE_URL,
    description:
      'Paste a website URL and Ozzy, Komendly’s AI ad wizard, builds on-brand, ready-to-run static and animated ads in 4:5, 1:1 and 9:16 for every stage of awareness.',
    publisher: { '@id': ORG_ID },
    offers: [
      {
        '@type': 'Offer',
        name: 'Free trial',
        price: '0',
        priceCurrency: 'USD',
        description: `${PUBLIC_OFFER.freeAds} free ads from your website. No card required. ${UNLOCK_LINE}.`,
        url: SITE_URL,
      },
      ...PLANS_FOR_SALE.map((p) => ({
        '@type': 'Offer',
        name: `${p.name} plan`,
        price: dollars(p.priceCents),
        priceCurrency: 'USD',
        description: planOfferDescription(p, `${p.monthlyCredits} credits per month`),
        url: `${SITE_URL}/ads/pricing`,
        priceSpecification: {
          '@type': 'UnitPriceSpecification',
          price: dollars(p.priceCents),
          priceCurrency: 'USD',
          billingDuration: 'P1M',
          unitText: 'MONTH',
        },
      })),
    ],
  }
}

/** Ozzy Studio (chat-to-video) product entity: the free video + the shared credit plans. */
export function studioApplicationJsonLd(): JsonLd {
  const dollars = (cents: number) => (cents / 100).toFixed(2)
  const url = `${SITE_URL}/ozzy-studio`
  return {
    '@type': 'SoftwareApplication',
    '@id': `${url}#app`,
    name: 'Ozzy Studio',
    alternateName: 'Komendly Ozzy Studio',
    applicationCategory: 'MultimediaApplication',
    applicationSubCategory: 'AI video ad and motion graphics maker',
    operatingSystem: 'Web',
    url,
    description:
      'Chat with Ozzy, Komendly’s AI wizard, to make video ads, motion graphics and animations, or to edit your own footage with captions. Revise by chatting.',
    publisher: { '@id': ORG_ID },
    offers: [
      {
        '@type': 'Offer',
        name: 'Free video',
        price: '0',
        priceCurrency: 'USD',
        description: '1 free Ozzy Studio video, no watermark. No card required.',
        url,
      },
      ...PLANS_FOR_SALE.map((p) => ({
        '@type': 'Offer',
        name: `${p.name} plan`,
        price: dollars(p.priceCents),
        priceCurrency: 'USD',
        description: planOfferDescription(p, `${p.monthlyCredits} Ozzy credits per month, shared by Ozzy Studio and Ad Packs`),
        url: `${SITE_URL}/pricing`,
        priceSpecification: {
          '@type': 'UnitPriceSpecification',
          price: dollars(p.priceCents),
          priceCurrency: 'USD',
          billingDuration: 'P1M',
          unitText: 'MONTH',
        },
      })),
    ],
  }
}

export function breadcrumbJsonLd(items: Array<{ name: string; path: string }>): JsonLd {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, item: absoluteUrl(it.path) })),
  }
}

export function faqJsonLd(faq: FaqItem[], pageUrl: string): JsonLd | null {
  if (!faq.length) return null
  return {
    '@type': 'FAQPage',
    '@id': `${pageUrl}#faq`,
    mainEntity: faq.map((f) => ({
      '@type': 'Question',
      name: stripFootnotes(f.q),
      acceptedAnswer: { '@type': 'Answer', text: stripFootnotes(f.a) },
    })),
  }
}

/** A bare URL, or a sized image (rendered as an ImageObject). */
export type JsonLdImage = string | { url: string; width?: number; height?: number; caption?: string }

function imageLd(image: JsonLdImage): string | JsonLd {
  if (typeof image === 'string') return absoluteUrl(image)
  const url = absoluteUrl(image.url)
  return {
    '@type': 'ImageObject',
    url,
    contentUrl: url,
    ...(image.width && image.height ? { width: image.width, height: image.height } : {}),
    ...(image.caption ? { caption: image.caption } : {}),
  }
}

export function blogPostingJsonLd(post: BlogPostMeta, author: Author, image: JsonLdImage): JsonLd {
  const url = absoluteUrl(`/blog/${post.slug}`)
  const isComparison = post.type === 'comparison' || post.type === 'alternatives'
  const things = post.competitors.map((name) => ({ '@type': 'Thing', name }))
  return {
    '@type': isComparison ? 'Article' : 'BlogPosting',
    '@id': `${url}#article`,
    headline: post.title,
    description: post.description,
    datePublished: post.date,
    dateModified: post.updated,
    author: { '@type': 'Person', '@id': personId(author), name: author.name, url: authorUrl(author) },
    publisher: { '@type': 'Organization', '@id': ORG_ID, name: SITE_NAME, logo: { '@type': 'ImageObject', url: LOGO_URL } },
    image: imageLd(image),
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    url,
    inLanguage: 'en',
    isPartOf: { '@type': 'Blog', '@id': `${SITE_URL}/blog#blog` },
    ...(post.tags.length ? { keywords: post.tags.join(', ') } : {}),
    ...(post.answer ? { abstract: stripFootnotes(post.answer) } : {}),
    ...(isComparison && things.length ? { about: things, mentions: [{ '@type': 'SoftwareApplication', '@id': `${SITE_URL}/#website2ads`, name: 'Komendly Website2ads' }, ...things] } : {}),
  }
}

/** A product film that is the main media of a page. */
export function videoObjectJsonLd(film: OzzyFilm, pageUrl: string): JsonLd {
  return {
    '@type': 'VideoObject',
    '@id': `${pageUrl}#video`,
    name: film.title,
    description: film.about,
    thumbnailUrl: [absoluteUrl(filmPoster(film))],
    uploadDate: `${film.date ?? OZZY_FILMS_DATE}T12:00:00Z`,
    duration: `PT${film.seconds}S`,
    contentUrl: absoluteUrl(filmSrc(film)),
    publisher: { '@id': ORG_ID },
    inLanguage: 'en',
  }
}

export function itemListJsonLd(posts: BlogPostMeta[]): JsonLd {
  return {
    '@type': 'ItemList',
    itemListElement: posts.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: absoluteUrl(`/blog/${p.slug}`), name: p.title })),
  }
}

export function collectionPageJsonLd(opts: { name: string; description: string; path: string; posts: BlogPostMeta[] }): JsonLd {
  const url = absoluteUrl(opts.path)
  return {
    '@type': 'CollectionPage',
    '@id': url,
    url,
    name: opts.name,
    description: opts.description,
    isPartOf: { '@id': WEBSITE_ID },
    mainEntity: itemListJsonLd(opts.posts),
  }
}

export function blogJsonLd(description: string, posts: BlogPostMeta[]): JsonLd {
  const url = absoluteUrl('/blog')
  return {
    '@type': 'Blog',
    '@id': `${url}#blog`,
    url,
    name: 'The Komendly Journal',
    description,
    publisher: { '@id': ORG_ID },
    blogPost: posts.slice(0, 20).map((p) => ({
      '@type': 'BlogPosting',
      headline: p.title,
      url: absoluteUrl(`/blog/${p.slug}`),
      datePublished: p.date,
      dateModified: p.updated,
    })),
  }
}

export function profilePageJsonLd(author: Author, posts: BlogPostMeta[]): JsonLd {
  const url = authorUrl(author)
  return {
    '@type': 'ProfilePage',
    '@id': url,
    url,
    name: `${author.name}, ${author.jobTitle}`,
    mainEntity: personJsonLd(author),
    hasPart: posts.map((p) => ({ '@type': 'BlogPosting', headline: p.title, url: absoluteUrl(`/blog/${p.slug}`) })),
  }
}

/** Gallery page (/ad-examples/...): CollectionPage whose mainEntity is an ItemList of ImageObjects or links. */
export function galleryPageJsonLd(opts: {
  name: string
  description: string
  path: string
  items: Array<{ name: string; url: string; image?: { url: string; caption: string; width: number; height: number } }>
}): JsonLd {
  const url = absoluteUrl(opts.path)
  return {
    '@type': 'CollectionPage',
    '@id': url,
    url,
    name: opts.name,
    description: opts.description,
    isPartOf: { '@id': WEBSITE_ID },
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: opts.items.length,
      itemListElement: opts.items.map((it, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        ...(it.image
          ? { item: { '@type': 'ImageObject', name: it.name, contentUrl: absoluteUrl(it.image.url), url: absoluteUrl(it.url), caption: it.image.caption, width: it.image.width, height: it.image.height, creditText: it.name } }
          : { url: absoluteUrl(it.url), name: it.name }),
      })),
    },
  }
}

/** Wrap nodes in a single @graph document. Nulls are skipped. */
export function graph(...nodes: Array<JsonLd | null>): JsonLd {
  return { '@context': 'https://schema.org', '@graph': nodes.filter((n): n is JsonLd => n !== null) }
}

/** Free no-sign-up web tool (/tools/<slug>). */
export function freeToolJsonLd(opts: { name: string; description: string; path: string }): JsonLd {
  return {
    '@type': 'WebApplication',
    '@id': `${absoluteUrl(opts.path)}#app`,
    name: opts.name,
    description: opts.description,
    url: absoluteUrl(opts.path),
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Any (web browser)',
    isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  }
}

/** Public aggregate data report: Dataset (with CSV download) + Article, both about the same page. */
export function dataReportJsonLd(opts: {
  path: string; csvPath: string; headline: string; description: string; datePublished: string; dateModified: string;
  temporalCoverage: string; keywords: string[]; variables: string[];
}): JsonLd[] {
  const url = absoluteUrl(opts.path)
  return [
    {
      '@type': 'Dataset',
      '@id': `${url}#dataset`,
      name: opts.headline,
      description: opts.description,
      url,
      keywords: opts.keywords,
      variableMeasured: opts.variables,
      temporalCoverage: opts.temporalCoverage,
      dateModified: opts.dateModified,
      isAccessibleForFree: true,
      license: 'https://creativecommons.org/licenses/by/4.0/',
      creator: { '@id': ORG_ID },
      publisher: { '@id': ORG_ID },
      distribution: [{ '@type': 'DataDownload', encodingFormat: 'text/csv', contentUrl: absoluteUrl(opts.csvPath) }],
    },
    {
      '@type': 'Article',
      '@id': `${url}#article`,
      headline: opts.headline,
      description: opts.description,
      url,
      mainEntityOfPage: url,
      datePublished: opts.datePublished,
      dateModified: opts.dateModified,
      author: { '@id': ORG_ID },
      publisher: { '@id': ORG_ID },
      about: { '@id': `${url}#dataset` },
      isPartOf: { '@id': WEBSITE_ID },
    },
  ]
}
