import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { JsonLd } from "@/components/json-ld";
import { Breadcrumbs, CtaBlock, CtaButton } from "@/components/ad-examples/parts";
import { fraunces } from "@/components/studio/fonts";
import { StudioFooter } from "@/components/studio/studio-footer";
import { StudioNav } from "@/components/studio/studio-nav";
import { StudioRoot } from "@/components/studio/studio-spell";
import { loadGalleryAds, summarizeIndustries } from "@/lib/ads/gallery";
import { galleryCtaHref } from "@/lib/ads/industries";
import { loadIndexableIndustryLinks } from "@/lib/growth/industry-examples-server";
import { KIND_LABEL } from "@/components/ad-examples/gallery-landing";
import { GALLERY_PAGES } from "@/lib/growth/ad-pages";
import { CATEGORIES as TRADE_CATEGORIES, IDEAS_BASE, angleLabel, categoryAngles, ideasPath, tradesIn } from "@/lib/growth/trade-playbooks";
import { breadcrumbJsonLd, galleryPageJsonLd, graph } from "@/lib/seo/jsonld";
import "@/components/studio/studio.css";

// Programmatic SEO hub: industries with real, consented customer ads. ISR hourly (data cached 1h in gallery.ts).
export const revalidate = 3600;

const DESCRIPTION = "Real Facebook and Instagram ads made by small businesses with Komendly, grouped by industry. Shared with permission. Browse by business type, then make yours free.";

export const metadata: Metadata = {
  title: "Facebook Ad Examples by Industry: real small-business ads",
  description: DESCRIPTION,
  alternates: { canonical: "/ad-examples", types: { "application/rss+xml": "/ad-examples/feed.xml" } },
  openGraph: { title: "Facebook ad examples by industry", description: DESCRIPTION, url: "/ad-examples" },
};

export default async function AdExamplesHub() {
  const industries = summarizeIndustries(await loadGalleryAds());
  const total = industries.reduce((n, x) => n + x.count, 0);
  const withAds = new Set(industries.map((x) => x.industry.slug));
  const guides = (await loadIndexableIndustryLinks()).filter((g) => !withAds.has(g.slug) && !g.guide);
  return (
    <StudioRoot className={`${fraunces.variable} min-h-screen bg-[#0c0820]`}>
      <JsonLd
        data={graph(
          galleryPageJsonLd({
            name: "Facebook ad examples by industry",
            description: DESCRIPTION,
            path: "/ad-examples",
            items: industries.filter((x) => x.indexable).map((x) => ({ name: `Facebook ad examples for ${x.industry.plural}`, url: `/ad-examples/${x.industry.slug}` })),
          }),
          breadcrumbJsonLd([{ name: "Home", path: "/" }, { name: "Ad examples", path: "/ad-examples" }]),
        )}
      />
      <StudioNav signedIn={false} />
      <main>
        <section className="mx-auto max-w-3xl px-4 pt-8 text-center sm:px-6 sm:pt-14" aria-labelledby="hub-title">
          <div className="flex justify-center"><Breadcrumbs items={[{ name: "Home", href: "/" }, { name: "Ad examples" }]} /></div>
          <h1 id="hub-title" className="font-display mt-5 text-balance text-[2.3rem] font-medium leading-[1.05] tracking-[-0.025em] sm:text-6xl">Facebook ad examples, by industry</h1>
          <p className="mx-auto mt-5 max-w-2xl text-pretty text-base text-muted-foreground sm:text-lg">
            Real ads small businesses made from their own websites with Komendly. We show them with permission. Pick your industry and steal the ideas.
          </p>
          <p className="mt-3 text-sm"><a href="/ad-examples/feed.xml" className="text-[var(--studio-gold)] underline">Follow new trade ad examples by RSS</a></p>
          {total > 0 && <p className="mt-4 font-mono text-xs uppercase tracking-[0.14em] text-[var(--studio-gold)]">{total} real {total === 1 ? "ad" : "ads"} · {industries.length} {industries.length === 1 ? "industry" : "industries"}</p>}
          <div className="mt-7 flex justify-center"><CtaButton href={galleryCtaHref("hub", "hero")}>Make yours free</CtaButton></div>
        </section>

        {industries.length > 0 ? (
          <section className="mx-auto mt-14 max-w-6xl px-4 sm:px-6" aria-labelledby="industries-title">
            <h2 id="industries-title" className="sr-only">Industries</h2>
            <ul className="grid grid-cols-2 gap-3 sm:gap-5 md:grid-cols-3 lg:grid-cols-4">
              {industries.map((x, i) => (
                <li key={x.industry.slug}>
                  <Link href={`/ad-examples/${x.industry.slug}`} className="group block space-y-2.5">
                    <div className="studio-frame overflow-hidden rounded-xl p-1.5">
                      <div className="relative aspect-[4/5] overflow-hidden rounded-md bg-white/5">
                        <Image src={x.hero.src} alt={`${x.hero.brandName} ad: ${x.hero.headline}`} fill sizes="(min-width: 1024px) 270px, (min-width: 768px) 30vw, 46vw" priority={i < 2} className="object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
                      </div>
                    </div>
                    <div className="px-1">
                      <p className="font-display text-lg font-medium capitalize leading-tight group-hover:text-[var(--studio-gold)] sm:text-xl">{x.industry.plural}</p>
                      <p className="text-sm text-muted-foreground">{x.count} real {x.count === 1 ? "ad" : "ads"}</p>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : (
          <section className="mx-auto mt-12 max-w-xl px-4 text-center sm:px-6">
            <Image src="/brand/ozzy-explorer-focused.png" alt="" width={120} height={120} unoptimized className="mx-auto [image-rendering:pixelated]" />
            <p className="mt-4 text-muted-foreground">Ozzy is collecting the first examples. Make your ads and share your favourite. We may feature it here.</p>
          </section>
        )}

        {guides.length > 0 && (
          <section className="mx-auto mt-16 max-w-5xl px-4 sm:px-6" aria-labelledby="guides-title">
            <h2 id="guides-title" className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--studio-gold)]">What works by industry, with sample ads</h2>
            <ul className="mt-4 flex flex-wrap gap-2">
              {guides.map((g) => (
                <li key={g.slug}><Link href={`/ad-examples/${g.slug}`} className="inline-flex rounded-full border border-border px-3.5 py-1.5 text-sm capitalize text-muted-foreground transition-colors hover:border-[var(--studio-gold)] hover:text-foreground">{g.plural}</Link></li>
              ))}
            </ul>
          </section>
        )}

        <section className="mx-auto mt-16 max-w-5xl px-4 sm:px-6" aria-labelledby="trades-title">
          <h2 id="trades-title" className="font-display text-2xl font-medium tracking-[-0.02em] sm:text-3xl">Ad examples and ideas by trade</h2>
          <p className="mt-2 text-sm text-muted-foreground">Hooks, offers, copy templates and budget guidance for US local service businesses. <Link href={IDEAS_BASE} className="text-[var(--studio-gold)] hover:underline">All ad ideas</Link></p>
          <div className="mt-6 grid gap-8 sm:grid-cols-2">
            {TRADE_CATEGORIES.map((c) => (
              <div key={c.slug}>
                <h3 className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--studio-gold)]"><Link href={ideasPath(c.slug)} className="hover:underline">{c.label}</Link></h3>
                <ul className="mt-3 flex flex-wrap gap-2">
                  {tradesIn(c.slug).map((p) => <li key={p.slug}><Link href={`/ad-examples/${p.slug}`} className="inline-flex rounded-full border border-border px-3 py-1 text-sm capitalize text-muted-foreground transition-colors hover:border-[var(--studio-gold)] hover:text-foreground">{p.term}</Link></li>)}
                </ul>
                <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                  {categoryAngles(c.slug).map((a) => <li key={a.path}><Link href={a.path} className="text-muted-foreground hover:text-foreground">{angleLabel(a.angle)}</Link></li>)}
                </ul>
              </div>
            ))}
          </div>
        </section>

        <section className="mx-auto mt-16 grid max-w-5xl gap-8 px-4 sm:grid-cols-2 sm:px-6" aria-label="Browse ad examples by platform, format and occasion">
          {(["platform", "format", "occasion", "combo"] as const).map((k) => (
            <div key={k}>
              <h2 className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--studio-gold)]">{KIND_LABEL[k]}</h2>
              <ul className="mt-4 flex flex-wrap gap-2">
                {GALLERY_PAGES.filter((p) => p.kind === k).map((p) => (
                  <li key={p.key}><Link href={p.path} className="inline-flex rounded-full border border-border px-3.5 py-1.5 text-sm text-muted-foreground transition-colors hover:border-[var(--studio-gold)] hover:text-foreground">{p.entry.h1}</Link></li>
                ))}
              </ul>
            </div>
          ))}
        </section>

        <p className="mx-auto mt-12 max-w-xl px-4 text-center text-sm text-muted-foreground">Want the numbers? Read our <Link href="/reports/facebook-ad-statistics" className="text-[var(--studio-gold)] hover:underline">Facebook ad creative statistics</Link>: headline length, hooks, CTAs and colours across real small-business ads. Or see the <Link href="/reports/local-service-meta-ads" className="text-[var(--studio-gold)] hover:underline">State of Local Service Meta Ads</Link> report and the <Link href="/ad-examples/longest-running" className="text-[var(--studio-gold)] hover:underline">longest-running local ads by trade</Link>.</p>
        <p className="mx-auto mt-4 max-w-xl px-4 text-center text-sm text-muted-foreground">Writing your own? Try the free <Link href="/tools" className="text-[var(--studio-gold)] hover:underline">ad tools</Link>: headline generator, copy grader, size checker and more.</p>

        <div className="px-4 py-20 sm:px-6">
          <CtaBlock title="Get free ads for your business" campaign="hub" content="end" label="Get my 10 free ads" />
        </div>
      </main>
      <StudioFooter />
    </StudioRoot>
  );
}
