import { getBlogPosts, getBlogSlugs } from "@/lib/blog";
import { ozzyDataUrl, studioOg } from "@/lib/og/studio-og";

// Generated text card (1200x630 PNG): the social image for posts without a hero image (see postSocialImage).
// Not a file-based opengraph-image on purpose: that would override a post's real hero in og:image.
export const dynamicParams = false;

export function generateStaticParams() {
  return getBlogSlugs().map((slug) => ({ slug }));
}

export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const title = getBlogPosts().find((p) => p.slug === slug)?.title ?? "Komendly Journal";
  return studioOg({ label: "Journal", headline: title, headlineSize: title.length > 60 ? 54 : 66, ozzy: await ozzyDataUrl("creator-focused") });
}
