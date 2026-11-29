import Link from "next/link";
import { ADLIB_REPORT_PATH } from "@/lib/growth/adlib-report";
import type { NicheData, NicheFaq, NichePage } from "@/lib/growth/free-ads-niche";

// Server-only data + advice blocks for the /free-ads/<trade> pages (generated pages and the hand-written roofers page).
// No client JS. Numbers come only from the Ad Library snapshot passed in, each with its collection date.

const H2 = "font-display text-3xl font-medium tracking-[-0.02em] sm:text-4xl";
const LINK = "text-[var(--studio-gold)] underline-offset-4 hover:underline";
const fmtDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const age = (d: number) => (d >= 365 ? `${(d / 365).toFixed(1)} years` : `${d} days`);

export function NicheIntro({ page }: { page: NichePage }) {
  return <p className="mt-6 max-w-2xl text-pretty text-left text-lg leading-relaxed text-foreground/90 sm:text-center">{page.intro}</p>;
}

/** Benchmark numbers for the trade; renders nothing when the trade is under MIN_GROUP advertisers. */
export function NicheDataBlock({ data }: { data: NicheData }) {
  const b = data.bench;
  if (!b) return null;
  const t = b.trade;
  const date = fmtDate(data.collectedOn);
  const stats: Array<[string, string]> = [
    [String(t.advertisers), `${t.label.toLowerCase()} we found running ads`],
    [String(t.medianDays), "median days their sampled ad had been running"],
    [String(t.medianLiveAds), `median live ad${t.medianLiveAds === 1 ? "" : "s"} per advertiser`],
    [`${t.over365Share}%`, "had an ad running a year or more"],
    [`${t.offerShare}%`, "of ad texts mention an offer"],
  ];
  return (
    <section className="mx-auto max-w-5xl px-4 pb-14 sm:px-6" aria-labelledby="data-title">
      <h2 id="data-title" className={H2}>What {t.label.toLowerCase()} run on Facebook today</h2>
      <p className="mt-2 text-lg text-foreground/90">From the public Meta Ad Library, collected {date}. US advertisers with active ads.</p>
      <ul className="mt-6 grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {stats.map(([v, l]) => (
          <li key={l} className="rounded-xl border border-border p-4"><p className="font-display text-3xl text-[var(--studio-gold)]">{v}</p><p className="mt-1 text-base text-foreground/80">{l}</p></li>
        ))}
      </ul>
      <p className="mt-4 text-base text-foreground/80">
        This trade ranks #{b.rank.byAdvertisers} of {b.rank.of} by number of advertisers in our sample. The Ad Library shows no spend or results, so these counts say what advertisers do, not what works.
        {data.benchmark && <> <Link href={data.benchmark} className={LINK}>See the full {t.label.toLowerCase()} benchmark</Link>.</>}
      </p>
    </section>
  );
}

/** Real public ads from the trade's longest-running leaderboard (already redacted), with Ad Library links. */
export function NicheRealAds({ data, who }: { data: NicheData; who: string }) {
  if (data.ads.length < 2) return null;
  return (
    <section className="mx-auto max-w-5xl px-4 pb-14 sm:px-6" aria-labelledby="real-title">
      <h2 id="real-title" className={H2}>Real ads from {who} that keep running</h2>
      <p className="mt-2 text-lg text-foreground/90">Public ads from the Meta Ad Library, still live on {fmtDate(data.collectedOn)}. We hide names, websites, phones and towns. A long run means the owner kept it live. It says nothing about results.</p>
      <ul className="mt-6 grid gap-4 md:grid-cols-3">
        {data.ads.map((e) => (
          <li key={`${e.state}-${e.since}`} className="flex flex-col rounded-xl border border-border bg-white/[0.03] p-5">
            <p className="font-mono text-xs uppercase tracking-[0.12em] text-foreground/70">{e.state} · running since {fmtDate(e.since)} ({age(e.days)})</p>
            <blockquote className="mt-3 text-pretty text-base text-foreground/80">&ldquo;{e.excerpt}&rdquo;</blockquote>
            <p className="mt-3 text-base"><strong className="font-semibold">What it does:</strong> {e.note}</p>
            <a href={e.libraryUrl} rel="nofollow noopener" target="_blank" className={`mt-auto pt-3 text-base ${LINK}`}>See it in the Meta Ad Library</a>
          </li>
        ))}
      </ul>
      {data.leaderboard && <p className="mt-4 text-base text-foreground/80"><Link href={data.leaderboard} className={LINK}>See all the longest-running ads in this trade</Link></p>}
    </section>
  );
}

/** Offers, seasons and Meta policy notes written for the trade. */
export function NicheAdvice({ page }: { page: NichePage }) {
  const cols: Array<[string, string[]]> = [["Offers to try", page.offers], ["When to run them", page.seasons], ...(page.policy.length ? [["Rules to know" as string, page.policy] as [string, string[]]] : [])];
  return (
    <section className="mx-auto max-w-5xl px-4 pb-14 sm:px-6" aria-labelledby="advice-title">
      <h2 id="advice-title" className={H2}>Ad ideas for {page.who}</h2>
      <div className={`mt-6 grid gap-4 ${cols.length === 3 ? "md:grid-cols-3" : "md:grid-cols-2"}`}>
        {cols.map(([title, items]) => (
          <div key={title} className="rounded-xl border border-border p-5">
            <h3 className="text-lg font-semibold">{title}</h3>
            <ul className="mt-2 list-disc space-y-2 pl-5 text-base text-foreground/80">{items.map((x) => <li key={x}>{x}</li>)}</ul>
          </div>
        ))}
      </div>
      {page.policy.length > 0 && <p className="mt-3 text-sm text-foreground/70">This is general guidance, not legal advice. Meta&apos;s rules change, so check its Advertising Standards before you launch.</p>}
    </section>
  );
}

export function NicheFaqBlock({ faq }: { faq: NicheFaq[] }) {
  return (
    <section className="mx-auto max-w-3xl px-4 pb-14 sm:px-6" aria-labelledby="faq-title">
      <h2 id="faq-title" className={H2}>Questions</h2>
      <dl className="mt-6 space-y-6">{faq.map((f) => (<div key={f.q}><dt className="text-lg font-semibold">{f.q}</dt><dd className="mt-1 text-base text-foreground/80">{f.a}</dd></div>))}</dl>
    </section>
  );
}

/** "How this page was made" + hub links (ad examples, benchmark, leaderboard, report). */
export function NicheHowMade({ page, data }: { page: NichePage; data: NicheData }) {
  const links: Array<[string, string]> = [
    ...(page.examples ? [[`/ad-examples/${page.examples}`, "Ad examples for this trade"] as [string, string]] : []),
    ...(data.benchmark ? [[data.benchmark, "Meta ad benchmarks for this trade"] as [string, string]] : []),
    ...(data.leaderboard ? [[data.leaderboard, "Longest-running ads in this trade"] as [string, string]] : []),
    [ADLIB_REPORT_PATH, "State of Local Service Meta Ads"],
    ["/free-ads", "Free ads for every kind of business"],
  ];
  return (
    <section className="mx-auto max-w-3xl px-4 pb-14 sm:px-6" aria-labelledby="made-title">
      <div className="rounded-xl border border-border p-5 text-base text-foreground/80">
        <h2 id="made-title" className="font-display text-xl font-medium text-foreground">How we made this page</h2>
        <p className="mt-2">
          We wrote the offers, seasons, rules and answers for {page.who}, with help from AI, and a person checks them.
          {data.bench ? <> The numbers and real ads come from the public Meta Ad Library, collected {fmtDate(data.collectedOn)} by Komendly. We hide names, websites and phone numbers in the quotes.</> : <> We don&apos;t have an Ad Library sample for this trade yet, so this page shows no numbers.</>}
          {" "}The template ads are made up, not real businesses. Komendly is not part of Meta.
        </p>
        <nav aria-label="Related pages" className="mt-3"><ul className="flex flex-wrap gap-x-4 gap-y-1">{links.map(([href, label]) => <li key={href}><Link href={href} className={LINK}>{label}</Link></li>)}</ul></nav>
      </div>
    </section>
  );
}
