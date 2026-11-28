import Link from 'next/link'
import { tagSlug } from '@/lib/blog'

/**
 * "All posts" plus a short list of popular tags (only indexable tag hubs, see getPopularTags).
 * `active` is the current tag slug, or null for all posts.
 */
export function BlogTagPills({ tags, active }: { tags: string[]; active: string | null }) {
  const cls =
    'spell-chip rounded-full px-3 py-1.5 text-sm font-medium aria-[current=page]:border-transparent aria-[current=page]:bg-[var(--studio-gold)] aria-[current=page]:text-[#2a0f10]'
  return (
    <nav aria-label="Popular topics" className="mb-10 flex flex-wrap gap-2">
      <Link href="/blog" className={cls} aria-current={active === null ? 'page' : undefined}>
        All posts
      </Link>
      {tags.map((tag) => (
        <Link key={tag} href={`/blog/tag/${tagSlug(tag)}`} className={cls} aria-current={active === tagSlug(tag) ? 'page' : undefined}>
          {tag}
        </Link>
      ))}
    </nav>
  )
}
