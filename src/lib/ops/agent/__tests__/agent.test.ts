import { describe, expect, it } from "vitest";
import { EMERGENCY_FLAGS } from "../../control/emergency";
import { CodeFixTaskSchema, OPS_AGENT_FLAG, parseTask } from "../contract";
import { lintCustomerReply } from "../copy-lint";
import { customerFacts, factsText, productFacts } from "../facts";
import { classifyMessage, goodwillAllowed, goodwillKey, humanOnlyAlert, isInternalEmail, refundAllowed, replyAllowed, rerouteActive, rerouteReplyTo, type RefundGate } from "../policy";

const facts = factsText(productFacts());
const rules = (t: string) => lintCustomerReply(t, { facts }).map((i) => i.rule);
const now = new Date("2026-11-30T12:00:00Z");
const day = 86_400_000;

describe("contract", () => {
  it("code_fix matches the ops-coder contract exactly", () => {
    const t = { kind: "code_fix", key: "fix:render_motion_too_large", title: "Motion renders too large", detail: "render_motion dead: Output invalid or too large (job x)", area: "engine", severity: "p2", createdBy: "ops-agent" };
    expect(CodeFixTaskSchema.parse(t)).toEqual(t);
    expect(parseTask({ ...t, area: "mobile" })).toBeNull();
    expect(parseTask({ ...t, createdBy: "someone" })).toBeNull();
  });
  it("other kinds share the ops_task name and parse with defaults", () => {
    const t = parseTask({ kind: "support", key: "support:em1", title: "Re: x", detail: "hi", createdBy: "ops-agent" });
    expect(t).toMatchObject({ kind: "support", severity: "p3", email: null, refs: {} });
  });
  it("ops_agent is an emergency (kill switch) flag", () => expect(EMERGENCY_FLAGS).toContain(OPS_AGENT_FLAG));
});

describe("copy lint", () => {
  it("passes a plain, grounded reply", () => {
    expect(rules("Hi Mike,\n\nSorry about that. I re-ran the two ads that failed, and they are in your pack now. Open your pack from your Komendly dashboard and use the Download button on each ad.\n\nOzzy, Komendly support")).toEqual([]);
  });
  it.each([
    ["You will get more leads with these ads.", "promise_results"],
    ["We guarantee 3x more sales.", "promise_results"],
    ["Publish to Meta with one click.", "one_click_meta"],
    ["Your Ad Department plan publishes your ads to Facebook for you.", "diy_publishes"],
    ["You get unlimited ads.", "unlimited"],
    ["Other customers saw great results with this.", "invented_results"],
    ["Please verify your email first.", "email_verification"],
    ["Happy to hop on a call.", "phone"],
    ["This is Nolan, happy to help.", "impersonation"],
    ["It will be fixed within 2 hours.", "timeline"],
    ["It costs $59 a month.", "price"],
    ["See https://bit.ly/x", "foreign_link"],
    ["Hi [NAME], thanks", "placeholder"],
  ])("blocks %s", (text, rule) => expect(rules(text)).toContain(rule));
  it("allows negated claims, facts-pack timelines and prices, own links", () => {
    expect(rules("We can't promise a number of leads or sales.")).toEqual([]);
    // Growth Autopilot paused: its "within 7 days" guarantee is not in the facts pack, the Ad Department 72-hour window is.
    expect(rules("It's $9 once. The $97 first month: start within 72 hours of getting your free ads.")).toEqual([]);
    expect(rules("Your ads are live in your Facebook account within 7 days of you connecting Meta.")).toContain("timeline");
    expect(rules("Your pack: https://www.komendly.com/ads")).toEqual([]);
  });
});

describe("facts pack", () => {
  it("is built from the code of record", () => {
    expect(facts).toContain("[offer.refund_guarantee]");
    expect(facts).toContain("[offer.diy_not_published]");
    expect(facts).toContain("[kb.download]");
    expect(facts).not.toMatch(/unlimited ads/i);
  });
  it("customer facts describe DB state", () => {
    const f = factsText(customerFacts({ email: "a@b.com", name: null, workspaceId: "w", businessName: "B", plan: "starter", subscriptionStatus: "none", creditBalance: 3, purchases: ["unlock_pack $9"], runs: [{ id: "r1", status: "partial", createdAt: now.toISOString(), readyAds: 8, failedAds: 2, totalAds: 10 }], refunds: [], goodwillGranted: [], metaConnected: null, adsLive: null, optedOut: false, recentEmails: [] }));
    expect(f).toContain("8 of 10 ads ready");
    expect(factsText(customerFacts(null))).toContain("no Komendly account");
  });
});

describe("policy", () => {
  it("internal addresses", () => {
    for (const e of ["x@getkomendly.com", "nolan@komendly.com", "a@prestyj.com", "sold@nolangrout.com", "ngrout70@gmail.com"]) expect(isInternalEmail(e)).toBe(true);
    expect(isInternalEmail("robb@rhillenterprisesinc.com")).toBe(false);
  });
  it("classifies angry/legal/opt-out/refund", () => {
    expect(classifyMessage("I will contact my lawyer")).toContain("legal");
    expect(classifyMessage("This is a rip-off")).toContain("angry");
    expect(classifyMessage("STOP")).toContain("opt_out");
    expect(classifyMessage("Can I get a refund please?")).toContain("refund_request");
    expect(classifyMessage("I couldn't download my ads")).toEqual([]);
  });
  const base = { to: "c@cust.com", testing: false, optedOutAt: null, customerMessageAt: now, flags: [], repliesToCustomer24h: 0, repliesToday: 0 };
  it("reply gate", () => {
    expect(replyAllowed(base).ok).toBe(true);
    expect(replyAllowed({ ...base, to: "x@getkomendly.com" }).ok).toBe(false);
    expect(replyAllowed({ ...base, to: "x@getkomendly.com", testing: true }).ok).toBe(true);
    expect(replyAllowed({ ...base, flags: ["angry"] }).ok).toBe(false);
    expect(replyAllowed({ ...base, flags: ["opt_out"] }).ok).toBe(false);
    expect(replyAllowed({ ...base, optedOutAt: new Date(now.getTime() + 1) }).ok).toBe(false);
    expect(replyAllowed({ ...base, optedOutAt: new Date(now.getTime() - day) }).ok).toBe(true);
    expect(replyAllowed({ ...base, customerMessageAt: null }).ok).toBe(false);
    expect(replyAllowed({ ...base, repliesToCustomer24h: 2 }).ok).toBe(false);
    expect(replyAllowed({ ...base, to: "noreply@x.com" }).ok).toBe(false);
  });
  it("goodwill <= 25 per incident, once", () => {
    const g = { amount: 25, grantedThisIncident: 0, grantedToday: 0, workspaceId: "w", paying: true };
    expect(goodwillAllowed(g).ok).toBe(true);
    expect(goodwillAllowed({ ...g, amount: 26 }).ok).toBe(false);
    expect(goodwillAllowed({ ...g, amount: 2.5 }).ok).toBe(false);
    expect(goodwillAllowed({ ...g, grantedThisIncident: 5 }).ok).toBe(false);
    expect(goodwillAllowed({ ...g, workspaceId: null }).ok).toBe(false);
    expect(goodwillKey("w", "support:e1")).toBe("ops-goodwill:w:support:e1");
  });
  const rg: RefundGate = {
    customerMessage: "Hi, this isn't for me. Please refund my payment.", customerFrom: "C@cust.com", accountEmail: "c@cust.com", quote: "Please refund my payment", basis: "30_day",
    selfRefund: { firstPaid: { invoiceId: "in_1", amountCents: 19700, at: new Date(now.getTime() - 5 * day) }, subscriptionLive: true, workspaceRefunds: 0, priorSelfRefund: false, now },
    breach: null, teamPlan: false, refundsToday: 0,
  };
  it("refund only on a written request inside the guarantee", () => {
    expect(refundAllowed(rg)).toEqual({ ok: true, basis: "30_day", invoiceId: "in_1", amountCents: 19700 });
    expect(refundAllowed({ ...rg, quote: "refund my whole year" }).ok).toBe(false);
    expect(refundAllowed({ ...rg, customerFrom: "other@x.com" }).ok).toBe(false);
    expect(refundAllowed({ ...rg, customerMessage: "this isn't for me, thanks", quote: "this isn't for me" }).ok).toBe(false);
    expect(refundAllowed({ ...rg, selfRefund: { ...rg.selfRefund, firstPaid: { invoiceId: "in_1", amountCents: 19700, at: new Date(now.getTime() - 31 * day) } } }).ok).toBe(false);
    expect(refundAllowed({ ...rg, refundsToday: 2 }).ok).toBe(false);
  });
  it("live-in-7-days refund: team plan + our-side breach only", () => {
    const late = { ...rg, basis: "live_7_day" as const, selfRefund: { ...rg.selfRefund, firstPaid: { invoiceId: "in_1", amountCents: 9700, at: new Date(now.getTime() - 40 * day) } } };
    expect(refundAllowed({ ...late, teamPlan: true, breach: { cause: "not_live" } }).ok).toBe(true);
    expect(refundAllowed({ ...late, teamPlan: true, breach: { cause: "budget_not_set" } }).ok).toBe(false);
    expect(refundAllowed({ ...late, teamPlan: false, breach: { cause: "not_live" } }).ok).toBe(false);
  });
  it("human-only alerts and re-route switch", () => {
    expect(humanOnlyAlert("Meta: verify your identity", "")).toBe(true);
    expect(humanOnlyAlert("Komendly delivery: 2 paid issues need you", "Job dead")).toBe(false);
    const hb = { flagOn: true, heartbeatAt: now, meta: { dry: false, reroute: true }, now };
    expect(rerouteActive(hb)).toBe(true);
    expect(rerouteActive({ ...hb, meta: { dry: true, reroute: true } })).toBe(false);
    expect(rerouteActive({ ...hb, flagOn: false })).toBe(false);
    expect(rerouteActive({ ...hb, heartbeatAt: new Date(now.getTime() - 3_600_000) })).toBe(false);
    expect(rerouteReplyTo("nolan@prestyj.com", "hello@getkomendly.com")).toBe("hello@getkomendly.com");
    expect(rerouteReplyTo("nolan@komendly.com", "hello@getkomendly.com")).toBe("hello@getkomendly.com");
  });
});
