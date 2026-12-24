import fs from 'fs'
import path from 'path'
import matter from 'gray-matter'
import readingTime from 'reading-time'
import { resolveAuthor } from './authors'

const BLOG_DIR = path.join(process.cwd(), 'content/blog')

export const POST_TYPES = ['guide', 'comparison', 'alternatives', 'question', 'listicle', 'glossary'] as const
export type PostType = (typeof POST_TYPES)[number]
export type PostCta = 'ads' | 'motion'

export interface FaqItem {
  q: string
  a: string
}

export interface PostSource {
  id: number
  title: string
  publisher?: string
  url: string
  /** ISO date (YYYY-MM-DD) */
  accessed?: string
}

/** Hero image (frontmatter `image`). Legacy posts may give a bare path string; it parses with the post title as alt. */
export interface PostImage {
  src: string
  alt: string
  width?: number
  height?: number
}

export interface BlogPostMeta {
  slug: string
  title: string
  description: string
  /** ISO timestamp, first published */
  date: string
  /** ISO timestamp, last meaningful update (falls back to `date`) */
  updated: string
  /** Display name of the resolved author */
  author: string
  authorSlug: string
  image?: PostImage
  /** Product film shown at the top instead of the hero image (frontmatter `video`, an id from ozzy-films.ts). */
  video?: string
  tags: string[]
  published: boolean
  readingTime: string
  type: PostType
  answer?: string
  keyTakeaways: string[]
  competitors: string[]
  cta: PostCta
  faq: FaqItem[]
  sources: PostSource[]
  primaryKeyword?: string
  secondaryKeywords: string[]
}

export interface BlogPost extends BlogPostMeta {
  content: string
}

/** Blog hubs grouping post types. */
export const CATEGORIES = [
  {
    slug: 'comparisons',
    name: 'Comparisons',
    types: ['comparison', 'alternatives'] as PostType[],
    intro:
      'Side-by-side comparisons of AI ad generators and creative tools, and the best alternatives to popular ones. Prices and features are taken from each vendor’s own pages, with sources and the date we checked.',
  },
  {
    slug: 'guides',
    name: 'Guides',
    types: ['guide', 'listicle', 'glossary'] as PostType[],
    intro:
      'Practical guides to ad creative, Meta (Facebook and Instagram) ads and marketing for small businesses, plus video testimonials and social proof.',
  },
  {
    slug: 'questions',
    name: 'Questions',
    types: ['question'] as PostType[],
    intro: 'Short, direct answers to the questions small businesses ask about ads, ad creative and social proof.',
  },
] as const

export type Category = (typeof CATEGORIES)[number]

export function getCategory(slug: string): Category | undefined {
  return CATEGORIES.find((c) => c.slug === slug)
}

export function categoryForType(type: PostType): Category {
  return CATEGORIES.find((c) => c.types.includes(type)) ?? CATEGORIES[1]
}

// ---------- parsing (pure) ----------

function str(v: unknown): string | undefined {
  if (typeof v === 'string') return v.trim() || undefined
  if (typeof v === 'number') return String(v)
  return undefined
}

function strList(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  return v.map(str).filter((s): s is string => Boolean(s))
}

/** YAML dates arrive as Date objects (unquoted) or strings (quoted). Returns an ISO timestamp or undefined. */
export function toIsoDate(v: unknown): string | undefined {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? undefined : v.toISOString()
  const s = str(v)
  if (!s) return undefined
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString()
}

function parseType(v: unknown): PostType {
  const s = str(v)?.toLowerCase()
  return (POST_TYPES as readonly string[]).includes(s ?? '') ? (s as PostType) : 'guide'
}

function parseFaq(v: unknown): FaqItem[] {
  if (!Array.isArray(v)) return []
  return v.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const rec = item as Record<string, unknown>
    const q = str(rec.q ?? rec.question)
    const a = str(rec.a ?? rec.answer)
    return q && a ? [{ q, a }] : []
  })
}

function parseSources(v: unknown): PostSource[] {
  if (!Array.isArray(v)) return []
  const out = v.flatMap((item, i) => {
    if (!item || typeof item !== 'object') return []
    const rec = item as Record<string, unknown>
    const url = str(rec.url)
    const title = str(rec.title)
    if (!url || !title) return []
    const id = Number(rec.id ?? i + 1)
    const accessed = toIsoDate(rec.accessed)?.slice(0, 10)
    return [{ id: Number.isFinite(id) ? id : i + 1, title, publisher: str(rec.publisher), url, accessed }]
  })
  return out.sort((a, b) => a.id - b.id)
}

function posInt(v: unknown): number | undefined {
  const n = Number(v)
  return Number.isInteger(n) && n > 0 ? n : undefined
}

/** `image: /path.png` (legacy) or `image: {src, alt, width, height}`. Alt falls back to the post title. */
export function parseImage(v: unknown, title: string): PostImage | undefined {
  if (typeof v === 'string') {
    const src = str(v)
    return src ? { src, alt: title } : undefined
  }
  if (!v || typeof v !== 'object') return undefined
  const rec = v as Record<string, unknown>
  const src = str(rec.src ?? rec.url)
  if (!src) return undefined
  const width = posInt(rec.width)
  const height = posInt(rec.height)
  return { src, alt: str(rec.alt) ?? title, ...(width && height ? { width, height } : {}) }
}

/** Turn raw frontmatter + body into post data. `now` is only used when a post has no date at all. */
export function parsePost(slug: string, data: Record<string, unknown>, content: string, now: Date = new Date()): BlogPost {
  // Legacy posts use `publishDate` or only a YYYY-MM-DD filename prefix
  const date = toIsoDate(data.date) ?? toIsoDate(data.publishDate) ?? toIsoDate(/^\d{4}-\d{2}-\d{2}/.exec(slug)?.[0]) ?? now.toISOString()
  const author = resolveAuthor(str(data.author))
  const title = str(data.title) ?? slug
  return {
    slug,
    title,
    description: str(data.description) ?? '',
    date,
    updated: toIsoDate(data.updated) ?? date,
    author: author.name,
    authorSlug: author.slug,
    image: parseImage(data.image, title),
    video: typeof data.video === 'string' && data.video ? data.video : undefined,
    tags: strList(data.tags),
    published: data.published !== false,
    readingTime: readingTime(content).text,
    type: parseType(data.type),
    answer: str(data.answer),
    keyTakeaways: strList(data.key_takeaways),
    competitors: strList(data.competitors),
    cta: str(data.cta) === 'motion' ? 'motion' : 'ads',
    faq: parseFaq(data.faq),
    sources: parseSources(data.sources),
    primaryKeyword: str(data.primary_keyword),
    secondaryKeywords: strList(data.secondary_keywords),
    content,
  }
}

export function parsePostFile(slug: string, raw: string, now?: Date): BlogPost {
  const { data, content } = matter(raw)
  return parsePost(slug, data, content, now)
}

function toMeta(post: BlogPost): BlogPostMeta {
  const { content: _content, ...meta } = post
  void _content
  return meta
}

// ---------- file access & stat-validated cache ----------

interface CachedFile {
  sig: string
  post: BlogPost
}

interface BlogIndex {
  sig: string
  minuteBucket: number
  posts: BlogPostMeta[]
  slugs: string[]
  allTags: string[]
  tagNames: Map<string, string>
  byTag: Map<string, BlogPostMeta[]>
  byAuthor: Map<string, BlogPostMeta[]>
  popularTags: { tag: string; count: number }[]
}

const fileCache = new Map<string, CachedFile>()
let indexCache: BlogIndex | null = null

function postFiles(): string[] {
  if (!fs.existsSync(BLOG_DIR)) return []
  return fs
    .readdirSync(BLOG_DIR)
    .filter((file) => file.endsWith('.mdx') || file.endsWith('.md'))
    .sort()
}

function readPostWithStat(file: string, preSig?: string): { sig: string; post: BlogPost } {
  const full = path.join(BLOG_DIR, file)
  let sig = preSig
  if (!sig) {
    const st = fs.statSync(full)
    sig = `${st.ctimeMs}:${st.mtimeMs}:${st.size}`
  }
  const hit = fileCache.get(file)
  if (hit && hit.sig === sig) return hit
  const slug = file.replace(/\.mdx?$/, '')
  const post = parsePostFile(slug, fs.readFileSync(full, 'utf-8'))
  const entry = { sig, post }
  fileCache.set(file, entry)
  return entry
}

function getIndex(): BlogIndex {
  const minuteBucket = Math.floor(Date.now() / 60_000)
  if (process.env.NODE_ENV === 'production' && indexCache && indexCache.minuteBucket === minuteBucket) {
    return indexCache
  }
  const files = postFiles()
  const sigParts: string[] = new Array(files.length)
  const fileSigs: string[] = new Array(files.length)
  for (let i = 0; i < files.length; i++) {
    const file = files[i]!
    const st = fs.statSync(path.join(BLOG_DIR, file))
    const s = `${st.ctimeMs}:${st.mtimeMs}:${st.size}`
    fileSigs[i] = s
    sigParts[i] = `${file}=${s}`
  }
  const sig = sigParts.join('|')
  if (indexCache && indexCache.sig === sig && indexCache.minuteBucket === minuteBucket) {
    return indexCache
  }

  // Drop stale file entries if posts were deleted or renamed.
  const fileSet = new Set(files)
  for (const key of fileCache.keys()) {
    if (!fileSet.has(key)) fileCache.delete(key)
  }

  const posts: BlogPostMeta[] = []
  for (let i = 0; i < files.length; i++) {
    const { post } = readPostWithStat(files[i]!, fileSigs[i])
    if (post.published) posts.push(toMeta(post))
  }
  posts.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime() || a.slug.localeCompare(b.slug))

  const slugs = posts.map((p) => p.slug)
  const tagNames = new Map<string, string>()
  const byTag = new Map<string, BlogPostMeta[]>()
  const byAuthor = new Map<string, BlogPostMeta[]>()
  const counts = new Map<string, { tag: string; count: number }>()

  for (const post of posts) {
    let authList = byAuthor.get(post.authorSlug)
    if (!authList) byAuthor.set(post.authorSlug, (authList = []))
    authList.push(post)

    const seenPostTags = new Set<string>()
    for (const tag of post.tags) {
      const s = tagSlug(tag)
      if (!tagNames.has(s)) tagNames.set(s, tag)
      if (seenPostTags.has(s)) continue
      seenPostTags.add(s)

      let tagList = byTag.get(s)
      if (!tagList) byTag.set(s, (tagList = []))
      tagList.push(post)

      const cur = counts.get(s)
      counts.set(s, { tag: cur?.tag ?? tag, count: (cur?.count ?? 0) + 1 })
    }
  }

  const allTags = Array.from(tagNames.values()).sort((a, b) => a.localeCompare(b))
  const popularTags = Array.from(counts.values()).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))

  indexCache = { sig, minuteBucket, posts, slugs, allTags, tagNames, byTag, byAuthor, popularTags }
  return indexCache
}

/** All published posts (metadata only), newest first. */
export function getBlogPosts(): BlogPostMeta[] {
  return getIndex().posts.slice()
}

/** A single published post with content, or null (missing or draft). */
export function getBlogPost(slug: string): BlogPost | null {
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(slug)) return null
  const file = [`${slug}.mdx`, `${slug}.md`].find((f) => fs.existsSync(path.join(BLOG_DIR, f)))
  if (!file) return null
  const { post } = readPostWithStat(file)
  return post.published ? post : null
}

/** Slugs of published posts, for static generation. */
export function getBlogSlugs(): string[] {
  return getIndex().slugs.slice()
}

/** Tag pages with fewer posts than this are thin: noindex and kept out of the sitemap. */
export const MIN_INDEXABLE_TAG_POSTS = 2

/** URL-safe tag slug: "Video Testimonials" -> "video-testimonials". */
export function tagSlug(tag: string): string {
  return tag
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export function getBlogPostsByTag(slug: string): BlogPostMeta[] {
  const wanted = tagSlug(decodeURIComponent(slug))
  return getIndex().byTag.get(wanted)?.slice() ?? []
}

/** Tags with at least `min` posts, most-used first (ties alphabetical). */
export function getPopularTags(min = MIN_INDEXABLE_TAG_POSTS, limit = 8): { tag: string; count: number }[] {
  return getIndex().popularTags.filter((t) => t.count >= min).slice(0, limit)
}

/** Unique tags (first-seen spelling per slug), sorted. */
export function getAllTags(): string[] {
  return getIndex().allTags.slice()
}

export function getTagName(slug: string): string | undefined {
  const wanted = tagSlug(decodeURIComponent(slug))
  return getIndex().tagNames.get(wanted)
}

export function getPostsByCategory(category: Category): BlogPostMeta[] {
  return getIndex().posts.filter((p) => category.types.includes(p.type))
}

export function getPostsByAuthor(authorSlug: string): BlogPostMeta[] {
  return getIndex().byAuthor.get(authorSlug)?.slice() ?? []
}

/** Related posts: same type and shared tags rank highest; ties broken by recency. */
export function getRelatedPosts(post: BlogPostMeta, all: BlogPostMeta[], limit = 3): BlogPostMeta[] {
  const tags = new Set(post.tags.map(tagSlug))
  return all
    .filter((p) => p.slug !== post.slug)
    .map((p) => ({ p, score: (p.type === post.type ? 2 : 0) + p.tags.filter((t) => tags.has(tagSlug(t))).length }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || new Date(b.p.date).getTime() - new Date(a.p.date).getTime())
    .slice(0, limit)
    .map((x) => x.p)
}

/** Generated text card used as the social image when a post has no hero image. */
export const POST_CARD_SIZE = { width: 1200, height: 630 } as const
export const postCardPath = (slug: string) => `/blog/${slug}/card`

/** The post's social/structured-data image: its hero, or the generated card as fallback. */
export function postSocialImage(post: Pick<BlogPostMeta, 'slug' | 'title' | 'image'>): { url: string; alt: string; width?: number; height?: number } {
  if (post.image) return { url: post.image.src, alt: post.image.alt, width: post.image.width, height: post.image.height }
  return { url: postCardPath(post.slug), alt: post.title, ...POST_CARD_SIZE }
}

/** Format date for display */
export function formatDate(dateString: string): string {
  return new Date(dateString).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  })
}

/** Blog CTA link with UTM params (see content contract). */
export function ctaHref(slug: string, position: string): string {
  const q = new URLSearchParams({ utm_source: 'blog', utm_medium: 'article', utm_campaign: slug, utm_content: position })
  return `/free-ads?${q.toString()}`
}
