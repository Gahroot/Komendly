import { describe, expect, it } from "vitest";
import { FREEBIE_LIMITS, clientIp, freebieDailyLimit, freebieMessage, freebieRateKey, ungroundedNumbers } from "../freebies";
import { AD_SCORE_RUBRIC, checkRewrite, ctaActions, parseAdScoreInput, scoreAd } from "../ad-score";
import { AUDIT_RUBRIC, auditAds, auditBenchmark, auditTradeOptions } from "../meta-ads-audit";
import { buildTeardown, checkTeardownAi, hookOf, offerOf, parseTeardownInput, parseTeardownResult, placeToScanInput, teardownFacts } from "../ad-teardown";
import { ADLIB_SNAPSHOT } from "../adlib-report-server";
import type { AdlibAd, AdlibPageScan } from "../adlib-scan";
import { FREE_TOOLS, LEGACY_TOOL_SLUGS } from "../free-tools";

const ad = (id: string, runDays: number, o: Partial<AdlibAd> = {}): AdlibAd => ({ adArchiveId: id, startedAt: "2026-01-01", runDays, format: "image", body: "", snapshotUrl: `https://www.facebook.com/ads/library/?id=${id}`, ...o });
const scan = (ads: AdlibAd[]): AdlibPageScan => ({ pageId: "123456", pageName: "Rival Roofing", liveAds: ads, scannedAt: "2026-11-29T00:00:00.000Z" });

describe("freebie limits", () => {
  it("3 per IP per day by default, env override, bad values ignored", () => {
    for (const k of Object.keys(FREEBIE_LIMITS) as Array<keyof typeof FREEBIE_LIMITS>) expect(freebieDailyLimit(k, {})).toBe(3);
    expect(freebieDailyLimit("ad-score", { FREEBIE_SCORES_PER_IP_DAY: "5" })).toBe(5);
    expect(freebieDailyLimit("ad-score", { FREEBIE_SCORES_PER_IP_DAY: "0" })).toBe(3);
    expect(freebieDailyLimit("meta-ads-audit", { FREEBIE_AUDITS_PER_IP_DAY: "x" })).toBe(3);
    expect(freebieRateKey("ad-score", "abc")).toBe("freebie:ad-score:abc");
  });
  it("failure messages are plain and give a next step", () => {
    expect(freebieMessage("competitor-ad-teardown", "rate_limited")).toMatch(/3 free teardowns.*tomorrow/);
    expect(freebieMessage("meta-ads-audit", "unavailable")).toMatch(/couldn't reach the Meta Ad Library.*Try again/);
    expect(freebieMessage("competitor-ad-teardown", "not_found")).toMatch(/facebook\.com\/theirpage/);
    for (const k of Object.keys(FREEBIE_LIMITS) as Array<keyof typeof FREEBIE_LIMITS>)
      for (const w of ["rate_limited", "daily_cap", "not_found", "unavailable", "slow", "off", "bad_input"] as const) expect(freebieMessage(k, w)).not.toMatch(/one-click|email verification/i);
  });
  it("client ip and grounded numbers", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "1.2.3.4, 5.6.7.8" }))).toBe("1.2.3.4");
    expect(clientIp(new Headers())).toBe("unknown");
    expect(ungroundedNumbers("Save $1,200 in 3 days", "1200 dollars over 3 days")).toEqual([]);
    expect(ungroundedNumbers("Rated 4.9 by 500 people", "500 reviews")).toEqual(["4.9"]);
  });
  it("tools are registered and the old URLs redirect", () => {
    for (const s of ["competitor-ad-teardown", "meta-ads-audit", "ad-score"]) expect(FREE_TOOLS.some((t) => t.slug === s)).toBe(true);
    expect(LEGACY_TOOL_SLUGS["meta-ad-check"]).toBe("meta-ads-audit");
    expect(LEGACY_TOOL_SLUGS["ad-copy-grader"]).toBe("ad-score");
  });
});

describe("competitor ad teardown", () => {
  it("parses links, websites and name + city", () => {
    expect(parseTeardownInput({ competitor: "facebook.com/rivalroofing" })).toEqual({ ok: true, target: { kind: "scan", input: "facebook.com/rivalroofing" } });
    expect(parseTeardownInput({ competitor: "rivalroofing.com" }).ok).toBe(true);
    expect(parseTeardownInput({ competitor: "Rival Roofing", city: "Austin" })).toEqual({ ok: true, target: { kind: "name", name: "Rival Roofing", city: "Austin" } });
    expect(parseTeardownInput({ competitor: "Rival Roofing" }).ok).toBe(false);
    expect(parseTeardownInput({ competitor: "" }).ok).toBe(false);
    expect(parseTeardownInput({ competitor: "instagram.com/x" }).ok).toBe(false);
  });
  it("maps a directory row to scanner input", () => {
    expect(placeToScanInput({ id: "adlib:1234567", domain: "x.com" })).toBe("1234567");
    expect(placeToScanInput({ id: "gers1", domain: "rival.com" })).toBe("rival.com");
    expect(placeToScanInput({ id: "gers1", domain: "", website: "" })).toBeNull();
  });
  it("parses job results: ok, not found, unavailable", () => {
    expect(parseTeardownResult({ ok: true, scan: scan([]), total: 0 }).kind).toBe("ok");
    expect(parseTeardownResult({ ok: false, scan: null, total: 0 }).kind).toBe("not_found");
    expect(parseTeardownResult({ ok: false, reason: "unavailable", input: "x" }).kind).toBe("unavailable");
    expect(parseTeardownResult(null).kind).toBe("not_found");
  });
  it("hook, offer and the rule teardown come from the scan only", () => {
    expect(hookOf({ body: "Storm damage? We can help.\nCall today.", headline: "x" })).toBe("Storm damage?");
    expect(offerOf({ body: "Free roof check this week.", headline: "" }).kinds).toContain("free");
    expect(offerOf({ body: "We fix roofs.", headline: "" }).text).toBeNull();
    const t = buildTeardown(scan([ad("1", 140, { body: "Storm damage? We can help.", cta: "Learn more" }), ad("2", 70, { body: "Roofs done right." })]), 2);
    expect(t.liveCount).toBe(2);
    expect(t.longestRunDays).toBe(140);
    expect(t.stale).toBe(2);
    expect(t.well.join(" ")).toContain("140 days");
    expect(t.missing.join(" ")).toMatch(/No ad names an offer/);
    expect(t.missing.join(" ")).toMatch(/Learn more/);
    expect(buildTeardown(scan([])).missing[0]).toMatch(/no ads/);
  });
  it("rejects AI write-ups with invented numbers or the competitor's name", () => {
    const t = buildTeardown(scan([ad("1", 140, { body: "Storm damage? We can help." })]));
    const good = { summary: "They lean on one storm ad with no offer.", well: ["They keep a storm ad running for 140 days.", "Their hook asks a question."], missing: ["No offer at all.", "No video ads."], plays: ["Lead with a free roof check.", "Add a short video.", "Use one clear button."] };
    expect(checkTeardownAi(good, t)).toEqual(good);
    expect(checkTeardownAi(JSON.stringify(good), t)).toEqual(good);
    expect(checkTeardownAi({ ...good, summary: "Their ads get 300 leads a month, it seems." }, t)).toBeNull();
    expect(checkTeardownAi({ ...good, summary: "Rival Roofing leans on one storm ad." }, t)).toBeNull();
    expect(checkTeardownAi({ summary: "x" }, t)).toBeNull();
    expect(teardownFacts(t)).toContain("140 days");
  });
});

describe("meta ads audit", () => {
  const bench = { slug: null, label: "plumbers", advertisers: 100, medianLiveAds: 1, medianDays: 200, offerShare: 30, collectedOn: "2026-11-20", path: "/x" };
  it("rubric adds to 100", () => expect(AUDIT_RUBRIC.reduce((n, r) => n + r.max, 0)).toBe(100));
  it("matches the worked example on the page (65/100)", () => {
    const a = auditAds({ pageName: "P", pageId: "1", scannedAt: "2026-11-29T00:00:00Z", ads: [ad("1", 95), ad("2", 20)] }, bench);
    expect(a.checks.map((c) => c.points)).toEqual([15, 20, 10, 15, 5, 0]);
    expect(a.score).toBe(65);
    expect(a.fixes.length).toBeGreaterThanOrEqual(3);
    expect(a.fixes.length).toBeLessThanOrEqual(5);
    expect(a.fixes[0]).toMatch(/95 days/);
    expect(a.comparison.join(" ")).toContain("2026-11-20");
  });
  it("no ads scores 0 and still gives 3 fixes; full marks are reachable", () => {
    const none = auditAds({ pageName: "P", pageId: "1", scannedAt: "x", ads: [] }, bench);
    expect(none.score).toBe(0);
    expect(none.fixes).toHaveLength(3);
    const best = auditAds({ pageName: "P", pageId: "1", scannedAt: "x", ads: [ad("1", 5, { body: "Free estimate" }), ad("2", 10, { format: "video" })] }, bench);
    expect(best.score).toBe(100);
    expect(best.fixes.length).toBeGreaterThanOrEqual(3);
  });
  it("benchmark uses the snapshot, falling back to all trades", () => {
    const opts = auditTradeOptions(ADLIB_SNAPSHOT);
    expect(opts.length).toBeGreaterThan(0);
    const b = auditBenchmark(ADLIB_SNAPSHOT, opts[0]!.slug);
    expect(b.slug).toBe(opts[0]!.slug);
    expect(b.collectedOn).toBe(ADLIB_SNAPSHOT.collectedOn);
    expect(auditBenchmark(ADLIB_SNAPSHOT, "nope").slug).toBeNull();
    expect(auditBenchmark(ADLIB_SNAPSHOT, null).advertisers).toBe(ADLIB_SNAPSHOT.advertisers);
  });
});

describe("ad score", () => {
  it("rubric adds to 100 and input needs a few words", () => {
    expect(AD_SCORE_RUBRIC.reduce((n, r) => n + r.max, 0)).toBe(100);
    expect(parseAdScoreInput({ text: "hi" }).ok).toBe(false);
    expect(parseAdScoreInput({ text: "Plumber in Austin, call now" }).ok).toBe(true);
  });
  it("matches the worked example on the page (35 -> 90)", () => {
    const before = scoreAd({ headline: "", text: "We are a family business that has been providing quality cleaning services for many years. Contact us today or visit our website to learn more!", cta: "" });
    expect(before.checks.map((c) => c.points)).toEqual([0, 0, 10, 25]);
    expect(before.score).toBe(35);
    const after = scoreAd({ headline: "Austin homeowners: come home to a spotless kitchen", text: "We clean while you're at work. Book your clean.", cta: "" });
    expect(after.checks.map((c) => c.points)).toEqual([25, 15, 25, 25]);
    expect(after.score).toBe(90);
  });
  it("counts actions and vague CTAs", () => {
    expect(ctaActions({ headline: "", text: "Leaky tap? Book a plumber.", cta: "Book now" }).actions).toEqual(["book"]);
    expect(ctaActions({ headline: "", text: "Nice roofs.", cta: "Learn more" })).toEqual({ actions: [], vague: ["learn more"] });
  });
  it("plain words: style problems and shouting cost points", () => {
    const s = scoreAd({ headline: "BEST PLUMBER EVER!!", text: "We are really very good and we are actually super fast at fixing things.", cta: "" });
    const r = s.checks.find((c) => c.id === "readability")!;
    expect(r.points).toBeLessThan(25);
    expect(s.style.length).toBeGreaterThan(0);
  });
  it("same input, same score", () => {
    const x = { headline: "Tampa pet owners", text: "Clean carpets by Friday. $99 a room. Book your clean.", cta: "Book now" };
    expect(scoreAd(x)).toEqual(scoreAd(x));
    expect(scoreAd(x).score).toBe(100);
  });
  it("rewrite check rejects invented numbers and guarantees", () => {
    const src = { headline: "Roof repair", text: "We fix roofs in Austin.", cta: "Call" };
    expect(checkRewrite({ headline: "Austin homeowners", text: "A dry roof again. We fix leaks fast.", cta: "Book your check" }, src)).not.toBeNull();
    expect(checkRewrite({ headline: "Austin homeowners", text: "Fixed in 24 hours.", cta: "Book now" }, src)).toBeNull();
    expect(checkRewrite({ headline: "Austin homeowners", text: "Guaranteed dry roof forever.", cta: "Book now" }, src)).toBeNull();
    expect(checkRewrite("not json", src)).toBeNull();
  });
});
