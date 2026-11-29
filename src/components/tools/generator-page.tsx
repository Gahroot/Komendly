// Server page for the /tools generator pages: working tool first, then the page's own content (src/lib/growth/organic/generators.ts).
import type { Metadata } from "next";
import Link from "next/link";
import { Faq, PageShell, RelatedLinks, linkCls } from "@/components/resources/shell";
import { TemplateGrid } from "@/components/resources/tool-page";
import { GeneratorTool, ListingTool } from "./generator-tool";
import { ThirtyDaysTool } from "./thirty-days-tool";
import { listingFacts, quickListingDrafts, type AdDraft, type GeneratorSlug } from "@/lib/growth/organic/brand-preview";
import { BRAND_TEMPLATE_LAYOUTS, BRAND_TEMPLATE_SIZES, brandedTemplateSvg } from "@/lib/growth/organic/brand-templates";
import { GENERATORS, SAMPLE_LISTING, SAMPLE_PLAN_START, SHARED_COPY, getGenerator, type DemoBrand, type GeneratorPage } from "@/lib/growth/organic/generators";
import { PLAN_KIND_LABEL, build30DayPlan, parseStart } from "@/lib/growth/organic/thirty-days";
import { toolCtaHref } from "@/lib/growth/free-tools-links";
import { freeToolsEnabled } from "@/lib/growth/free-tools-server";
import { absoluteUrl } from "@/lib/site";
import { breadcrumbJsonLd, faqJsonLd, freeToolJsonLd, graph } from "@/lib/seo/jsonld";

export function generatorMetadata(slug: GeneratorSlug): Metadata {
  const g = getGenerator(slug)!;
  return { title: g.title, description: g.description, alternates: { canonical: g.path }, openGraph: { title: g.title, description: g.description, url: g.path } };
}

function DemoCard({ demo }: { demo: DemoBrand }) {
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-xl border border-border p-4">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={demo.logo} alt="" width={48} height={48} loading="lazy" className="size-12 rounded-full bg-white object-contain p-0.5" />
      <div className="min-w-0 flex-1"><p className="font-medium">{demo.name}</p><p className="text-sm text-muted-foreground">{demo.town} · <a href={`/demo-sites/${demo.slug}/`} className={linkCls} rel="nofollow">see the demo site</a></p></div>
      <ul className="flex gap-2" aria-label="Colors the tool found">{demo.colors.map((c) => <li key={c}><span className="block size-8 rounded-lg border border-white/20" style={{ background: c }} title={c} /></li>)}</ul>
    </div>
  );
}

function StaticDrafts({ drafts }: { drafts: AdDraft[] }) {
  return (
    <ol className="mt-4 grid gap-3 sm:grid-cols-3">
      {drafts.map((d, i) => (
        <li key={i} className="rounded-xl border border-border p-4">
          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--studio-gold)]">{d.angle}</p>
          <p className="mt-2 font-medium">{d.headline}</p>
          {d.primaryText && <p className="mt-1 text-sm text-muted-foreground">{d.primaryText}</p>}
          <p className="mt-2 text-xs text-muted-foreground">Button: {d.cta}</p>
        </li>
      ))}
    </ol>
  );
}

function Example({ g }: { g: GeneratorPage }) {
  const ex = g.example;
  let drafts = ex.drafts;
  let extra: React.ReactNode = null;
  if (g.variant === "listing") {
    drafts = quickListingDrafts(SAMPLE_LISTING);
    extra = <p className="mt-3 text-sm text-muted-foreground">Typed in: {listingFacts(SAMPLE_LISTING)}. Notes: {SAMPLE_LISTING.highlights}</p>;
  }
  if (g.variant === "calendar") {
    const week = build30DayPlan("landscapers", parseStart(SAMPLE_PLAN_START)).filter((d) => d.freeWeek);
    extra = <ol className="mt-4 space-y-2">{week.map((d) => <li key={d.day} className="rounded-lg border border-border px-4 py-3 text-sm"><span className="font-mono text-xs text-[var(--studio-gold)]">Day {d.day} · {PLAN_KIND_LABEL[d.kind]}</span><p className="font-medium">{d.title}</p><p className="text-muted-foreground">{d.idea}</p></li>)}</ol>;
  }
  if (g.variant === "templates" && ex.demo) {
    const sq = BRAND_TEMPLATE_SIZES[0]!;
    const brand = { name: ex.demo.name, colors: [...ex.demo.colors], logoUrl: ex.demo.logo, imageUrl: null };
    extra = <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">{BRAND_TEMPLATE_LAYOUTS.map((l, i) => {
      const d = drafts[i % drafts.length]!;
      return <li key={l.id}><div className="overflow-hidden rounded-lg border border-border [&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: brandedTemplateSvg(l.id, sq, brand, { headline: l.id === "review" ? "" : d.headline, line: d.primaryText, cta: d.cta }) }} /><p className="mt-1 text-xs text-muted-foreground">{l.name}</p></li>;
    })}</ul>;
    drafts = [];
  }
  return (
    <section className="mt-14" aria-labelledby="example-title">
      <h2 id="example-title" className="font-display text-2xl font-medium sm:text-3xl">{ex.heading}</h2>
      <p className="mt-3 text-muted-foreground">{ex.lead}</p>
      <p className="mt-2 text-xs text-muted-foreground">{SHARED_COPY.exampleLabel}</p>
      {ex.demo && <div className="mt-4"><DemoCard demo={ex.demo} /></div>}
      {extra}
      {drafts.length > 0 && <StaticDrafts drafts={drafts} />}
      <p className="mt-4 text-sm text-muted-foreground">{ex.after}</p>
    </section>
  );
}

export async function GeneratorPageView({ slug }: { slug: GeneratorSlug }) {
  const g = getGenerator(slug)!;
  const on = await freeToolsEnabled();
  const fallbackHref = toolCtaHref(slug, "result");
  const crumbs = [{ name: "Home", href: "/" }, { name: "Free tools", href: "/tools" }, { name: g.name }];
  const tool = g.variant === "listing" ? <ListingTool fallbackHref={fallbackHref} />
    : g.variant === "calendar" ? <ThirtyDaysTool fallbackHref={fallbackHref} />
    : <GeneratorTool slug={slug} variant={g.variant} button={g.button} fallbackHref={fallbackHref} />;
  return (
    <PageShell crumbs={crumbs} h1={g.h1} intro={g.intro} campaign={slug}
      jsonLd={graph(freeToolJsonLd({ name: g.name, description: g.description, path: g.path }), breadcrumbJsonLd([{ name: "Home", path: "/" }, { name: "Free tools", path: "/tools" }, { name: g.name, path: g.path }]), faqJsonLd(g.faq, absoluteUrl(g.path)))}>
      <section aria-label={g.name}>
        {on ? tool : <p className="rounded-xl border border-border p-6 text-center text-muted-foreground">This tool is on a short break. Back soon! <Link href={fallbackHref} className={linkCls}>You can still get 10 free ads from your website.</Link></p>}
      </section>
      <section className="mt-14" aria-labelledby="makes-title">
        <h2 id="makes-title" className="font-display text-2xl font-medium sm:text-3xl">What it makes</h2>
        <ul className="mt-4 list-disc space-y-2 pl-5 text-muted-foreground">{g.makes.map((m) => <li key={m}>{m}</li>)}</ul>
        <p className="mt-3 text-sm text-muted-foreground">{SHARED_COPY.publish}</p>
      </section>
      <Example g={g} />
      {g.specs && (
        <section className="mt-14" aria-labelledby="specs-title">
          <h2 id="specs-title" className="font-display text-2xl font-medium sm:text-3xl">{g.specs.heading}</h2>
          <div className="mt-4 overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-left text-sm"><tbody>{g.specs.rows.map((r) => <tr key={r[0]} className="border-t border-border first:border-t-0"><td className="px-4 py-2 font-medium">{r[0]}</td><td className="px-4 py-2 font-mono text-xs">{r[1]}</td><td className="px-4 py-2 text-muted-foreground">{r[2]}</td></tr>)}</tbody></table>
          </div>
        </section>
      )}
      <section className="mt-14" aria-labelledby="steps-title">
        <h2 id="steps-title" className="font-display text-2xl font-medium sm:text-3xl">How to use it</h2>
        <ol className="mt-4 list-decimal space-y-2 pl-5 text-muted-foreground">{g.steps.map((s) => <li key={s}>{s}</li>)}</ol>
      </section>
      {slug === "ad-templates" && (
        <section className="mt-14" aria-labelledby="plain-title">
          <h2 id="plain-title" className="font-display text-2xl font-medium sm:text-3xl">Plain templates</h2>
          <p className="mt-2 mb-4 text-sm text-muted-foreground">No brand, no photo. Fill in the [brackets] yourself.</p>
          <TemplateGrid />
        </section>
      )}
      <Faq items={g.faq} />
      <section className="mt-12 rounded-xl border border-border p-5 text-sm text-muted-foreground" aria-labelledby="made-title">
        <h2 id="made-title" className="font-medium text-foreground">How this page was made</h2>
        <p className="mt-2">{g.howMade}</p>
      </section>
      <RelatedLinks items={[...g.related.map((r) => { const x = GENERATORS.find((y) => y.slug === r)!; return { href: x.path, label: x.name }; }), { href: "/ad-examples", label: "Ad examples by industry" }, { href: "/tools", label: "All free tools" }]} />
    </PageShell>
  );
}
