import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Breadcrumbs, CtaBlock } from "@/components/ad-examples/parts";
import { ChipLinks, Faq, PaidNote, TemplateAdCard } from "@/components/ad-examples/playbook-parts";
import { Cards, DemoAd, h2 } from "@/components/ad-examples/niche-parts";
import { MakeYoursUrlBox } from "@/components/ad-examples/url-box";
import { JsonLd } from "@/components/json-ld";
import { fraunces } from "@/components/studio/fonts";
import { StudioFooter } from "@/components/studio/studio-footer";
import { StudioNav } from "@/components/studio/studio-nav";
import { StudioRoot } from "@/components/studio/studio-spell";
import { galleryCtaHref } from "@/lib/ads/industries";
import { SEASONAL_TRADES, seasonalTradePage } from "@/lib/growth/seasonal-trade-pages";
import { absoluteUrl } from "@/lib/site";
import { breadcrumbJsonLd, faqJsonLd, graph } from "@/lib/seo/jsonld";
import "@/components/studio/studio.css";

// /seasonal/<season>/<trade>: hand-written seasonal ad plan for one trade. Static, only the combos in SEASONAL_TRADES.
export const dynamicParams = false;
export function generateStaticParams() {
  return SEASONAL_TRADES.map((x) => ({ season: x.season, trade: x.trade }));
}

type Props = { params: Promise<{ season: string; trade: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { season, trade } = await params;
  const p = seasonalTradePage(season, trade);
  if (!p) return {};
  return {
    title: p.title,
    description: p.description,
    alternates: { canonical: p.path },
    openGraph: { title: p.title, description: p.description, url: p.path, ...(p.demo ? { images: [{ url: absoluteUrl(p.demo.src), width: 800, height: 800, alt: p.demo.alt }] } : {}) },
  };
}

export default async function Page({ params }: Props) {
  const { season, trade } = await params;
  const p = seasonalTradePage(season, trade);
  if (!p) notFound();
  const s = p.seasonDef;
  const crumbs = [{ name: "Home", path: "/" }, { name: "Seasonal", path: "/seasonal" }, { name: s.name, path: p.hubPath }, { name: p.industry.plural, path: p.path }];
  const campaign = `seasonal-${s.key}-${p.trade}`;

  return (
    <StudioRoot className={`${fraunces.variable} min-h-screen bg-[#0c0820]`}>
      <JsonLd data={graph(breadcrumbJsonLd(crumbs), faqJsonLd(p.faq, absoluteUrl(p.path)))} />
      <StudioNav signedIn={false} />
      <main>
        <header className="mx-auto max-w-3xl px-4 pt-8 text-center sm:px-6 sm:pt-14">
          <div className="flex justify-center"><Breadcrumbs items={crumbs.map((c, n) => (n === crumbs.length - 1 ? { name: c.name } : { name: c.name, href: c.path }))} /></div>
          <h1 className="font-display mt-5 text-balance text-[2.1rem] font-medium leading-[1.05] tracking-[-0.025em] sm:text-6xl">{p.h1}</h1>
          <p className="mx-auto mt-5 max-w-2xl text-pretty text-base text-muted-foreground sm:text-lg">{p.intro}</p>
          <div className="mx-auto mt-7 w-full max-w-xl" role="group" aria-label={`Make ${s.name} ads for your business`}>
            <p className="font-display text-xl font-medium sm:text-2xl">Get this season&apos;s ads made for you</p>
            <div className="mt-3"><MakeYoursUrlBox id="season-url-hero" href={galleryCtaHref(campaign, "hero")} label="Make my free ads" /></div>
            <p className="mt-2 text-xs text-muted-foreground">Paste your website. Ozzy, Komendly&apos;s AI ad maker, makes 10 free Facebook and Instagram ads in your brand. No card. You post them yourself.</p>
          </div>
        </header>

        <section className="mx-auto mt-16 max-w-5xl px-4 sm:px-6" aria-labelledby="angles">
          <h2 id="angles" className={h2}>{s.name} angles for {p.industry.plural}</h2>
          <Cards items={p.angles} />
        </section>

        <section className="mx-auto mt-16 grid max-w-5xl gap-10 px-4 sm:px-6 md:grid-cols-2" aria-label="Offers and timing">
          <div>
            <h2 className={h2}>Offer ideas</h2>
            <ul className="mt-4 space-y-2.5 text-muted-foreground">{p.offers.map((o) => <li key={o}>{o}</li>)}</ul>
            <p className="mt-3 text-sm text-muted-foreground">Advertise only offers you run. Say what&apos;s included and give each one an end date.</p>
          </div>
          <div>
            <h2 className={h2}>When to start</h2>
            <ol className="mt-4 space-y-3">{p.timing.map((t) => <li key={t.when} className="text-muted-foreground"><span className="font-medium text-foreground/90">{t.when}: </span>{t.what}</li>)}</ol>
          </div>
        </section>

        <section className="mx-auto mt-16 max-w-5xl px-4 sm:px-6" aria-labelledby="concepts">
          <h2 id="concepts" className={h2}>5 example ad concepts</h2>
          <p className="mt-3 max-w-3xl text-sm text-muted-foreground">Ozzy wrote these as templates. They aren&apos;t real companies or customer ads, and they claim no results. Fill the brackets with your business, town, prices and dates.</p>
          <ul className="mt-6 grid gap-5 md:grid-cols-2 lg:grid-cols-3">{p.concepts.map((a) => <TemplateAdCard key={a.hook} ad={a} />)}</ul>
          {p.demo && <div className="mt-8"><DemoAd src={p.demo.src} alt={p.demo.alt} note={p.demo.note} /></div>}
        </section>

        <section className="mx-auto mt-16 max-w-3xl px-4 sm:px-6" aria-labelledby="avoid">
          <h2 id="avoid" className={h2}>Skip these</h2>
          <ul className="mt-4 space-y-2.5 text-muted-foreground">{p.avoid.map((a) => <li key={a}>{a}</li>)}</ul>
        </section>

        <div className="mt-16 px-4 sm:px-6">
          <CtaBlock title={`Your ${s.name.toLowerCase()} ads, made from your website`} campaign={campaign} content="mid" label="Make my free ads" href={galleryCtaHref(campaign, "mid")} />
        </div>
        <PaidNote />

        <Faq items={p.faq} />

        <section className="mx-auto mt-16 max-w-5xl px-4 pb-20 sm:px-6" aria-label="Keep exploring">
          <ChipLinks title="Keep exploring" links={p.links} />
        </section>
      </main>
      <StudioFooter />
    </StudioRoot>
  );
}
