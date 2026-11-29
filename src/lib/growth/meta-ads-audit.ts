// Meta ads audit (/tools/meta-ads-audit; /tools/meta-ad-check redirects here). Pure TS (no Next/Prisma).
// Input = the Meta Ad Check scan (AdCheckReport from the engine: the Page's live ads in the public US Ad Library).
// Output = a 100-point score where every point maps to one rule below, a comparison with the trade's benchmark from the
// Ad Library snapshot (adlib-report-data.json via tradeBenchmark, with its collection date) and 3-5 specific fixes.
import { SIGNALS, type AdlibReport } from "./adlib-report";
import type { AdlibAd } from "./adlib-scan";
import { benchmarkPath, benchmarkTrades, tradeBenchmark } from "./organic/benchmarks";

export const AUDIT_TOOL_SLUG = "meta-ads-audit" as const;
/** A live ad that started more than this many days ago is stale. */
export const AUDIT_STALE_DAYS = 60;
/** "Fresh" = at least one live ad started within this many days. */
export const AUDIT_FRESH_DAYS = 30;
export const AUDIT_MIN_FIXES = 3;
export const AUDIT_MAX_FIXES = 5;

export type AuditCheckId = "live" | "volume" | "stale" | "fresh" | "formats" | "offer";

/** Published rubric (100 points). `rule` is shown on the tool page as-is. */
export const AUDIT_RUBRIC: ReadonlyArray<{ id: AuditCheckId; label: string; max: number; rule: string }> = [
  { id: "live", label: "Ads running now", max: 15, rule: "15 points if the Meta Ad Library shows at least 1 active ad for your Page in the US." },
  { id: "volume", label: "Enough ads at once", max: 20, rule: "20 points if you run more live ads than the median advertiser in your trade (at least 2). 10 points if you match the median." },
  { id: "stale", label: "No stale ads", max: 25, rule: `25 points if no live ad started more than ${AUDIT_STALE_DAYS} days ago. 10 points if some are older but at least one is newer. 0 if every ad is older.` },
  { id: "fresh", label: "A recent new ad", max: 15, rule: `15 points if at least one live ad started in the last ${AUDIT_FRESH_DAYS} days.` },
  { id: "formats", label: "Format mix", max: 10, rule: "10 points for 2 or more formats (image, video, carousel). 5 points for 1 format." },
  { id: "offer", label: "An offer in the ad", max: 15, rule: "15 points if at least one live ad names an offer: something free, a dollar price, a % off or deal words. Same rule as the Ad Library report." },
];

const OFFER_SIGNALS = SIGNALS.filter((s) => ["free", "price", "percent", "deal"].includes(s.id));
export const hasOffer = (a: Pick<AdlibAd, "body" | "headline">) => OFFER_SIGNALS.some((s) => s.re.test(`${a.headline ?? ""}\n${a.body ?? ""}`));

export interface AuditBenchmark {
  /** Trade slug (benchmark page), or null for the all-trades figures. */
  slug: string | null;
  label: string;
  advertisers: number;
  medianLiveAds: number;
  medianDays: number;
  offerShare: number;
  collectedOn: string;
  path: string;
}

/** Benchmark picker options (trades with enough advertisers to have a benchmark page). */
export const auditTradeOptions = (r: AdlibReport) => benchmarkTrades(r).map((t) => ({ slug: t.slug, label: t.label }));

/** The trade's figures when it has a benchmark, else the all-trades figures. Never invents a number. */
export function auditBenchmark(r: AdlibReport, slug?: string | null): AuditBenchmark {
  const b = slug ? tradeBenchmark(r, slug) : null;
  if (b) return { slug: b.trade.slug, label: b.trade.label, advertisers: b.trade.advertisers, medianLiveAds: b.trade.medianLiveAds, medianDays: b.trade.medianDays, offerShare: b.trade.offerShare, collectedOn: r.collectedOn, path: benchmarkPath(b.trade.slug) };
  return { slug: null, label: "local service businesses", advertisers: r.advertisers, medianLiveAds: r.liveAds.median, medianDays: r.runDays.median, offerShare: r.signals.offerShare, collectedOn: r.collectedOn, path: "/reports/local-service-meta-ads" };
}

export interface AuditCheck { id: AuditCheckId; label: string; points: number; max: number; pass: boolean; fact: string }
export interface AuditAdRow { adArchiveId: string; snapshotUrl: string; startedAt: string; runDays: number; format: AdlibAd["format"]; stale: boolean; offer: boolean; firstLine: string }

export interface MetaAdsAudit {
  pageName: string;
  pageId: string;
  scannedAt: string;
  liveCount: number;
  oldestDays: number | null;
  newestDays: number | null;
  staleCount: number;
  offerCount: number;
  formatMix: Record<AdlibAd["format"], number>;
  score: number;
  checks: AuditCheck[];
  benchmark: AuditBenchmark;
  /** Plain comparison lines against the benchmark (each names the snapshot date). */
  comparison: string[];
  fixes: string[];
  ads: AuditAdRow[];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const firstLine = (a: AdlibAd) => { const t = ((a.body ?? "").split(/\n+/).find((l) => l.trim()) ?? a.headline ?? "").replace(/\s+/g, " ").trim(); return t.length > 120 ? `${t.slice(0, 119).trimEnd()}…` : t; };

/** Pure: audit one Page's live ads. `total` = Meta's active-ad count (can exceed the ads embedded in the scan). */
export function auditAds(input: { pageName: string; pageId: string; scannedAt: string; ads: AdlibAd[]; total?: number }, bench: AuditBenchmark): MetaAdsAudit {
  const ads = input.ads;
  const liveCount = ads.length ? Math.max(input.total ?? ads.length, ads.length) : 0;
  const has = liveCount > 0;
  const oldest = has ? Math.max(...ads.map((a) => a.runDays)) : null;
  const newest = has ? Math.min(...ads.map((a) => a.runDays)) : null;
  const stale = ads.filter((a) => a.runDays > AUDIT_STALE_DAYS);
  const offers = ads.filter(hasOffer);
  const formatMix: Record<AdlibAd["format"], number> = { image: 0, video: 0, carousel: 0, unknown: 0 };
  for (const a of ads) formatMix[a.format]++;
  const formats = (["image", "video", "carousel"] as const).filter((f) => formatMix[f] > 0);
  const median = bench.medianLiveAds;
  const above = Math.max(2, Math.floor(median) + 1);
  const meet = Math.max(1, Math.ceil(median));
  const rub = (id: AuditCheckId) => AUDIT_RUBRIC.find((r) => r.id === id)!;
  const c = (id: AuditCheckId, points: number, fact: string): AuditCheck => ({ id, label: rub(id).label, points, max: rub(id).max, pass: points === rub(id).max, fact });
  const checks: AuditCheck[] = [
    c("live", has ? 15 : 0, has ? `${plural(liveCount, "active ad")} in the US Ad Library.` : "No active ads in the US Ad Library."),
    c("volume", liveCount >= above ? 20 : liveCount >= meet ? 10 : 0, `${plural(liveCount, "live ad")}. The median ${bench.label} advertiser runs ${median}.`),
    c("stale", !has ? 0 : stale.length === 0 ? 25 : stale.length < ads.length ? 10 : 0, !has ? "No live ads to check." : stale.length ? `${plural(stale.length, "live ad")} started more than ${AUDIT_STALE_DAYS} days ago (oldest: ${oldest} days).` : `Every live ad started ${AUDIT_STALE_DAYS} days ago or less (oldest: ${oldest} days).`),
    c("fresh", newest !== null && newest <= AUDIT_FRESH_DAYS ? 15 : 0, newest !== null ? `Newest live ad started ${plural(newest, "day")} ago.` : "No live ads to check."),
    c("formats", formats.length >= 2 ? 10 : formats.length === 1 ? 5 : 0, formats.length ? `Formats: ${formats.map((f) => `${f} (${formatMix[f]})`).join(", ")}.` : "No live ads to check."),
    c("offer", offers.length ? 15 : 0, has ? `${offers.length} of ${plural(ads.length, "ad")} name an offer.` : "No live ads to check."),
  ];
  const src = `Ad Library snapshot of ${bench.advertisers} advertisers, ${bench.collectedOn}`;
  const comparison = [
    `You run ${plural(liveCount, "live ad")}. The median ${bench.label} advertiser runs ${median} (${src}).`,
    ...(oldest !== null ? [`Your oldest live ad started ${plural(oldest, "day")} ago. The median ${bench.label} advertiser had been running ads for ${bench.medianDays} days.`] : []),
    `${bench.offerShare}% of ${bench.label} advertisers name an offer in their ad. ${has ? `${offers.length} of your ${plural(ads.length, "ad")} do.` : "You have no live ad to compare."}`,
  ];
  return {
    pageName: input.pageName, pageId: input.pageId, scannedAt: input.scannedAt, liveCount, oldestDays: oldest, newestDays: newest, staleCount: stale.length,
    offerCount: offers.length, formatMix, score: checks.reduce((s, x) => s + x.points, 0), checks, benchmark: bench, comparison,
    fixes: auditFixes({ has, liveCount, above, stale, ads, newest, formats, offers: offers.length, bench }),
    ads: [...ads].sort((a, b) => b.runDays - a.runDays).map((a) => ({ adArchiveId: a.adArchiveId, snapshotUrl: a.snapshotUrl, startedAt: a.startedAt, runDays: a.runDays, format: a.format, stale: a.runDays > AUDIT_STALE_DAYS, offer: hasOffer(a), firstLine: firstLine(a) })),
  };
}

function auditFixes(o: { has: boolean; liveCount: number; above: number; stale: AdlibAd[]; ads: AdlibAd[]; newest: number | null; formats: string[]; offers: number; bench: AuditBenchmark }): string[] {
  const out: string[] = [];
  if (!o.has) {
    out.push("Start with 3 ads, each with a different first line, so you can see which one people answer.");
    out.push(`Name an offer in each one (a free quote, a price or a deal). ${o.bench.offerShare}% of ${o.bench.label} advertisers do.`);
    out.push("Use two formats from day one: an image ad and a short video or carousel.");
    return out;
  }
  if (o.stale.length) {
    const s = [...o.stale].sort((a, b) => b.runDays - a.runDays)[0]!;
    out.push(`Replace ${o.stale.length === 1 ? "your ad" : `your ${o.stale.length} ads`} older than ${AUDIT_STALE_DAYS} days (oldest: ${s.runDays} days, since ${s.startedAt}). Keep the offer, change the picture and first line.`);
  }
  if (!o.offers) out.push(`Add an offer to your ads: something free, a price or a deal. None of your live ads name one; ${o.bench.offerShare}% of ${o.bench.label} advertisers do.`);
  if (o.newest !== null && o.newest > AUDIT_FRESH_DAYS) out.push(`Launch one new ad this week. Your newest ad is ${o.newest} days old.`);
  if (o.liveCount < o.above) out.push(`Run at least ${o.above} ads at once with different first lines, so Meta can show the one that works best.`);
  if (o.formats.length < 2) {
    const missing = (["image", "video", "carousel"] as const).filter((f) => !o.formats.includes(f));
    out.push(`Add a${missing[0] === "image" ? "n" : ""} ${missing[0]} ad. All your live ads are ${o.formats[0] ?? "one"} ads.`);
  }
  const fillers = [
    "Write a first line that names who the ad is for, like \"Homeowners in [your town]\".",
    "End each ad with one clear action, like \"Book your free quote\", not \"Learn more\".",
    "Put a new ad next to your longest runner every 2-4 weeks and keep the one that gets more replies.",
  ];
  for (const f of fillers) if (out.length < AUDIT_MIN_FIXES) out.push(f);
  return out.slice(0, AUDIT_MAX_FIXES);
}
