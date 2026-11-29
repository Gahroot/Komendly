// Shared page shell for the paid-grade freebies (/tools/competitor-ad-teardown, /tools/meta-ads-audit, /tools/ad-score):
// header, the tool, then unique explainer content (what it checks, worked example, how it works / data source, FAQ).
import type { ReactNode } from "react";
import Link from "next/link";
import { JsonLd } from "@/components/json-ld";
import { Breadcrumbs, CtaBlock } from "@/components/ad-examples/parts";
import { fraunces } from "@/components/studio/fonts";
import { StudioFooter } from "@/components/studio/studio-footer";
import { StudioNav } from "@/components/studio/studio-nav";
import { StudioRoot } from "@/components/studio/studio-spell";
import { toolCtaHref } from "@/lib/growth/free-tools-links";
import { absoluteUrl } from "@/lib/site";
import { breadcrumbJsonLd, faqJsonLd, freeToolJsonLd, graph } from "@/lib/seo/jsonld";
import "@/components/studio/studio.css";

export interface FreebiePageProps {
  slug: string;
  name: string;
  description: string;
  h1: string;
  intro: string;
  tool: ReactNode;
  checks: { title: string; items: Array<{ label: string; body: string }> };
  example: { title: string; body: ReactNode };
  how: { title: string; body: ReactNode };
  faq: Array<{ q: string; a: string }>;
  related: Array<{ href: string; label: string }>;
}

export function FreebiePage(p: FreebiePageProps) {
  const path = `/tools/${p.slug}`;
  return (
    <StudioRoot className={`${fraunces.variable} min-h-screen bg-[#0c0820]`}>
      <JsonLd data={graph(freeToolJsonLd({ name: p.name, description: p.description, path }), breadcrumbJsonLd([{ name: "Home", path: "/" }, { name: "Free tools", path: "/tools" }, { name: p.name, path }]), faqJsonLd(p.faq, absoluteUrl(path)))} />
      <StudioNav signedIn={false} />
      <main className="px-4 sm:px-6">
        <header className="mx-auto max-w-3xl pt-8 text-center sm:pt-14">
          <div className="flex justify-center"><Breadcrumbs items={[{ name: "Home", href: "/" }, { name: "Free tools", href: "/tools" }, { name: p.name }]} /></div>
          <h1 className="font-display mt-5 text-balance text-[2.1rem] font-medium leading-[1.05] tracking-[-0.025em] sm:text-5xl">{p.h1}</h1>
          <p className="mx-auto mt-5 max-w-2xl text-muted-foreground sm:text-lg">{p.intro}</p>
        </header>
        <section className="mx-auto mt-10 max-w-3xl" aria-label={p.name}>{p.tool}</section>
        <section className="mx-auto mt-16 max-w-3xl" aria-labelledby="checks-title">
          <h2 id="checks-title" className="font-display text-2xl font-medium sm:text-3xl">{p.checks.title}</h2>
          <ul className="mt-5 space-y-3">
            {p.checks.items.map((c) => <li key={c.label} className="rounded-xl border border-border p-4"><p className="font-medium">{c.label}</p><p className="mt-1 text-sm text-muted-foreground">{c.body}</p></li>)}
          </ul>
        </section>
        <section className="mx-auto mt-14 max-w-3xl" aria-labelledby="example-title">
          <h2 id="example-title" className="font-display text-2xl font-medium sm:text-3xl">{p.example.title}</h2>
          <div className="mt-4 space-y-3 text-muted-foreground">{p.example.body}</div>
        </section>
        <section className="mx-auto mt-14 max-w-3xl" aria-labelledby="how-title">
          <h2 id="how-title" className="font-display text-2xl font-medium sm:text-3xl">{p.how.title}</h2>
          <div className="mt-4 space-y-3 text-sm text-muted-foreground">{p.how.body}</div>
        </section>
        <section className="mx-auto mt-14 max-w-3xl" aria-labelledby="faq-title">
          <h2 id="faq-title" className="font-display text-2xl font-medium sm:text-3xl">Questions</h2>
          <div className="mt-6 divide-y divide-border rounded-xl border border-border">
            {p.faq.map((f) => <details key={f.q} className="px-5 py-4"><summary className="cursor-pointer list-none font-medium">{f.q}</summary><p className="mt-2 text-sm text-muted-foreground">{f.a}</p></details>)}
          </div>
        </section>
        <nav className="mx-auto mt-12 max-w-3xl" aria-label="More free tools">
          <h2 className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--studio-gold)]">Pairs well with</h2>
          <ul className="mt-3 flex flex-wrap gap-2">
            {p.related.map((r) => <li key={r.href}><Link href={r.href} className="inline-flex rounded-full border border-border px-3.5 py-1.5 text-sm text-muted-foreground hover:text-foreground">{r.label}</Link></li>)}
            <li><Link href="/tools" className="inline-flex rounded-full px-3.5 py-1.5 text-sm text-[var(--studio-gold)] hover:underline">All free tools</Link></li>
          </ul>
        </nav>
        <div className="py-16"><CtaBlock title="Get 10 free ads from your website" campaign={p.slug} content="end" label="Make my free ads" href={toolCtaHref(p.slug, "end")} /></div>
      </main>
      <StudioFooter />
    </StudioRoot>
  );
}

/** Shown in place of a tool when its kill switch is off. */
export function FreebieOff() {
  return <p className="rounded-xl border border-border p-6 text-center text-muted-foreground">This tool is taking a short break. Back soon! Ozzy can still make you 10 free ads from your website.</p>;
}
