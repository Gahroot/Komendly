import { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { MIN_INDEXABLE_TAG_POSTS, categoryForType, getBlogPost, getBlogPosts, getBlogPostsByTag, getBlogSlugs, getRelatedPosts, postSocialImage, tagSlug } from '@/lib/blog'
import { extractToc, insertAfterSecondSection, stripFootnotes, transformFootnotes } from '@/lib/blog-content'
import { getAuthorBySlug, resolveAuthor } from '@/lib/authors'
import { renderMDX } from '@/lib/mdx'
import { FilmShowcase } from '@/components/ozzy-films/film-showcase'
import { filmById } from '@/lib/ozzy-films'
import { blogPostingJsonLd, breadcrumbJsonLd, faqJsonLd, graph, videoObjectJsonLd } from '@/lib/seo/jsonld'
import { absoluteUrl } from '@/lib/site'
import { BlogPostCard } from '@/components/blog-post-card'
import { JsonLd } from '@/components/json-ld'
import {
  AuthorCard,
  Breadcrumbs,
  Byline,
  EndCta,
  FaqSection,
  InlineCta,
  KeyTakeaways,
  QuickAnswer,
  SourcesList,
  TableOfContents,
} from '@/components/blog/post-parts'

interface PageProps {
  params: Promise<{ slug: string }>
}

export const dynamicParams = false

export async function generateStaticParams() {
  return getBlogSlugs().map((slug) => ({ slug }))
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params
  const post = getBlogPost(slug)
  if (!post) return {}
  const path = `/blog/${post.slug}`
  const image = postSocialImage(post)
  return {
    title: post.title,
    description: post.description,
    authors: [{ name: post.author, url: absoluteUrl(`/blog/author/${post.authorSlug}`) }],
    keywords: [post.primaryKeyword, ...post.secondaryKeywords].filter((k): k is string => Boolean(k)),
    alternates: { canonical: path },
    openGraph: {
      title: post.title,
      description: post.description,
      type: 'article',
      url: path,
      publishedTime: post.date,
      modifiedTime: post.updated,
      authors: [absoluteUrl(`/blog/author/${post.authorSlug}`)],
      tags: post.tags,
      images: [image],
    },
    twitter: {
      card: 'summary_large_image',
      title: post.title,
      description: post.description,
      images: [{ url: image.url, alt: image.alt }],
    },
  }
}

export default async function BlogPostPage({ params }: PageProps) {
  const { slug } = await params
  const post = getBlogPost(slug)
  if (!post) notFound()

  const author = getAuthorBySlug(post.authorSlug) ?? resolveAuthor(post.author)
  const category = categoryForType(post.type)
  const body = transformFootnotes(post.content, post.sources.map((s) => s.id))
  const toc = extractToc(body)
  const showToc = toc.filter((t) => t.depth === 2).length >= 4
  const content = await renderMDX({
    source: insertAfterSecondSection(body, '<InlineCta />'),
    components: { InlineCta: () => <InlineCta slug={post.slug} cta={post.cta} /> },
  })
  const relatedPosts = getRelatedPosts(post, getBlogPosts(), 3)

  const crumbs = [
    { name: 'Home', path: '/' },
    { name: 'Blog', path: '/blog' },
    { name: category.name, path: `/blog/category/${category.slug}` },
    { name: post.title, path: `/blog/${post.slug}` },
  ]
  const url = absoluteUrl(`/blog/${post.slug}`)
  const social = postSocialImage(post)
  const film = post.video ? filmById(post.video) : undefined

  return (
    <main className="relative z-10 px-4 pb-12 pt-10 sm:px-6 sm:pt-16">
      <JsonLd
        data={graph(
          blogPostingJsonLd({ ...post, answer: post.answer && stripFootnotes(post.answer) }, author, { ...social, caption: social.alt }),
          ...(film ? [videoObjectJsonLd(film, url)] : []),
          faqJsonLd(post.faq, url),
          breadcrumbJsonLd(crumbs),
        )}
      />
      <article className="mx-auto max-w-[68ch]">
        <header className="studio-rise mb-10">
          <Breadcrumbs items={[...crumbs.slice(0, -1), { name: post.title }]} />
          <div className="mb-5 flex flex-wrap gap-2">
            {post.tags.map((tag) =>
              // Thin tag hubs are noindex: show the tag but don't link to them
              getBlogPostsByTag(tagSlug(tag)).length >= MIN_INDEXABLE_TAG_POSTS ? (
                <Link key={tag} href={`/blog/tag/${tagSlug(tag)}`} className="spell-chip rounded-full px-2.5 py-1 text-xs font-medium">
                  {tag}
                </Link>
              ) : (
                <span key={tag} className="spell-chip rounded-full px-2.5 py-1 text-xs font-medium">
                  {tag}
                </span>
              ),
            )}
          </div>

          <h1 className="font-display mb-5 text-4xl font-medium leading-[1.1] tracking-[-0.02em] text-foreground sm:text-5xl">
            {post.title}
          </h1>

          <p className="mb-6 text-xl leading-relaxed text-muted-foreground">{post.description}</p>

          <Byline author={author} date={post.date} updated={post.updated} readingTime={post.readingTime} />
        </header>

        {film ? <FilmShowcase className="mb-10" films={[film]} placement={`blog:${post.slug}`} eager /> : null}
        {post.image && !film && (
          <figure className="studio-frame mb-10 rounded-2xl p-3 hover:transform-none">
            <Image
              src={post.image.src}
              alt={post.image.alt}
              width={post.image.width ?? 1600}
              height={post.image.height ?? 900}
              priority
              sizes="(min-width: 768px) 68ch, 100vw"
              className="aspect-video h-auto w-full rounded-md object-cover"
            />
          </figure>
        )}

        {post.answer && <QuickAnswer answer={post.answer} />}
        {post.keyTakeaways.length > 0 && <KeyTakeaways items={post.keyTakeaways} />}
        {showToc && <TableOfContents items={toc} />}

        <div className="text-[17px] leading-[1.75] text-foreground sm:text-[18px]">{content}</div>

        {post.faq.length > 0 && <FaqSection faq={post.faq} />}

        <EndCta slug={post.slug} cta={post.cta} />

        {post.sources.length > 0 && <SourcesList sources={post.sources} />}

        <AuthorCard author={author} />

        <p className="mt-10 text-sm text-muted-foreground">
          Free tools: <Link href="/tools/ad-copy-generator" className="underline hover:text-foreground">ad copy generator</Link>, <Link href="/tools/ad-copy-grader" className="underline hover:text-foreground">ad copy grader</Link>, <Link href="/tools/ad-size-guide" className="underline hover:text-foreground">ad size guide</Link> · <Link href="/ad-examples" className="underline hover:text-foreground">ad examples by industry</Link>
        </p>
      </article>

      {relatedPosts.length > 0 && (
        <section className="mx-auto mt-16 max-w-6xl" aria-labelledby="related-title">
          <h2 id="related-title" className="font-display mb-6 text-3xl font-medium tracking-[-0.015em]">Keep reading</h2>
          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {relatedPosts.map((relatedPost) => (
              <BlogPostCard key={relatedPost.slug} post={relatedPost} />
            ))}
          </div>
        </section>
      )}
    </main>
  )
}
