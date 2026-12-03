// Dec 3 online-sellers rewrite: online copy arms, the online audience/segments, and "online leads first" sending.
import { describe, expect, it } from "vitest";
import { buildOutboundEmail, bodyWordCount, checkOutboundEmail, hasBannedClaim, NOLAN_SIGNOFF, ONLINE_COPY, type OutboundCopyContext } from "../../src/lib/ads/outbound/copy";
import { armAudience, checkArmContent, seedArms } from "../src/arms";
import { toAdlibPlace } from "../src/adlib";
import { codexSearchPrompt } from "../src/sources";
import { assignLeads } from "../src/sender";
import { activeNiches, audienceOf, ONLINE_CITY, ONLINE_NICHES } from "../src/targets";
import { fakeDb } from "./fakes";

const POSTAL = "2211 Cole St, Birmingham, MI 48009";
const UNSUB = "https://www.komendly.com/u/unsub123";
const ctx = (c: (typeof ONLINE_COPY)[number], step: 1 | 2 = 1): OutboundCopyContext => ({
  step, businessName: "Moss & Wick Candle Co", city: "Online", niche: "online stores", senderName: "Nolan", headline: null,
  claimUrl: "https://www.komendly.com/g/gift123", unsubscribeUrl: UNSUB, postalAddress: POSTAL,
  variant: c.dimension === "subject" ? { subject: c.template } : c.dimension === "body" ? { body: c.template } : { followup: c.template },
});
const FORBIDDEN = /unlimited|guarantee|promis|\bleads?\b|\bsales\b|results?\b|\broi\b|revenue|in minutes|one[- ]click|auto-?publish|auto-?post|limited time|discount|% off/i;
const aboveFooter = (t: string) => t.split("\n--\n")[0] ?? t;

describe("online-seller copy arms", () => {
  it("2 subjects, 3 bodies, 1 follow-up, all audience online and valid arms", () => {
    const by = (d: string) => ONLINE_COPY.filter((c) => c.dimension === d).length;
    expect([by("subject"), by("body"), by("followup")]).toEqual([2, 3, 1]);
    const seeds = seedArms();
    for (const c of ONLINE_COPY) {
      expect(c.audience).toBe("online");
      const seed = seeds.find((a) => a.dimension === c.dimension && a.key === c.key);
      expect(seed, c.key).toBeDefined();
      expect(armAudience(seed!.content)).toBe("online");
      expect(checkArmContent(c.dimension, seed!.content), c.key).toBeNull();
    }
  });
  for (const c of ONLINE_COPY) {
    it(`${c.key}: no banned words or claims, no {city}, one {link} (bodies/follow-up) signed by Nolan`, () => {
      expect(c.template).not.toContain("{city}");
      expect(c.template).not.toMatch(FORBIDDEN);
      expect(hasBannedClaim(c.template.replace(/\{\w+\}/g, "X"))).toBe(false);
      if (c.dimension === "subject") return;
      expect(c.template.split("{link}").length - 1).toBe(1);
      expect(c.template.trim().endsWith(NOLAN_SIGNOFF)).toBe(true);
      const step = c.dimension === "body" ? 1 : 2;
      const mail = buildOutboundEmail(ctx(c, step));
      expect(checkOutboundEmail(mail, ctx(c, step))).toBeNull();
      expect(aboveFooter(mail.text)).not.toMatch(FORBIDDEN);
      expect(mail.text).toContain("Komendly");
      expect(mail.text).toContain(`\n--\nKomendly, ${POSTAL}\nNot for you? Reply "stop" or unsubscribe: ${UNSUB}`);
      expect(bodyWordCount(mail.text)).toBeLessThan(90);
      // Prices only as the real ones.
      for (const p of c.template.match(/\$\d+/g) ?? []) expect(["$97", "$197"]).toContain(p);
    });
  }
});

describe("online audience", () => {
  it("online niches are online, not city-bound, and the only active ones", () => {
    for (const n of ONLINE_NICHES) expect(audienceOf(n.niche)).toBe("online");
    // Market pick 3 Dec 2026: online stores only; the other online niches stay defined but inactive.
    expect(activeNiches()).toEqual(["online stores"]);
    expect(ONLINE_NICHES.map((n) => n.niche)).toContain("coaches");
    const segs = seedArms().filter((a) => a.dimension === "segment" && (a.content as { audience?: string }).audience === "online");
    expect(segs).toHaveLength(ONLINE_NICHES.length);
    for (const s of segs) expect((s.content as { cities: string[] }).cities).toEqual([ONLINE_CITY]);
    expect(checkArmContent("segment", { niche: "coaches", cities: ["Austin, TX"], audience: "online" })).toMatch(/city/);
  });
  it("Ad Library rows for online niches import with no location; platform domains are dropped", () => {
    const p = toAdlibPlace({ page_name: "Moss & Wick", website: "https://mossandwick.com/products/x", niche: "online stores" }, "adlib-t");
    expect("skip" in p ? p.skip : { city: p.city, state: p.state, niche: p.niche, website: p.website }).toEqual({ city: "Online", state: "US", niche: "online stores", website: "https://mossandwick.com/" });
    expect(toAdlibPlace({ page_name: "X", website: "https://x.myshopify.com", niche: "online stores" }, "t")).toEqual({ skip: "excluded_domain" });
    expect(toAdlibPlace({ page_name: "X", website: "https://stan.store/x", niche: "coaches" }, "t")).toEqual({ skip: "excluded_domain" });
  });
  it("Codex search for online sellers is not city-bound", () => {
    const q = codexSearchPrompt("coaches", ONLINE_CITY, [], 0);
    expect(q).toMatch(/US-based coaches/);
    expect(q).not.toMatch(/Online, US|locally owned/);
  });
});

describe("online leads go out first, local leads use the capacity left", () => {
  const now = new Date("2026-11-17T15:00:00Z"); // Tuesday 10:00 ET
  const lead = (id: string, niche: string, extra: Record<string, unknown> = {}) => ({
    id, niche, emailCheck: "valid", email: `${id}@${id}.com`, domain: `${id}.com`, status: "ad_made", step: 0, mailboxId: null, system: null,
    timezone: "America/New_York", repliedAt: null, clickedAt: null, lastSentAt: null, voiceStatus: null, ...extra,
  });
  const local = [lead("l1", "roofers"), lead("l2", "dentists"), lead("lf", "plumbers", { status: "sent", step: 1, mailboxId: "m1", lastSentAt: new Date("2026-11-01T15:00:00Z") })];
  const online = [lead("o1", "online stores"), lead("o2", "online stores")];
  const db = () => fakeDb({ outboundLead: { findMany: (a) => ((a as { where: { niche?: unknown } }).where.niche ? online : [...local, ...online]) } }).db;
  it("fills mailboxes with online leads before local ones, keeping a local follow-up in its own mailbox", async () => {
    const plan = await assignLeads(db(), ["m1", "m2", "m3"], now, 4, 2);
    expect(Object.fromEntries([...plan].map(([m, r]) => [m, r.lead.id]))).toEqual({ m2: "o1", m3: "o2", m1: "lf" });
  });
  it("local leads still go out with spare mailboxes, so volume never drops", async () => {
    const plan = await assignLeads(db(), ["m1", "m2", "m3", "m4", "m5"], now, 4, 2);
    expect(plan.size).toBe(5);
    expect(new Set([...plan.values()].map((r) => r.lead.id))).toEqual(new Set(["o1", "o2", "lf", "l1", "l2"]));
  });
  it("with too few mailboxes only online leads go", async () => {
    const plan = await assignLeads(db(), ["m2", "m3"], now, 4, 2);
    expect([...plan.values()].map((r) => r.lead.id).sort()).toEqual(["o1", "o2"]);
  });
});

import { copyLiveSince } from "../src/governor";
describe("governor window", () => {
  it("the no-positive-reply window starts when the online bodies went live; local bodies stay live for queued local leads", async () => {
    const arms = [
      { createdAt: new Date("2026-11-29T00:00:00Z"), content: { template: "local" } },
      { createdAt: new Date("2026-11-11T00:00:00Z"), content: { template: "agency", audience: "agency" } },
      { createdAt: new Date("2026-12-03T15:00:00Z"), content: { template: "online", audience: "online" } },
    ];
    expect(await copyLiveSince(fakeDb({ klyArm: { findMany: () => arms } }).db)).toEqual(new Date("2026-12-03T15:00:00Z"));
    expect(await copyLiveSince(fakeDb({ klyArm: { findMany: () => arms.slice(0, 2) } }).db)).toEqual(new Date("2026-11-29T00:00:00Z"));
    expect(seedArms().some((a) => a.key === "n29-facebook-q")).toBe(true);
  });
});

describe("market pick (3 Dec 2026): online stores only", () => {
  it("coaches, course creators, authors and creators are not active; stores get the ad-runner hint", async () => {
    const { activeNiches } = await import("../src/targets");
    const { onlineSearchPrompt } = await import("../src/sources");
    for (const n of ["coaches", "course creators", "authors", "creators"]) expect(activeNiches()).not.toContain(n);
    expect(onlineSearchPrompt("online stores", [], 0)).toMatch(/advertise on Facebook or Instagram/);
    expect(onlineSearchPrompt("coaches", [], 0)).not.toMatch(/advertise on Facebook/);
  });
});
