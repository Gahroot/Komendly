import type { Metadata } from "next";
import Link from "next/link";
import { Rss } from "lucide-react";
import { JsonLd } from "@/components/json-ld";
import { Breadcrumbs, CtaButton } from "@/components/ad-examples/parts";
import { OzzyLazy } from "@/components/ozzy/OzzyLazy";
import { fraunces } from "@/components/studio/fonts";
import { StudioFooter } from "@/components/studio/studio-footer";
import { StudioNav } from "@/components/studio/studio-nav";
import { StudioRoot } from "@/components/studio/studio-spell";
import { ChangelogFilms, ChangelogNewFilms } from "@/components/ozzy-films/changelog-films";
import { CHANGELOG } from "@/lib/changelog";
import { breadcrumbJsonLd, graph } from "@/lib/seo/jsonld";
import "@/components/studio/studio.css";

const TITLE = "What's new with Ozzy";
const DESCRIPTION = "Ozzy's own notes on what changed in Komendly, newest first: new features, better ads, faster and steadier ad packs, new free tools and offers, in plain English.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/changelog", types: { "application/rss+xml": "/changelog/feed.xml" } },
  openGraph: { title: TITLE, description: DESCRIPTION, url: "/changelog" },
  twitter: { title: TITLE, description: DESCRIPTION },
};

/** "2026-11-30" -> "November 30, 2026" (UTC, so the day never shifts). */
function longDate(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" });
}

/** Backticks in a bullet name a button, plan or page: show them as small gold chips. */
function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split("`").map((part, i) =>
        i % 2 ? (
          <span key={i} className="rounded-md border border-[oklch(0.88_0.08_70/0.25)] bg-[oklch(0.2_0.07_295/0.7)] px-1.5 py-0.5 font-mono text-[0.85em] text-[var(--studio-gold)] [box-decoration-break:clone] [overflow-wrap:anywhere]">{part}</span>
        ) : (
          part
        ),
      )}
    </>
  );
}

export default function ChangelogPage() {
  return (
    <StudioRoot className={`${fraunces.variable} min-h-screen overflow-x-hidden bg-[#0c0820]`}>
      <JsonLd data={graph(breadcrumbJsonLd([{ name: "Home", path: "/" }, { name: TITLE, path: "/changelog" }]))} />
      <StudioNav signedIn={false} />
      <main className="px-4 sm:px-6">
        <header className="mx-auto max-w-3xl pt-8 text-center sm:pt-14">
          <div className="flex justify-center"><Breadcrumbs items={[{ name: "Home", href: "/" }, { name: "What's new" }]} /></div>
          <div className="mt-6 flex justify-center" aria-hidden>
            <OzzyLazy size={120} perch="ledge" speech={false} pose={{ form: "joyful", expression: "happy", motion: "wave" }} />
          </div>
          <h1 className="font-display mt-4 text-balance text-[2.3rem] font-medium leading-[1.05] tracking-[-0.025em] sm:text-6xl">{TITLE}</h1>
          <p className="mx-auto mt-5 max-w-2xl text-pretty text-muted-foreground sm:text-lg">
            Hi, I&apos;m Ozzy. Every time I get better at making your ads, I write it down here. Newest first.
          </p>
          <p className="mt-4 text-sm">
            <a href="/changelog/feed.xml" className="inline-flex items-center gap-1.5 text-muted-foreground transition-colors hover:text-foreground">
              <Rss className="size-4" aria-hidden /> Follow along with the RSS feed
            </a>
          </p>
        </header>

        <ol className="mx-auto mt-12 max-w-3xl space-y-10">
          {CHANGELOG.map((entry) => (
            <li key={entry.date}>
              <section aria-labelledby={`d-${entry.date}`} className="rounded-2xl border border-[oklch(0.88_0.08_70/0.16)] bg-[linear-gradient(180deg,#2a1846,#1a0f30)] p-5 shadow-[0_20px_50px_-20px_#000c] sm:p-7">
                <h2 id={`d-${entry.date}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <time dateTime={entry.date} className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--studio-gold)]">{longDate(entry.date)}</time>
                  {entry.title && <span className="font-display text-2xl font-medium tracking-[-0.01em]">{entry.title}</span>}
                </h2>
                <ul className="mt-4 space-y-3">
                  {entry.items.map((item, i) => (
                    <li key={i} className="flex gap-3 text-[15px] leading-relaxed text-[oklch(0.9_0.02_300)]">
                      <span className="mt-[0.6em] size-1.5 shrink-0 rounded-full bg-[var(--studio-gold)]" aria-hidden />
                      <span className="min-w-0"><Rich text={item} /></span>
                    </li>
                  ))}
                </ul>
                {entry.films === "tour" ? <ChangelogFilms /> : entry.films === "new" ? <ChangelogNewFilms /> : null}
              </section>
            </li>
          ))}
        </ol>

        <div className="mx-auto mt-14 flex max-w-3xl flex-col items-center gap-3 text-center">
          <p className="text-muted-foreground">Want to see what I can make for your business?</p>
          <CtaButton href="/#studio-url">Make my free ads</CtaButton>
          <Link href="/blog" className="text-sm text-muted-foreground transition-colors hover:text-foreground">Or read the Journal</Link>
        </div>
      </main>
      <StudioFooter />
    </StudioRoot>
  );
}
