import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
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
import { tradePackHref } from "@/lib/growth/free-ads-trades";
import { IG_SLUGS, IG_SPECS, IG_SPECS_CHECKED, IG_TRADES, igTradePage, instagramPath } from "@/lib/growth/instagram-trade-pages";
import { templatePath } from "@/lib/growth/organic/templates";
import { absoluteUrl } from "@/lib/site";
import { breadcrumbJsonLd, faqJsonLd, graph } from "@/lib/seo/jsonld";
import "@/components/studio/studio.css";

// /ad-examples/<trade>/instagram: hand-written Instagram ad playbook per trade. Static, only the trades in IG_TRADES.
export const dynamicParams = false;
export function generateStaticParams() {
  return IG_SLUGS.map((industry) => ({ industry }));
}

type Props = { params: Promise<{ industry: string }> };
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const p = igTradePage((await params).industry);
  if (!p) return {};
  return {
    title: p.title,
    description: p.description,
    alternates: { canonical: p.path },
    openGraph: { title: p.title, description: p.description, url: p.path, ...(p.demo ? { images: [{ url: absoluteUrl(p.demo.src), width: 800, height: 800, alt: p.demo.alt }] } : {}) },
  };
}

export default async function Page({ params }: Props) {
  const p = igTradePage((await params).industry);
  if (!p) notFound();
  const i = p.industry;
  const crumbs = [{ name: "Home", path: "/" }, { name: "Ad examples", path: "/ad-examples" }, { name: cap(i.plural), path: p.hubPath }, { name: "Instagram", path: p.path }];
  const campaign = `${i.slug}-instagram`;
  const others = IG_TRADES.filter((t) => t.slug !== i.slug).map((t) => ({ href: instagramPath(t.slug), label: t.h1.replace(/^Instagram ad examples for /, "") }));

  return (
    <StudioRoot className={`${fraunces.variable} min-h-screen bg-[#0c0820]`}>
      <JsonLd data={graph(breadcrumbJsonLd(crumbs), faqJsonLd(p.faq, absoluteUrl(p.path)))} />
      <StudioNav signedIn={false} />
      <main>
        <header className="mx-auto max-w-3xl px-4 pt-8 text-center sm:px-6 sm:pt-14">
          <div className="flex justify-center"><Breadcrumbs items={crumbs.map((c, n) => (n === crumbs.length - 1 ? { name: c.name } : { name: c.name, href: c.path }))} /></div>
          <h1 className="font-display mt-5 text-balance text-[2.1rem] font-medium leading-[1.05] tracking-[-0.025em] sm:text-6xl">{p.h1}</h1>
          <p className="mx-auto mt-5 max-w-2xl text-pretty text-base text-muted-foreground sm:text-lg">{p.intro}</p>
          <div className="mx-auto mt-7 w-full max-w-xl" role="group" aria-label="Make these ads for your business">
            <p className="font-display text-xl font-medium sm:text-2xl">Make these for my business</p>
            <div className="mt-3"><MakeYoursUrlBox id="ig-url-hero" href={galleryCtaHref(campaign, "hero")} label="Make my free ads" /></div>
            <p className="mt-2 text-xs text-muted-foreground">Paste your website. Ozzy, Komendly&apos;s AI ad maker, makes 10 free Facebook and Instagram ads in your brand, in feed and Story sizes. No card. You post them yourself.</p>
          </div>
        </header>

        <section className="mx-auto mt-16 max-w-5xl px-4 sm:px-6" aria-labelledby="angles">
          <h2 id="angles" className={h2}>What works for {i.plural} on Instagram</h2>
          <Cards items={p.angles} />
        </section>

        <section className="mx-auto mt-16 max-w-5xl px-4 sm:px-6" aria-labelledby="feed">
          <h2 id="feed" className={h2}>4:5 feed ad examples</h2>
          <p className="mt-3 max-w-3xl text-sm text-muted-foreground">Ozzy wrote these as templates. They aren&apos;t real companies or customer ads, and they claim no results. Fill the brackets with your business, town, offer and photos.</p>
          <div className="mt-6 grid gap-5 md:grid-cols-[1fr_1fr_auto]">
            <ul className="contents">{p.feed.map((a) => <TemplateAdCard key={a.hook} ad={a} />)}</ul>
            {p.demo && <DemoAd src={p.demo.src} alt={p.demo.alt} note={p.demo.note} />}
          </div>
        </section>

        <section className="mx-auto mt-16 max-w-5xl px-4 sm:px-6" aria-labelledby="stories">
          <h2 id="stories" className={h2}>9:16 Story and Reel ideas</h2>
          <ul className="mt-6 grid gap-4 sm:grid-cols-2">
            {p.stories.map((s) => (
              <li key={s.title} className="rounded-xl border border-border p-5">
                <h3 className="font-semibold">{s.title}</h3>
                <ol className="mt-3 space-y-2 text-sm text-muted-foreground">{s.beats.map((b) => <li key={b}>{b}</li>)}</ol>
              </li>
            ))}
          </ul>
        </section>

        <section className="mx-auto mt-16 max-w-5xl px-4 sm:px-6" aria-labelledby="carousels">
          <h2 id="carousels" className={h2}>Carousel ideas</h2>
          <ul className="mt-6 grid gap-4 sm:grid-cols-2">
            {p.carousels.map((c) => (
              <li key={c.title} className="rounded-xl border border-border p-5">
                <h3 className="font-semibold">{c.title}</h3>
                <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-muted-foreground">{c.slides.map((s) => <li key={s}>{s}</li>)}</ol>
              </li>
            ))}
          </ul>
        </section>

        <section className="mx-auto mt-16 grid max-w-5xl gap-10 px-4 sm:px-6 md:grid-cols-2" aria-label="Captions and hashtags">
          <div>
            <h2 className={h2}>Caption notes</h2>
            <ul className="mt-4 space-y-2.5 text-muted-foreground">{p.captionNotes.map((n) => <li key={n}>{n}</li>)}</ul>
            <p className="mt-4 rounded-lg bg-white/5 p-4 text-sm text-foreground/90"><span className="font-medium">Sample caption: </span>{p.captionSample}</p>
          </div>
          <div>
            <h2 className={h2}>Hashtags</h2>
            <ul className="mt-4 flex flex-wrap gap-2">{p.hashtags.map((t) => <li key={t} className="rounded-full border border-border px-3 py-1 font-mono text-xs text-muted-foreground">{t}</li>)}</ul>
            <p className="mt-4 text-sm text-muted-foreground">{p.hashtagNote}</p>
          </div>
        </section>

        <section className="mx-auto mt-16 max-w-5xl px-4 sm:px-6" aria-labelledby="specs">
          <h2 id="specs" className={h2}>Instagram ad sizes and text limits</h2>
          <div className="mt-6 overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead className="bg-white/5 text-foreground/80"><tr><th className="p-3 font-medium">Placement</th><th className="p-3 font-medium">Size</th><th className="p-3 font-medium">Note</th></tr></thead>
              <tbody className="divide-y divide-border text-muted-foreground">{IG_SPECS.map((s) => <tr key={s.format}><td className="p-3 text-foreground/90">{s.format}</td><td className="p-3">{s.size}</td><td className="p-3">{s.note}</td></tr>)}</tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">Checked {IG_SPECS_CHECKED}. Meta changes these at times. See the <Link href="/tools/ad-size-guide" className="text-[var(--studio-gold)] hover:underline">ad size guide</Link> for every placement.</p>
          {p.policy && <p className="mt-4 text-sm text-muted-foreground"><span className="font-medium text-foreground/80">Ad rules to know: </span>{p.policy}</p>}
        </section>

        <section className="mx-auto mt-16 max-w-5xl px-4 sm:px-6" aria-labelledby="templates">
          <h2 id="templates" className={h2}>Free blank templates</h2>
          <p className="mt-3 text-sm text-muted-foreground">{p.template.why} Open the SVG in Canva, Figma or any editor and type over the brackets.</p>
          <ul className="mt-6 flex flex-wrap items-end gap-5">
            {(["portrait", "story"] as const).map((size) => (
              <li key={size}>
                <a href={templatePath(p.template.layout, size)} download className="block w-32 sm:w-40">
                  <Image src={templatePath(p.template.layout, size)} alt={`Blank ${size === "portrait" ? "4:5 feed" : "9:16 Story"} ad template`} width={1080} height={size === "portrait" ? 1350 : 1920} unoptimized loading="lazy" className="h-auto w-full rounded-lg border border-border" />
                  <span className="mt-2 block text-center text-xs text-[var(--studio-gold)]">{size === "portrait" ? "4:5 feed" : "9:16 Story"} · download</span>
                </a>
              </li>
            ))}
          </ul>
        </section>

        <div className="mt-16 px-4 sm:px-6">
          <CtaBlock title={`Get 10 free ads for your ${i.singular} business`} campaign={campaign} content="mid" label="Make my free ads" href={tradePackHref(i.slug, galleryCtaHref(campaign, "mid"))} />
        </div>
        <PaidNote />

        <Faq items={p.faq} />

        <section className="mx-auto mt-16 grid max-w-5xl gap-10 px-4 sm:px-6 md:grid-cols-2" aria-label="Keep exploring">
          <ChipLinks title="More ad examples" links={p.links} />
          <ChipLinks title="Instagram ads for other trades" links={others} />
        </section>
        <div className="pb-20" />
      </main>
      <StudioFooter />
    </StudioRoot>
  );
}
