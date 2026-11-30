import { loadIndustryExamples, loadIndexableIndustryLinks } from '@/lib/growth/industry-examples-server';
import { tradeFeed } from '@/lib/growth/trade-feed';
export const revalidate = 3600;
export async function GET() {
  const [pages, content] = await Promise.all([loadIndexableIndustryLinks(), loadIndustryExamples()]);
  const approved = new Map(content.map(x => [x.industry, x.content.intro]));
  return new Response(tradeFeed(pages.map(p => ({ ...p, intro: approved.get(p.slug) }))), {headers: {'Content-Type':'application/rss+xml; charset=utf-8'}});
}
