// The gifts, refer and showcase pages: every state (empty, filled, success), the copy-button logic, the plain words, and the banned ones.
// Server-rendered markup of the presentational parts; the network calls are covered by the API route tests.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { GiftListResponse, GiftView } from "@/lib/ads/gift-client";
import type { ReferralCreditView, ReferralFriendView } from "@/lib/ads/referrals";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));

import { COPIED_RESET_MS, COPY_HELP, COPY_LABEL, canNativeShare, copyResultUi, copyToClipboard, displayLink, nativeShare } from "@/components/growth/share-model";
import { GIFT_FORM_ERRORS, giftStatusWords, opensText, previewBadge, previewHeading, quotaBadge, quotaHint, siteDomain, validateGiftForm } from "@/components/growth/gift-model";
import { GiftListBody } from "@/components/growth/gift-list";
import { GiftNewBody } from "@/components/growth/gift-new-view";
import { GiftProgressView } from "@/components/growth/gift-progress";
import { REFER_GIVE, REFER_STEPS, ReferView, referNumbers } from "@/components/growth/refer-view";
import { SHOWCASE_MAX_ADS, pickedText, showcaseLink, showcaseServerError, toggleAd, validateShowcase } from "@/components/growth/showcase-model";
import { ShowcaseClosed, ShowcaseEmpty, ShowcaseFlow, type ShowcaseAd } from "@/components/growth/showcase-flow";
import { showcaseAdsFrom } from "@/components/growth/showcase-ads";
import { LoadError } from "@/components/growth/load-error";
import { GrowthPageSkeleton } from "@/components/growth/growth-header";

const esc = (t: string) => t.replace(/'/g, "&#x27;").replace(/"/g, "&quot;");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
const BANNED = [/unlimited/i, /guarantee/i, /watermark/i, /\bROI\b/i, /\b(more|get|win|earn)\s+(leads|sales|customers)\b/i, /\| Komendly/];
const noBanned = (out: string) => { for (const re of BANNED) expect(out, String(re)).not.toMatch(re); };
const src = (f: string) => readFileSync(join(process.cwd(), f), "utf8");

// ---------------------------------------------------------------- copy button logic
describe("copy button logic (pure)", () => {
  it("copies and says so", async () => {
    const seen: string[] = [];
    const ok = await copyToClipboard("https://x.test/r/a-1234", { writeText: async (t) => void seen.push(t) });
    expect(ok).toBe(true);
    expect(seen).toEqual(["https://x.test/r/a-1234"]);
    expect(copyResultUi(ok)).toBe("copied");
    expect(COPY_LABEL.idle).toBe("Copy link");
    expect(COPY_LABEL.copied).toBe("Copied");
    expect(COPIED_RESET_MS).toBe(2000);
  });
  it("never throws: a refusing or missing clipboard is 'failed', with a plain way forward", async () => {
    expect(await copyToClipboard("x", { writeText: async () => { throw new Error("denied"); } })).toBe(false);
    expect(await copyToClipboard("x", undefined)).toBe(false);
    expect(await copyToClipboard("x", {} as never)).toBe(false);
    expect(copyResultUi(false)).toBe("failed");
    expect(COPY_HELP.failed).toBe("Press and hold the link above, then choose Copy.");
    expect(COPY_HELP.idle).toBe("");
  });
  it("the share button exists only where the Web Share API does", async () => {
    expect(canNativeShare(undefined)).toBe(false);
    expect(canNativeShare({})).toBe(false);
    expect(canNativeShare({ share: async () => undefined })).toBe(true);
    const data = { title: "t", text: "x", url: "https://x.test" };
    expect(await nativeShare(data, undefined)).toBe("unavailable");
    expect(await nativeShare(data, { share: async () => undefined })).toBe("shared");
    expect(await nativeShare(data, { share: async () => { throw new Error("AbortError"); } })).toBe("dismissed");
  });
  it("shows the link without https://", () => {
    expect(displayLink("https://www.komendly.com/r/sam-k3x9")).toBe("www.komendly.com/r/sam-k3x9");
  });
});

// ---------------------------------------------------------------- /ads/refer
const friend = (over: Partial<ReferralFriendView> = {}): ReferralFriendView => ({ id: "f1", name: "Sam K.", status: "signed_up", createdAt: "2026-11-20T10:00:00.000Z", ...over });
const credit = (over: Partial<ReferralCreditView> = {}): ReferralCreditView => ({ credits: 10, earnedAt: "2026-11-25T10:00:00.000Z", expiresAt: "2026-12-25T10:00:00.000Z", expired: false, ...over });
const refer = (o: Partial<Parameters<typeof ReferView>[0]> = {}) =>
  html(createElement(ReferView, { link: "https://www.komendly.com/r/sam-k3x9", friends: [], credits: [], rewardedCount: 0, freeMonth: "locked", starterPrice: "$49", ...o }));

describe("/ads/refer", () => {
  it("empty: the link and a big Copy button lead, then 3 plain steps, then one empty line (no zero tiles)", () => {
    const out = refer();
    expect(out).toContain('value="https://www.komendly.com/r/sam-k3x9"');
    expect(out).toContain("Copy link");
    expect(out).toContain('data-copy-state="idle"');
    expect(out.indexOf("Copy link")).toBeLessThan(out.indexOf("How it works"));
    expect(out.indexOf("How it works")).toBeLessThan(out.indexOf("What has happened so far"));
    for (const s of REFER_STEPS) expect(out).toContain(esc(s.title));
    expect(REFER_STEPS).toHaveLength(3);
    expect(out).toContain('data-empty="refer"');
    expect(out).toContain("Nothing yet. When a friend joins with your link, they show up here.");
    expect(out).not.toContain("friends joined");
    expect(out).not.toContain("ad credits earned");
  });
  it("the reward wording is exactly what the code grants: 20 instead of 10 free ads for them, 10 credits for you when their ads finish, 30 days, 5 a month", () => {
    const out = refer();
    expect(REFER_GIVE).toBe(10);
    expect(out).toContain("Give 10 more free ads. Get 10 ad credits.");
    expect(out).toContain("Their free pack grows from 10 ads to 20");
    expect(out).toContain("You get 10 ad credits once their free ads are done.");
    expect(out).toContain("They get 20 free ads for their website, instead of the usual 10.");
    expect(out).toContain("1 credit makes 1 ad, and credits last 30 days.");
    expect(out).toContain("Rewards count for up to 5 friends a month.");
    expect(out).toContain("Credits expire 30 days after you earn them.");
  });
  it("filled: the three numbers come only from the friends and credits the page has", () => {
    const friends = [friend({ id: "a", status: "rewarded" }), friend({ id: "b", status: "trial_done" }), friend({ id: "c", status: "signed_up" })];
    const credits = [credit(), credit({ earnedAt: "2026-10-01T10:00:00.000Z", expiresAt: "2026-10-31T10:00:00.000Z", expired: true })];
    expect(referNumbers(friends, credits)).toEqual({ joined: 3, finished: 2, earned: 20 });
    expect(referNumbers([], [])).toEqual({ joined: 0, finished: 0, earned: 0 });
    const out = refer({ friends, credits, rewardedCount: 1 });
    expect(out).not.toContain('data-empty="refer"');
    expect(out).toContain("friends joined");
    expect(out).toContain("finished their free ads");
    expect(out).toContain("ad credits earned");
    expect(out).toContain("+10 credits");
    expect(out).toContain("expired");
    expect(out).toContain("1 of 3 friends toward a free month of Starter");
  });
  it("free month: claim button with the card and renewal line from the Starter price; hidden once you have a plan", () => {
    const out = refer({ freeMonth: "available", rewardedCount: 3, friends: [friend({ status: "rewarded" })] });
    expect(out).toContain("Claim your free month");
    expect(out).toContain("Needs a card. It renews at $49/month until you cancel.");
    expect(refer({ freeMonth: "subscribed" })).not.toContain("free month of Starter");
    expect(refer({ freeMonth: "claimed" })).toContain("Free month claimed. Thank you!");
  });
  it("no banned words in any state", () => {
    for (const o of [{}, { freeMonth: "available" as const }, { friends: [friend()], credits: [credit()] }]) noBanned(refer(o));
  });
});

// ---------------------------------------------------------------- gifts
const gift = (over: Partial<GiftView> = {}): GiftView => ({
  id: "g1", token: "tok1234567890abc", status: "ready", senderName: "Sam", recipientName: "Joe", businessName: "Joe's Bakery", domain: "joesbakery.com", url: "https://joesbakery.com/",
  note: null, viewCount: 0, viewedAt: null, claimedAt: null, createdAt: "2026-11-30T10:00:00.000Z", ads: [], expected: 3, source: "trial_ready", encore: "none", ...over,
});
const data = (over: Partial<GiftListResponse> = {}): GiftListResponse => ({ gifts: [], quota: { ok: true, source: "trial_ready", remaining: 0 }, senderName: "Sam", emailVerified: true, ...over });

describe("gift rules and words (pure)", () => {
  it("keeps the existing checks: a real website and your first name, one message per field", () => {
    expect(validateGiftForm({ url: "", senderName: "Sam" })).toEqual({ url: GIFT_FORM_ERRORS.url });
    expect(validateGiftForm({ url: "joesbakery.com", senderName: "  " })).toEqual({ sender: "Add your first name so they know who it's from." });
    expect(validateGiftForm({ url: "not a site", senderName: "" })).toEqual({ url: "Paste their website, e.g. joesbakery.com", sender: "Add your first name so they know who it's from." });
    expect(validateGiftForm({ url: "https://joesbakery.com", senderName: "Sam" })).toEqual({});
  });
  it("status in plain words: Making ads / Ads ready / Opened / Couldn't finish", () => {
    expect(giftStatusWords({ status: "pending", viewCount: 0 }).label).toBe("Making ads");
    expect(giftStatusWords({ status: "generating", viewCount: 2 }).label).toBe("Making ads");
    expect(giftStatusWords({ status: "ready", viewCount: 0 }).label).toBe("Ads ready");
    expect(giftStatusWords({ status: "ready", viewCount: 3 }).label).toBe("Opened");
    expect(giftStatusWords({ status: "failed", viewCount: 0 }).label).toBe("Couldn't finish");
    expect(opensText(0)).toBe("Not opened yet");
    expect(opensText(1)).toBe("Opened 1 time");
    expect(opensText(3)).toBe("Opened 3 times");
  });
  it("quota words follow the same sources the server uses", () => {
    expect(quotaBadge({ ok: true, source: "trial_ready", remaining: 0 })).toBe("1 free gift");
    expect(quotaBadge({ ok: true, source: "paid_monthly", remaining: 0 })).toBe("1 left this month");
    expect(quotaBadge({ ok: true, source: "paid_monthly", remaining: 2 })).toBe("3 left this month");
    expect(quotaBadge({ ok: true, source: "partner_demo", remaining: 2 })).toBe("Partner demo: 2 more this month");
    expect(quotaHint({ ok: true, source: "trial_ready", remaining: 0 })).toBe("This uses your free gift.");
    expect(quotaHint({ ok: true, source: "admin_outreach", remaining: null })).toBeNull();
    noBanned(quotaBadge({ ok: true, source: "admin_outreach", remaining: null }));
  });
  it("the preview uses what is typed, never made-up ads", () => {
    expect(previewHeading("Sam")).toBe("Sam made you these");
    expect(previewHeading(" ")).toBe("You made you these");
    expect(previewBadge("Joe", "joesbakery.com")).toBe("A gift for Joe");
    expect(previewBadge("", "joesbakery.com")).toBe("A gift for joesbakery.com");
    expect(siteDomain("https://www.joesbakery.com/menu")).toBe("joesbakery.com");
    expect(siteDomain("joesbakery.com")).toBe("joesbakery.com");
    expect(siteDomain("nope")).toBe("");
  });
});

describe("/ads/gifts", () => {
  it("empty: one explanation, ONE primary button to the form, an empty state with the status words", () => {
    const out = html(createElement(GiftListBody, { data: data() }));
    expect(out).toContain('data-gift-state="can-send"');
    expect(out).toContain('href="/ads/gifts/new"');
    expect(out).toContain("Send a gift");
    expect(out).toContain('data-empty="gifts"');
    expect(out).toContain("No gifts yet.");
    expect(out.match(/spellbar__cta/g)).toHaveLength(1);
  });
  it("filled: each gift shows Making ads / Ads ready / Opened in words, with how many times it was opened", () => {
    const out = html(createElement(GiftListBody, { data: data({ gifts: [
      gift({ id: "a", businessName: "Joe's Bakery", status: "generating" }),
      gift({ id: "b", businessName: "Mia's Cafe", status: "ready" }),
      gift({ id: "c", businessName: "Ben's Gym", status: "ready", viewCount: 3, claimedAt: "2026-12-01T10:00:00.000Z" }),
      gift({ id: "d", businessName: "Zed's Shop", status: "failed" }),
    ] }) }));
    expect(out).not.toContain('data-empty="gifts"');
    expect(out).toContain("Making ads");
    expect(out).toContain("Ads ready");
    expect(out).toContain("Opened</span>");
    expect(out).toContain("Opened 3 times");
    expect(out).toContain("They started their own ads");
    expect(out).toContain("Couldn&#x27;t finish");
    expect(out).toContain("Copy link");
    expect(out).toContain('href="/ads/gifts/b"');
    noBanned(out);
  });
  it("can't send: says why in plain words (and the plans button only for a free account); unconfirmed email says so", () => {
    const used = html(createElement(GiftListBody, { data: data({ quota: { ok: false, reason: "quota_used", perk: "trial", message: "You've sent your free gift pack. Paid plans include 1 gift pack every month." } }) }));
    expect(used).toContain("You&#x27;ve sent your free gift pack.");
    expect(used).toContain("See plans");
    expect(used).not.toContain('href="/ads/gifts/new"');
    const paid = html(createElement(GiftListBody, { data: data({ quota: { ok: false, reason: "quota_used", perk: "paid", message: "You've sent this month's gift packs. You get more on the 1st." } }) }));
    expect(paid).not.toContain("See plans");
    const unverified = html(createElement(GiftListBody, { data: data({ emailVerified: false }) }));
    expect(unverified).toContain("Confirm your email first, then you can send a gift pack.");
    expect(unverified).not.toContain('href="/ads/gifts/new"');
  });
});

describe("/ads/gifts/new", () => {
  it("form: three plain fields, From: name with Change, ONE primary button, what it uses up, and a preview of what they will see", () => {
    const out = html(createElement(GiftNewBody, { data: data() }));
    expect(out).toContain('data-gift-state="form"');
    expect(out).toContain("Their website");
    expect(out).toContain("Their first name");
    expect(out).toContain("Your note");
    expect(out).toContain("(optional)");
    expect(out).toContain("From: ");
    expect(out).toContain(">Sam<");
    expect(out).toContain("Change");
    expect(out).not.toContain('id="gift-from"');
    expect(out).toContain("Make their 3 ads");
    expect(out).toContain("This uses your free gift.");
    expect(out).toContain("1 free gift");
    expect(out).toContain("What they&#x27;ll see");
    expect(out).toContain("Sam made you these");
    expect(out).toContain("Ad 1");
    expect(out.match(/spellbar__cta/g)).toHaveLength(1);
    noBanned(out);
  });
  it("with no saved first name the name field is open and required", () => {
    const out = html(createElement(GiftNewBody, { data: data({ senderName: "" }) }));
    expect(out).toContain('id="gift-from"');
    expect(out).toContain("Your first name");
  });
  it("can't send: the reason instead of the form", () => {
    const out = html(createElement(GiftNewBody, { data: data({ quota: { ok: false, reason: "quota_used", perk: "trial", message: "You've sent your free gift pack. Paid plans include 1 gift pack every month." } }) }));
    expect(out).toContain('data-gift-state="used"');
    expect(out).not.toContain("gift-url");
    const unverified = html(createElement(GiftNewBody, { data: data({ emailVerified: false }) }));
    expect(unverified).toContain("Confirm your email first");
    expect(unverified).toContain("Send me the confirmation email"); // the fix is right there, not a dead end
    expect(html(createElement(GiftListBody, { data: data({ emailVerified: false }) }))).toContain("Send me the confirmation email");
  });
  it("admin outreach keeps its own button and says nothing about 'unlimited'", () => {
    const out = html(createElement(GiftNewBody, { data: data({ quota: { ok: true, source: "admin_outreach", remaining: null } }), admin: true }));
    expect(out).toContain("Make outreach pack");
    noBanned(out);
  });
});

describe("/ads/gifts/[id]", () => {
  const view = (g: GiftView) => html(createElement(GiftProgressView, { g, origin: "https://www.komendly.com" }));
  it("making: the link and Copy are already there, the ads fill in under it", () => {
    const out = view(gift({ status: "generating", ads: [] }));
    expect(out).toContain('data-gift-state="making"');
    expect(out).toContain("Ozzy is making 3 ads for Joe&#x27;s Bakery");
    expect(out).toContain('value="https://www.komendly.com/gift/tok1234567890abc"');
    expect(out).toContain("Copy link");
    expect(out).toContain("Drawing…");
    expect(out.indexOf("Copy link")).toBeLessThan(out.indexOf("Drawing…"));
  });
  it("success (ready): the link + Copy, Preview what they'll see, the message, and one quiet next step", () => {
    const out = view(gift({ status: "ready", viewCount: 2, ads: [{ id: "x", headline: "Fresh bread", imageUrl: "/api/ads/gift-public/tok/img/a1", width: 1080, height: 1080 }] }));
    expect(out).toContain('data-gift-state="ready"');
    expect(out).toContain("Joe&#x27;s Bakery&#x27;s 3 ads are ready");
    expect(out).toContain("Send this link to Joe");
    expect(out).toContain("Opened 2 times");
    expect(out).toContain("Copy link");
    expect(out).toContain("Preview what they&#x27;ll see");
    expect(out).toContain("See the message");
    expect(out).toContain('href="/gift/tok1234567890abc"');
    expect(out).toContain("Make ads for my own website");
    noBanned(out);
  });
  it("failed: says why, offers 'Try another website', no link to send", () => {
    const out = view(gift({ status: "failed" }));
    expect(out).toContain('data-gift-state="failed"');
    expect(out).toContain("Try another website");
    expect(out).toContain('href="/ads/gifts/new"');
    expect(out).toContain("doesn&#x27;t count toward your allowance");
    expect(out).not.toContain("Copy link");
  });
});

// ---------------------------------------------------------------- /ads/showcase
const ad = (n: number): ShowcaseAd => ({ id: `ad${n}`, headline: `Headline ${n}`, thumbUrl: `/api/ads/assets/as${n}/preview` });
const flow = (o: Partial<Parameters<typeof ShowcaseFlow>[0]> = {}) =>
  html(createElement(ShowcaseFlow, { ads: [ad(1), ad(2), ad(3)], initial: null, defaultTitle: "Joe's Bakery", baseUrl: "https://www.komendly.com", ...o }));

describe("showcase rules (pure)", () => {
  it("picks up to 12 (what the server keeps) and no more", () => {
    expect(SHOWCASE_MAX_ADS).toBe(12);
    expect(toggleAd([], "a")).toEqual(["a"]);
    expect(toggleAd(["a", "b"], "a")).toEqual(["b"]);
    const full = Array.from({ length: 12 }, (_, i) => `x${i}`);
    expect(toggleAd(full, "new")).toEqual(full);
    expect(toggleAd(full, "x3")).toHaveLength(11);
    expect(pickedText(3)).toBe("3 of 12 picked");
  });
  it("checks before publishing: a name and at least one ad", () => {
    expect(validateShowcase({ title: "", adIds: [], hasSlug: false })).toEqual({ name: "Add your business name.", ads: "Pick at least one ad to show." });
    expect(validateShowcase({ title: "Jo", adIds: ["a"], hasSlug: false }).name).toBe("Use a name with at least 3 letters or numbers.");
    expect(validateShowcase({ title: "Jo", adIds: ["a"], hasSlug: true })).toEqual({});
    expect(validateShowcase({ title: "Joe's Bakery", adIds: ["a"], hasSlug: false })).toEqual({});
  });
  it("puts the server's answer next to its field", () => {
    expect(showcaseServerError(409, "That name is taken. Try another.")).toEqual({ name: "That name is taken. Try another." });
    expect(showcaseServerError(400, "Add a business name.")).toEqual({ name: "Add a business name." });
    expect(showcaseServerError(400, "Pick at least one of your finished ads.")).toEqual({ ads: "Pick at least one of your finished ads." });
    expect(showcaseServerError(500, undefined)).toEqual({ form: "Something went wrong. Please try again." });
    expect(showcaseLink("https://www.komendly.com/", "joes-bakery")).toBe("https://www.komendly.com/showcase/joes-bakery");
  });
  it("lists only ads that can honestly be shown: not locked bonus ads, not ads without a picture, each once, newest first", () => {
    const row = (id: string, day: number, over: Record<string, unknown> = {}) => ({ id, headline: id, createdAt: new Date(2026, 10, day), visualBrief: null, assets: [{ id: `as-${id}`, ratio: "4:5", mime: "image/png" }], run: { brandProfile: { name: "Joe's Bakery" } }, ...over });
    const out = showcaseAdsFrom([
      row("old", 1), row("new", 5), row("new", 5),
      row("locked", 6, { visualBrief: { locked: true, bonusKind: "story" } }),
      row("nopic", 7, { assets: [] }),
      row("video", 8, { assets: [{ id: "v", ratio: "9:16", mime: "video/mp4" }] }),
    ]);
    expect(out.ads.map((a) => a.id)).toEqual(["new", "old"]);
    expect(out.ads[0]?.thumbUrl).toBe("/api/ads/assets/as-new/preview");
    expect(out.defaultTitle).toBe("Joe's Bakery");
    expect(showcaseAdsFrom([]).ads).toEqual([]);
  });
});

describe("/ads/showcase", () => {
  it("empty: a plain line and one button to make ads; nothing else", () => {
    const out = html(createElement(ShowcaseEmpty));
    expect(out).toContain('data-empty="showcase"');
    expect(out).toContain("You don&#x27;t have ads to show yet");
    expect(out).toContain('href="/ads/app"');
    expect(out).toContain("Make my ads");
    expect(out).not.toContain("Publish");
  });
  it("switched off: says nothing is public, one button back", () => {
    const out = html(createElement(ShowcaseClosed));
    expect(out).toContain("data-showcase-closed");
    expect(out).toContain("Nothing of yours is public.");
    expect(out).toContain("Back to my ads");
  });
  it("filled: thumbnail grid with checkboxes, a counter, labelled fields (name pre-filled), the permission line above ONE Publish button", () => {
    const out = flow();
    expect(out).toContain('aria-label="Your ads"');
    expect(out.match(/type="checkbox"/g)?.length).toBe(4); // 3 ads + the optional "business of the day" line
    expect(out).toContain("/api/ads/assets/as1/preview");
    expect(out).toContain("0 of 12 picked");
    expect(out).toContain("Business name");
    expect(out).toContain('value="Joe&#x27;s Bakery"');
    expect(out).toContain("One line about you");
    expect(out).toContain("data-showcase-permission");
    expect(out).toContain("Anyone with the link can see your business name, your one line (if you add one) and the ads you picked.");
    expect(out).toContain("You can take it down any time from this page.");
    expect(out.indexOf("data-showcase-permission")).toBeLessThan(out.indexOf("Publish my showcase"));
    expect(out.match(/Publish my showcase/g)).toHaveLength(1);
    expect(out).not.toContain('data-showcase-state="public"');
    expect(out).toContain("Also let Ozzy feature my business");
    noBanned(out);
  });
  it("saved ads are ticked when the page opens, and a private saved showcase is not shown as public", () => {
    const out = flow({ initial: { slug: "joes-bakery", title: "Joe's Bakery", blurb: "Since 1998", adIds: ["ad2"], enabled: false, botd: false } });
    expect(out).toContain("1 of 12 picked");
    expect(out).toContain("Since 1998");
    expect(out).not.toContain('data-showcase-state="public"');
  });
  it("success: the public link with Copy, View page, Take it down, and Update instead of Publish", () => {
    const out = flow({ initial: { slug: "joes-bakery", title: "Joe's Bakery", blurb: "", adIds: ["ad1", "ad2"], enabled: true, botd: false } });
    expect(out).toContain('data-showcase-state="public"');
    expect(out).toContain("Your showcase is public");
    expect(out).toContain('value="https://www.komendly.com/showcase/joes-bakery"');
    expect(out).toContain("Copy link");
    expect(out).toContain("View page");
    expect(out).toContain("Take it down");
    expect(out).toContain("Update my showcase");
    expect(out).not.toContain("Publish my showcase");
    noBanned(out);
  });
  it("never publishes by itself: the page source posts only from the Publish / Take it down buttons", () => {
    const flowSrc = src("src/components/growth/showcase-flow.tsx");
    expect(flowSrc.match(/fetch\(/g)).toHaveLength(1);
    expect(flowSrc).not.toMatch(/useEffect\([^)]*save\(/);
    expect(flowSrc).toContain("onClick={() => void save(true)}");
    expect(flowSrc).toContain("onClick={() => void save(false)}");
  });
});

// ---------------------------------------------------------------- all three
describe("all three areas", () => {
  it("errors are plain with one 'Try again'", () => {
    const out = html(createElement(LoadError, { message: "We couldn't load your gifts.", onRetry: () => undefined }));
    expect(out).toContain("We couldn&#x27;t load your gifts.");
    expect(out.match(/Try again/g)).toHaveLength(1);
    expect(out).toContain('role="alert"');
  });
  it("page titles never append ' | Komendly' (they use title.absolute) and each page has a skeleton", () => {
    for (const f of ["src/app/ads/refer/page.tsx", "src/app/ads/gifts/page.tsx", "src/app/ads/gifts/new/page.tsx", "src/app/ads/gifts/[id]/page.tsx", "src/app/ads/showcase/page.tsx"]) {
      const s = src(f);
      expect(s, f).toMatch(/title: \{ absolute: "[^"]+" \}/);
      expect(s, f).not.toContain("| Komendly");
    }
    for (const f of ["src/app/ads/refer/loading.tsx", "src/app/ads/gifts/loading.tsx", "src/app/ads/showcase/loading.tsx"]) expect(src(f), f).toContain("GrowthPageSkeleton");
    const skeleton = html(createElement(GrowthPageSkeleton, { blocks: 3 }));
    expect(skeleton).toContain('aria-busy="true"');
    expect(skeleton.match(/data-slot="skeleton"/g)?.length).toBeGreaterThanOrEqual(5);
  });
  it("the copy on these pages has no banned words (source scan)", () => {
    for (const f of ["refer-view.tsx", "refer-share.tsx", "gift-model.ts", "gift-form.tsx", "gift-list.tsx", "gift-new-view.tsx", "gift-preview.tsx", "gift-progress.tsx", "gift-status.tsx", "showcase-model.ts", "showcase-flow.tsx", "link-share.tsx", "share-model.ts", "load-error.tsx", "growth-header.tsx"]) noBanned(src(`src/components/growth/${f}`));
    for (const f of ["refer", "gifts", "gifts/new", "gifts/[id]", "showcase"]) noBanned(src(`src/app/ads/${f}/page.tsx`));
  });
});
