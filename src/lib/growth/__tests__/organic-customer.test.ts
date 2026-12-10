import { describe, expect, it } from "vitest";
import {
  DEFAULT_POLICY, canPublish, classifyFailure, itemIdempotencyKey, missingPermissions, organicScopesFor, parsePolicyInput, rollupStatus, UNSUPPORTED_NOW, type Policy,
} from "../organic/customer-contracts";
import { guardCaption, reviewExtraRules, touchesProhibited } from "../organic/customer-guard";
import { normalizeMetrics, paidVerdict, planWeek, seedCaptions, topicStats, weekLabel, zonedToUtc, type PlannerAsset, type PlannerInput } from "../organic/customer-planner";
import { claimDecision, itemBlock, publishableChannels } from "../organic/customer-publish-core";

describe("scopes: minimal, per use case", () => {
  it("requests only what the opted-in channels need; insights are a separate step", () => {
    expect(organicScopesFor(["facebook"], false)).toEqual(["pages_show_list", "pages_read_engagement", "pages_manage_posts"]);
    expect(organicScopesFor(["instagram"], false)).toEqual(["pages_show_list", "pages_read_engagement", "instagram_basic", "instagram_content_publish"]);
    expect(organicScopesFor(["facebook", "instagram"], true)).toEqual(expect.arrayContaining(["read_insights", "instagram_manage_insights", "pages_manage_posts", "instagram_content_publish"]));
    for (const s of organicScopesFor(["facebook", "instagram"], true)) expect(["pages_messaging", "instagram_manage_messages", "pages_manage_engagement", "instagram_manage_comments", "ads_management", "business_management"]).not.toContain(s);
  });
  it("shows exactly which permissions are missing", () => {
    const m = missingPermissions(["pages_show_list", "pages_read_engagement"], { igLinked: true });
    expect(m.find((x) => x.group === "facebook_publish")).toMatchObject({ ok: false, missing: ["pages_manage_posts"] });
    expect(m.find((x) => x.group === "instagram_publish")?.missing).toEqual(["instagram_basic", "instagram_content_publish"]);
    expect(m.find((x) => x.group === "facebook_insights")?.missing).toEqual(["read_insights"]);
  });
  it("instagram needs a linked professional account even with every scope", () => {
    const all = organicScopesFor(["facebook", "instagram"], true);
    expect(canPublish("instagram", all, false)).toBe(false);
    expect(canPublish("instagram", all, true)).toBe(true);
    expect(canPublish("facebook", ["pages_show_list"], true)).toBe(false);
    expect(missingPermissions(all, { igLinked: false }).find((x) => x.group === "instagram_publish")?.ok).toBe(false);
  });
  it("does not claim unsupported formats", () => {
    expect(UNSUPPORTED_NOW.join(" ")).toMatch(/Carousels/);
    expect(UNSUPPORTED_NOW.join(" ")).toMatch(/not been verified on a live customer account/);
  });
});

describe("policy input", () => {
  it("auto publishing needs explicit agreement; bad zone rejected", () => {
    expect(() => parsePolicyInput({ review: "auto_within_policy" })).toThrow(/agreement/);
    expect(parsePolicyInput({ review: "auto_within_policy", agreed: true, channels: ["facebook"] }).review).toBe("auto_within_policy");
    expect(() => parsePolicyInput({ timezone: "Mars/Base" })).toThrow(/time zone/);
    expect(() => parsePolicyInput({ channels: ["tiktok"] })).toThrow();
    expect(parsePolicyInput({}).channels).toEqual([]); // nothing opted in by default
  });
});

describe("claims guard", () => {
  const ctx = { facts: ["We repair roofs in Austin", "Open Monday to Friday 8am to 5pm", "Licensed and insured"], allowedUrls: ["https://joes.example/book"], prohibitedTopics: ["politics"] };
  it("passes a restatement of facts with the booking link on Facebook", () => {
    expect(guardCaption("We repair roofs in Austin. Licensed and insured.\n\nhttps://joes.example/book?utm_source=facebook", "facebook", ctx)).toEqual([]);
  });
  it("blocks invented prices, discounts, years, credentials and reviews", () => {
    expect(guardCaption("Roof repair from $99 this week, 20% off for new customers.", "facebook", ctx).join()).toMatch(/number not in your facts: \$99/);
    expect(guardCaption("We have 25 years of experience fixing roofs in Austin.", "instagram", ctx).join()).toMatch(/25|years/);
    expect(guardCaption("Award-winning roof repair across Austin and nearby areas.", "instagram", ctx).join()).toMatch(/award/);
    expect(guardCaption("Our customers love us: 5-star rated roof repair in Austin.", "instagram", ctx).join()).toMatch(/invented review/);
    expect(guardCaption("Guaranteed results on every roof repair we do in Austin!!!", "facebook", ctx).join()).toMatch(/hype/);
  });
  it("blocks foreign links, instagram links, placeholders, prohibited topics, invented mentions", () => {
    expect(guardCaption("We repair roofs in Austin. https://evil.example/x", "facebook", ctx).join()).toMatch(/link not from your business/);
    expect(guardCaption("We repair roofs in Austin. https://joes.example/book", "instagram", ctx).join()).toMatch(/can't hold links/);
    expect(guardCaption("We repair roofs in Austin {{name}} today", "facebook", ctx).join()).toMatch(/placeholder/);
    expect(guardCaption("We repair roofs in Austin and love politics talk.", "facebook", ctx).join()).toMatch(/prohibited topic: politics/);
    expect(guardCaption("We repair roofs in Austin, thanks @someoneelse for the tip", "facebook", ctx).join()).toMatch(/@mention/);
  });
  it("review gate rules say the post is the customer's, and carry owner rules", () => {
    const r = reviewExtraRules({ brandRules: ["Never use emojis"], prohibitedTopics: ["politics"] }, "Joe's Roofing").join("\n");
    expect(r).toContain("NOT by Komendly");
    expect(r).toContain("Never use emojis");
    expect(r).toContain("politics");
    expect(touchesProhibited("a politics post", ["politics"])).toBe("politics");
    expect(touchesProhibited("apolitical", ["politics"])).toBeNull();
  });
});

describe("planner evidence", () => {
  it("paid verdict needs measured impressions; one ad with a lead wins; poor ones lose", () => {
    expect(paidVerdict([{ adId: "a", impressions: 500, clicks: 50, leads: 3 }]).winners.size).toBe(0); // too little data
    expect([...paidVerdict([{ adId: "a", impressions: 2000, clicks: 20, leads: 1 }]).winners.keys()]).toEqual(["a"]);
    const v = paidVerdict([{ adId: "a", impressions: 2000, clicks: 60, leads: 0 }, { adId: "b", impressions: 2000, clicks: 20, leads: 0 }, { adId: "c", impressions: 2000, clicks: 6, leads: 0 }]);
    expect([...v.winners.keys()]).toEqual(["a"]);
    expect([...v.losers]).toEqual(["c"]);
  });
  it("organic topics: needs reach and at least two topics to call one performing", () => {
    expect(topicStats([{ ideaKey: "fact:x", ideaKind: "fact", channel: "facebook", reach: 500, engagements: 100 }]).performing).toEqual([]);
    expect(topicStats([{ ideaKey: "fact:x", ideaKind: "fact", channel: "facebook", reach: 50, engagements: 40 }, { ideaKey: "fact:y", ideaKind: "fact", channel: "facebook", reach: 50, engagements: 1 }]).stats).toEqual([]); // reach too low
    const t = topicStats([{ ideaKey: "fact:x", ideaKind: "fact", channel: "facebook", reach: 500, engagements: 100 }, { ideaKey: "fact:y", ideaKind: "fact", channel: "facebook", reach: 500, engagements: 5 }, { ideaKey: "fact:z", ideaKind: "fact", channel: "facebook", reach: 500, engagements: 8 }]);
    expect(t.performing.map((x) => x.ideaKey)).toEqual(["fact:x", "fact:z"].slice(0, t.performing.length));
    expect(t.performing[0]?.ideaKey).toBe("fact:x");
  });
  it("normalises insights to reach + engagements and ignores unknown metrics", () => {
    expect(normalizeMetrics("instagram", { reach: 200, likes: 10, comments: 2, shares: 1, saved: 3, views: 999 })).toEqual({ reach: 200, engagements: 16 });
    expect(normalizeMetrics("facebook", { post_total_media_view_unique: 300, post_clicks: 7, weird: 5 })).toEqual({ reach: 300, engagements: 7 });
    expect(normalizeMetrics("facebook", {}).reach).toBeNull();
  });
});

const NOW = new Date("2026-12-09T15:00:00Z"); // Wednesday
const img = (id: string, extra: Partial<PlannerAsset> = {}): PlannerAsset => ({ adId: id, assetId: `as-${id}`, ratio: "1:1", mime: "image/png", storageKey: `k/${id}`, headline: `Headline ${id}`, body: null, cta: null, ...extra });
const base = (over: Partial<PlannerInput> = {}): PlannerInput => ({
  now: NOW, workspaceId: "w1",
  brief: { businessName: "Joe's Roofing", services: ["roof repair"], facts: ["We repair roofs in Austin", "Open Monday to Friday"], bookingUrl: "https://joes.example/book" },
  websiteFacts: [], assets: [img("a1"), img("a2"), img("a3")], paid: { paused: false, perf: [] }, measures: [], recent: [],
  policy: { ...DEFAULT_POLICY, channels: ["facebook", "instagram"], postsPerWeek: 3 }, publishable: ["facebook", "instagram"], allowReels: false, ...over,
});

describe("planWeek", () => {
  it("plans from sourced facts when no measured data exists, and says so", () => {
    const p = planWeek(base());
    expect(p.status).toBe("planned");
    expect(p.ideas.length).toBeGreaterThan(0);
    expect(p.ideas.length).toBeLessThanOrEqual(3);
    expect(p.rationale).toMatch(/no measured results yet/);
    for (const i of p.ideas) {
      expect(i.rationale).toMatch(/Sourced from you, not a measured result/);
      expect(i.scheduledFor.getTime()).toBeGreaterThan(NOW.getTime());
    }
    expect(new Set(p.ideas.map((i) => i.day)).size).toBe(p.ideas.length); // never two on a day
    expect(new Set(p.ideas.map((i) => i.asset.adId)).size).toBe(p.ideas.length);
  });
  it("skips instead of filling the calendar: no creative, no facts, nothing opted in, paused, no publishable channel", () => {
    expect(planWeek(base({ assets: [] })).status).toBe("nothing_to_post");
    expect(planWeek(base({ brief: { businessName: "x", services: [], facts: [] } })).status).toBe("nothing_to_post");
    expect(planWeek(base({ policy: { ...DEFAULT_POLICY, channels: [] } })).rationale).toMatch(/No channel/);
    expect(planWeek(base({ policy: { ...DEFAULT_POLICY, channels: ["facebook"], paused: true } })).rationale).toMatch(/paused/);
    expect(planWeek(base({ publishable: [] })).rationale).toMatch(/missing permissions/);
  });
  it("cadence is a ceiling, and posts already planned this week count", () => {
    expect(planWeek(base({ policy: { ...DEFAULT_POLICY, channels: ["facebook"], postsPerWeek: 1 } })).ideas).toHaveLength(1);
    const recent = [{ ideaKey: "fact:z", adId: "zz", scheduledFor: new Date("2026-12-11T15:00:00Z"), status: "scheduled" }];
    const p = planWeek(base({ policy: { ...DEFAULT_POLICY, channels: ["facebook"], postsPerWeek: 1 }, recent }));
    expect(p.status).toBe("nothing_to_post");
    expect(p.rationale).toMatch(/already planned/);
  });
  it("repurposes a measured paid winner first, labelled with its numbers; never a loser or a paused campaign's creative", () => {
    const perf = [{ adId: "a1", impressions: 3000, clicks: 90, leads: 2 }, { adId: "a2", impressions: 3000, clicks: 30, leads: 0 }, { adId: "a3", impressions: 3000, clicks: 3, leads: 0 }];
    const p = planWeek(base({ paid: { paused: false, perf } }));
    expect(p.ideas[0]?.ideaKind).toBe("paid_winner");
    expect(p.ideas[0]?.asset.adId).toBe("a1");
    expect(p.ideas[0]?.rationale).toMatch(/measured paid winners/);
    expect(p.ideas.some((i) => i.asset.adId === "a3")).toBe(false); // loser
    const paused = planWeek(base({ paid: { paused: true, perf } }));
    expect(paused.ideas.some((i) => i.ideaKind === "paid_winner")).toBe(false);
    expect(paused.skipped.some((s) => /paused/.test(s.reason))).toBe(true);
  });
  it("applies prohibited topics, asset cooldown, reel gate and image ratio rules", () => {
    const p = planWeek(base({ policy: { ...DEFAULT_POLICY, channels: ["facebook"], postsPerWeek: 3, prohibitedTopics: ["Open Monday"] } }));
    expect(p.ideas.some((i) => /Open Monday/.test(i.text))).toBe(false);
    expect(p.skipped.some((s) => /prohibited/.test(s.reason))).toBe(true);
    const used = planWeek(base({ assets: [img("a1")], recent: [{ ideaKey: "old", adId: "a1", scheduledFor: new Date("2026-12-01T10:00:00Z"), status: "published" }] }));
    expect(used.status).toBe("nothing_to_post");
    const video: PlannerAsset = { ...img("v1"), ratio: "9:16", mime: "video/mp4" };
    expect(planWeek(base({ assets: [video] })).status).toBe("nothing_to_post"); // reels off by default
    expect(planWeek(base({ assets: [video], allowReels: true })).ideas[0]?.format).toBe("reel");
    expect(planWeek(base({ assets: [{ ...img("w1"), ratio: "9:16" }] })).status).toBe("nothing_to_post"); // 9:16 image is not a feed format
  });
  it("is deterministic and idempotent: same input, same keys", () => {
    const a = planWeek(base()).ideas.map((i) => i.idempotencyKey);
    expect(planWeek(base()).ideas.map((i) => i.idempotencyKey)).toEqual(a);
    expect(a[0]).toBe(itemIdempotencyKey("w1", planWeek(base()).ideas[0]!.ideaKey, planWeek(base()).ideas[0]!.day));
  });
  it("seed captions: link on Facebook only, no invented text", () => {
    const i = planWeek(base()).ideas[0]!;
    const c = seedCaptions(i, base().brief);
    expect(c.facebook).toContain("https://joes.example/book?utm_source=facebook&utm_medium=organic");
    expect(c.instagram).not.toMatch(/https?:/);
    const ctx = { facts: [...base().brief.facts, ...base().brief.services, i.asset.headline], allowedUrls: ["https://joes.example/book"], prohibitedTopics: [] };
    expect(guardCaption(c.facebook!, "facebook", ctx)).toEqual([]);
    expect(guardCaption(c.instagram!, "instagram", ctx)).toEqual([]);
  });
});

describe("time", () => {
  it("zonedToUtc handles DST and the ISO week", () => {
    expect(zonedToUtc("2026-12-10", 10, "America/New_York").toISOString()).toBe("2026-12-10T15:00:00.000Z");
    expect(zonedToUtc("2026-07-10", 10, "America/New_York").toISOString()).toBe("2026-07-10T14:00:00.000Z");
    expect(weekLabel(new Date("2026-12-09T12:00:00Z"))).toBe("2026-W50");
  });
});

describe("publish decisions", () => {
  const pol = { paused: false, channels: ["facebook", "instagram"] as const };
  const conn = { status: "connected", grantedScopes: organicScopesFor(["facebook", "instagram"], false), igLinked: true };
  const due = { status: "scheduled", scheduledFor: new Date(NOW.getTime() - 60_000), channels: ["facebook", "instagram"] as const };
  it("blocks every unsafe state", () => {
    expect(itemBlock(due, pol, conn, false, NOW)).toBeNull();
    expect(itemBlock({ ...due, status: "approval_pending" }, pol, conn, false, NOW)?.reason).toMatch(/status/);
    expect(itemBlock({ ...due, status: "draft" }, pol, conn, false, NOW)).not.toBeNull();
    expect(itemBlock({ ...due, scheduledFor: new Date(NOW.getTime() + 1000) }, pol, conn, false, NOW)?.reason).toBe("not due yet");
    expect(itemBlock(due, { ...pol, paused: true }, conn, false, NOW)?.reason).toBe("content paused");
    expect(itemBlock(due, pol, conn, true, NOW)?.reason).toMatch(/paused/);
    expect(itemBlock(due, pol, { ...conn, status: "needs_reconnect" }, false, NOW)?.reason).toMatch(/needs_reconnect/);
    expect(itemBlock(due, pol, null, false, NOW)).not.toBeNull();
    expect(itemBlock({ ...due, scheduledFor: new Date(NOW.getTime() - 30 * 3_600_000) }, pol, conn, false, NOW)).toMatchObject({ terminal: true });
  });
  it("only channels opted in, permitted by scopes and linked", () => {
    expect(publishableChannels(due, pol, conn).ok).toEqual(["facebook", "instagram"]);
    expect(publishableChannels(due, { ...pol, channels: ["facebook"] }, conn).blocked).toEqual([{ channel: "instagram", reason: "channel not opted in" }]);
    expect(publishableChannels(due, pol, { ...conn, grantedScopes: ["pages_show_list"] }).ok).toEqual([]);
    expect(publishableChannels(due, pol, { ...conn, igLinked: false }).blocked[0]?.reason).toMatch(/Instagram professional/);
  });
  it("claim decisions: never resend posted/unconfirmed/fresh claims; retry only after backoff and below the cap", () => {
    const row = (o: Partial<{ status: "posting" | "posted" | "failed" | "unconfirmed"; attempts: number; error: string | null; ageMs: number }>) => ({ status: "failed" as const, attempts: 1, error: "Meta photos: boom", ...o, updatedAt: new Date(NOW.getTime() - (o.ageMs ?? 0)) });
    expect(claimDecision(undefined, NOW)).toEqual({ action: "create" });
    expect(claimDecision(row({ status: "posted" }), NOW).action).toBe("skip");
    expect(claimDecision(row({ status: "unconfirmed", ageMs: 9e9 }), NOW).action).toBe("skip");
    expect(claimDecision(row({ status: "posting", ageMs: 60_000 }), NOW).action).toBe("skip");
    expect(claimDecision(row({ status: "posting", ageMs: 31 * 60_000 }), NOW).action).toBe("mark_unconfirmed");
    expect(claimDecision(row({ ageMs: 60_000 }), NOW)).toMatchObject({ action: "skip", reason: "waiting to retry" });
    expect(claimDecision(row({ ageMs: 16 * 60_000 }), NOW).action).toBe("retry");
    expect(claimDecision(row({ attempts: 3, ageMs: 9e9 }), NOW).action).toBe("skip");
    expect(claimDecision(row({ error: "policy: refused", ageMs: 9e9 }), NOW).action).toBe("skip");
    expect(claimDecision(row({ error: "auth: expired", attempts: 3, ageMs: 1 }), NOW).action).toBe("retry");
  });
  it("classifies Meta failures", () => {
    expect(classifyFailure("Meta photos: Error validating access token: Session has expired (code 190)")).toBe("auth");
    expect(classifyFailure("Meta photos: (#200) Requires pages_manage_posts permission (code 200)")).toBe("auth");
    expect(classifyFailure("Meta media: Your content violates our community standards (code 368)")).toBe("policy");
    expect(classifyFailure("TypeError: fetch failed")).toBe("unconfirmed");
    expect(classifyFailure("Meta media_publish: no media id")).toBe("unconfirmed");
    expect(classifyFailure("Meta photos: temporarily unavailable (code 2)")).toBe("retryable");
    expect(classifyFailure("Meta photos: rate limit reached (code 4)")).toBe("retryable");
  });
  it("rolls channel results up: partial when one channel is ok and the other is not", () => {
    const ch = ["facebook", "instagram"] as const;
    expect(rollupStatus(ch, { facebook: { status: "posted" }, instagram: { status: "posted" } })).toBe("published");
    expect(rollupStatus(ch, { facebook: { status: "posted" }, instagram: { status: "failed" } })).toBe("partial");
    expect(rollupStatus(ch, { facebook: { status: "failed" }, instagram: { status: "failed" } })).toBe("failed");
    expect(rollupStatus(ch, { facebook: { status: "posted" } })).toBe("partial");
    expect(rollupStatus(ch, {})).toBe("scheduled");
  });
});
void ({} as Policy);

import { GRAPH_SCOPES } from "@/lib/ads/meta/core/oauth";
import { organicAuthorizeUrl, organicRedirectUri } from "../organic/customer-server";

describe("organic connect is separate from the paid connect", () => {
  it("authorize URL carries only organic scopes, never the paid ones, and rerequests after a first connect", () => {
    const u = new URL(organicAuthorizeUrl({ appId: "A", redirectUri: "https://x.test/api/ads/growth/organic/callback", state: "s", scopes: organicScopesFor(["facebook"], false), version: "v25.0", rerequest: true }));
    const scopes = u.searchParams.get("scope")!.split(",");
    expect(scopes).toEqual(["pages_show_list", "pages_read_engagement", "pages_manage_posts"]);
    for (const paid of ["ads_management", "business_management", "pages_manage_ads"]) expect(scopes).not.toContain(paid);
    expect(u.searchParams.get("auth_type")).toBe("rerequest");
    expect(GRAPH_SCOPES).toContain("ads_management"); // paid list untouched
    expect(GRAPH_SCOPES).not.toContain("pages_manage_posts");
  });
  it("derives the callback from the paid redirect URI unless overridden", () => {
    const old = { ...process.env };
    process.env.META_REDIRECT_URI = "https://www.komendly.com/api/ads/meta/callback"; delete process.env.META_ORGANIC_REDIRECT_URI;
    expect(organicRedirectUri()).toBe("https://www.komendly.com/api/ads/growth/organic/callback");
    process.env.META_ORGANIC_REDIRECT_URI = "https://o.test/cb";
    expect(organicRedirectUri()).toBe("https://o.test/cb");
    process.env = old;
  });
});
