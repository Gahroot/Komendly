import { describe, expect, it } from "vitest";
import { komendlyAdFrom, komendlyUrlTags, withKomendlyTags } from "@/lib/ads/attribution";
import { planFromRecords, productHandleFrom, recipientAllowed, signOptOut, snapshotFor, sourceEvents, summarize, verifyOptOut, LIVE, type WorkflowState, type CheckoutRecord, type OrderRecord, type FreshRecord } from "../live";
import { decideDispatch } from "../policy";

const T0 = 1_800_000_000_000;
const rule = (kind: "conversion" | "repeat_sale") => ({ kind, url: "https://shop.example/products/refill-pack", offer: "Refill pack", message: "Still thinking it over?", delayHours: 1, version: "3", approvedAt: T0, productHandle: "refill-pack" });
const state = (over: Partial<WorkflowState> = {}): WorkflowState => ({ revision: 1, status: "active", shopDomain: "komendly-test-store.myshopify.com", activatedAt: T0, testMode: false,
  rules: { conversion: rule("conversion"), repeat_sale: { ...rule("repeat_sale"), delayHours: 24 * 30 } }, sync: { lastAttemptAt: null, lastOkAt: null, failingStep: null, error: null }, ...over });
const checkout = (over: Partial<CheckoutRecord> = {}): CheckoutRecord => ({ id: "gid://shopify/AbandonedCheckout/1", createdAt: T0 + 60_000, completedAt: null, customerGid: "gid://shopify/Customer/9", handles: ["refill-pack"], total: { amountMinor: 2500, currency: "USD" }, recoverUrl: "https://x/recover", ...over });
const order = (over: Partial<OrderRecord> = {}): OrderRecord => ({ id: "gid://shopify/Order/5", name: "#1005", createdAt: T0 + 120_000, test: false, financial: "PAID", cancelled: false, customerGid: "gid://shopify/Customer/9", handles: ["refill-pack"], total: { amountMinor: 2500, currency: "USD" }, refundedMinor: 0, komendlyAdId: null, ...over });

describe("live follow-up planning", () => {
  it("queues one conversion and one refill action for fresh, eligible records only", () => {
    const now = T0 + 10 * 60_000;
    const plans = planFromRecords("ws1", state(), [checkout(), checkout({ id: "old", createdAt: T0 - 1 }), checkout({ id: "done", completedAt: T0 + 1 }), checkout({ id: "other", handles: ["hat"] }), checkout({ id: "anon", customerGid: null })], [order(), order({ id: "t", test: true }), order({ id: "pending", financial: "PENDING" })], now);
    expect(plans.map((p) => [p.payload.kind, p.payload.recordId])).toEqual([["conversion", "gid://shopify/AbandonedCheckout/1"], ["repeat_sale", "gid://shopify/Order/5"]]);
    expect(plans[0].payload.dueAt).toBe(T0 + 60_000 + 3_600_000);
    expect(plans[1].payload.dueAt).toBe(T0 + 120_000 + 30 * 24 * 3_600_000);
    // Same records again => same keys (AdJob/AdsEvent ids dedupe them).
    expect(planFromRecords("ws1", state(), [checkout()], [], now)[0].action.key).toBe(plans[0].action.key);
  });
  it("refill reminders cover past buyers only when the reminder falls due after approval", () => {
    const now = T0 + 60_000;
    const ids = planFromRecords("ws1", state(), [], [order({ id: "recent", createdAt: T0 - 10 * 864e5 }), order({ id: "stale", createdAt: T0 - 40 * 864e5 })], now).map((p) => p.payload.recordId);
    expect(ids).toEqual(["recent"]);
  });
  it("plans nothing while paused", () => {
    expect(planFromRecords("ws1", state({ status: "paused" }), [checkout()], [order()], T0 + 1e7)).toEqual([]);
  });
  it("extracts the product handle from the owner's page", () => {
    expect(productHandleFrom("https://shop.example/collections/a/products/Refill-Pack?variant=1")).toBe("refill-pack");
    expect(productHandleFrom("https://shop.example/")).toBeNull();
  });
  it("source events keep no contact details and mark test orders", () => {
    const rows = sourceEvents("ws1", [checkout()], [order({ test: true, refundedMinor: 500 })]);
    expect(rows.map((r) => r.props.type)).toEqual(["checkout_abandoned", "order_paid", "order_refunded"]);
    expect(JSON.stringify(rows)).not.toContain("Customer/9");
    expect(rows[1].props.test).toBe(true);
  });
});

describe("execution-time snapshot", () => {
  const [conv] = planFromRecords("ws1", state(), [checkout()], [], T0 + 10 * 60_000);
  const base: { state: WorkflowState; subscription: "active" | "ended" | "unknown"; connected: boolean | null; optedOut: boolean; flagOn: boolean } = { state: state(), subscription: "active", connected: true, optedOut: false, flagOn: true };
  const fresh: FreshRecord = { checkoutCompleted: false, orderedSince: false, marketing: "SUBSCRIBED", existingEmail: "NOT_SENT", email: "buyer@example.com" };
  const due = conv.action.dueAt;
  const decide = (over: Partial<typeof base> & { fresh?: FreshRecord | null }) => decideDispatch(conv.action, snapshotFor("ws1", conv.action, { ...base, fresh, ...over }), due);
  it("sends only when everything is known and permitted", () => expect(decide({}).status).toBe("send"));
  it("stops when the buyer paid, opted out, or Shopify's own email acted", () => {
    expect(decide({ fresh: { ...fresh, checkoutCompleted: true } })).toEqual({ status: "stop", reason: "paid" });
    expect(decide({ fresh: { ...fresh, orderedSince: true } })).toEqual({ status: "stop", reason: "paid" });
    expect(decide({ optedOut: true })).toEqual({ status: "stop", reason: "opted_out" });
    expect(decide({ fresh: { ...fresh, marketing: "NOT_SUBSCRIBED" } })).toEqual({ status: "stop", reason: "opted_out" });
    expect(decide({ fresh: { ...fresh, existingEmail: "SCHEDULED" } })).toEqual({ status: "stop", reason: "existing_flow_acted" });
  });
  it("stops on pause, kill switch, disconnect, ended subscription, changed rule", () => {
    expect(decide({ state: state({ status: "paused" }) })).toEqual({ status: "stop", reason: "paused" });
    expect(decide({ flagOn: false })).toEqual({ status: "stop", reason: "paused" });
    expect(decide({ connected: false })).toEqual({ status: "stop", reason: "disconnected" });
    expect(decide({ subscription: "ended" })).toEqual({ status: "stop", reason: "subscription_ended" });
    expect(decide({ state: state({ rules: { conversion: { ...rule("conversion"), version: "4" } } }) })).toEqual({ status: "stop", reason: "rule_changed" });
  });
  it("unknown provider state goes to review, never send", () => {
    expect(decide({ fresh: null }).status).toBe("review");
    expect(decide({ connected: null }).status).toBe("review");
    expect(decide({ fresh: { ...fresh, email: null } }).status).toBe("review");
    expect(decide({ fresh: { ...fresh, existingEmail: null } as never }).status).toBe("review");
  });
});

describe("guards", () => {
  it("opt-out tokens are signed and scoped", () => {
    const t = signOptOut("ws1", "c_abc", "s3cret");
    expect(verifyOptOut(t, "s3cret")).toEqual({ workspaceId: "ws1", customerRef: "c_abc" });
    expect(verifyOptOut(t, "other")).toBeNull();
    expect(verifyOptOut(`${t}x`, "s3cret")).toBeNull();
    expect(verifyOptOut(t, "")).toBeNull();
  });
  it("test mode only delivers to allowlisted inboxes", () => {
    expect(recipientAllowed("Buyer@Team.com", { FOLLOW_UP_RECIPIENT_ALLOWLIST: "buyer@team.com" })).toBe(true);
    expect(recipientAllowed("someone@else.com", { FOLLOW_UP_RECIPIENT_ALLOWLIST: "buyer@team.com" })).toBe(false);
    expect(recipientAllowed("someone@else.com", {})).toBe(false);
    expect(recipientAllowed("someone@else.com", { FOLLOW_UP_SEND_MODE: "live" })).toBe(true);
  });
  it("tags Komendly ad links without overwriting the owner's own tags, and reads them back", () => {
    expect(komendlyUrlTags({ medium: "paid_social", adId: "ad_1" })).toBe("utm_source=komendly&utm_medium=paid_social&utm_campaign=ozzy&utm_content=ad_1");
    expect(withKomendlyTags("https://s.com/p?x=1", { medium: "export", adId: "ad_1" })).toBe("https://s.com/p?x=1&utm_source=komendly&utm_medium=export&utm_campaign=ozzy&utm_content=ad_1");
    expect(withKomendlyTags("https://s.com/p?utm_source=fb", { medium: "export", adId: "ad_1" })).toBe("https://s.com/p?utm_source=fb");
    expect(komendlyAdFrom({ source: "Komendly", content: "ad_1" })).toBe("ad_1");
    expect(komendlyAdFrom({ source: "facebook", content: "ad_1" })).toBeNull();
    expect(komendlyAdFrom({ source: "komendly", content: "<script>" })).toBeNull();
  });
});

describe("weekly summary", () => {
  it("separates delivery, verified orders, ad revenue, and excludes test data", () => {
    const now = T0 + 3 * 864e5;
    const row = (name: string, props: unknown) => ({ id: Math.random().toString(), name, createdAt: now - 1000, props });
    const out = (o: object) => ({ orderId: Math.random().toString(), orderName: "#1", status: "verified_paid", matched: true, actionId: null, matchEvidence: "e", amountMinor: 2500, refundedMinor: 0, currency: "USD", at: now, test: false, ...o });
    const s = summarize([
      row(LIVE.ACTION, { status: "sent", kind: "conversion", ruleVersion: "3", recordId: "r", customerRef: "c", dueAt: 0, at: 0, reason: null, receiptId: "m", test: false }),
      row(LIVE.ACTION, { status: "stopped", kind: "conversion", ruleVersion: "3", recordId: "r2", customerRef: "c", dueAt: 0, at: 0, reason: "paid", receiptId: null, test: false }),
      row(LIVE.OUTCOME, out({ via: "ozzy_follow_up" })),
      row(LIVE.OUTCOME, out({ via: "komendly_ad", adId: "ad_1", amountMinor: 4000 })),
      row(LIVE.OUTCOME, out({ via: "komendly_ad", test: true })),
    ], now);
    // Legacy via=ozzy_follow_up rows were timing-only matches: shown as an association, never as a result.
    expect(s).toMatchObject({ delivered: 1, stopped: 1, verifiedOrders: 1, adOrders: 1, adRevenueMinor: 4000, matchedRevenueMinor: 0, associatedOrders: 0, replies: null });
  });
});

import { nextCreative } from "../live";
describe("next creative", () => {
  const now = T0 + 864e5;
  const src = (type: string, handles: string[], test = false) => ({ id: Math.random().toString(), name: LIVE.SOURCE, createdAt: now - 1000, props: { source: "shopify", type, recordId: "r", occurredAt: now, test, customerRef: null, handles, komendlyAdId: null, amountMinor: 1, currency: "USD", label: null } });
  it("prefers a Komendly ad with verified orders, then checkout hesitation, then best seller; cites the pattern", () => {
    const won = { id: "o", name: LIVE.OUTCOME, createdAt: now - 1000, props: { orderId: "o", orderName: "#1", status: "verified_paid", matched: true, via: "komendly_ad", adId: "ad_7", actionId: null, matchEvidence: "e", amountMinor: 4900, refundedMinor: 0, currency: "USD", at: now, test: false } };
    expect(nextCreative([won, src("order_paid", ["hat"])], now, "https://s.com")).toMatchObject({ kind: "winning_ad", adId: "ad_7" });
    expect(nextCreative([src("checkout_abandoned", ["refill-pack"]), src("checkout_abandoned", ["refill-pack"]), src("order_paid", ["hat"])], now, "https://s.com")?.reason).toContain("2 shoppers left checkout with refill pack");
    expect(nextCreative([src("order_paid", ["hat"]), src("order_paid", ["hat"], true)], now, "https://s.com")?.reason).toContain("hat sold 1 time");
    expect(nextCreative([src("order_paid", ["hat"], true)], now, "https://s.com")).toBeNull();
  });
});

import { storeConstraints } from "../live";
describe("store constraint (shared ranking core with Komendly's revenue loop)", () => {
  const now = T0 + 864e5;
  const ev = (type: string, customerRef: string | null, handles = ["hat"], test = false) => ({ id: Math.random().toString(), name: LIVE.SOURCE, createdAt: now - 1000, props: { source: "shopify", type, recordId: Math.random().toString(), occurredAt: now, test, customerRef, handles, komendlyAdId: null, amountMinor: 100, currency: "USD", label: null } });
  it("names checkout completion when many checkouts are abandoned, and steers the next ad to the hesitation", () => {
    const rows = [...Array.from({ length: 120 }, (_, i) => ev("checkout_abandoned", `c${i}`)), ...Array.from({ length: 40 }, (_, i) => ev("order_paid", `b${i}`))];
    const [top] = storeConstraints(rows, now);
    expect(top).toMatchObject({ key: "checkout", confidence: "measured" });
    expect(top!.evidence).toContain("40 of 160 started checkouts were paid (25%");
    expect(nextCreative(rows, now, "https://s.com")?.kind).toBe("checkout_hesitation");
  });
  it("names demand for a small store even with some abandoned checkouts (same rule that puts traffic first for Komendly)", () => {
    const rows = [...Array.from({ length: 12 }, (_, i) => ev("checkout_abandoned", `c${i}`)), ...Array.from({ length: 6 }, (_, i) => ev("order_paid", `b${i}`))];
    expect(storeConstraints(rows, now)[0]?.key).toBe("demand");
    expect(nextCreative(rows, now, "https://s.com")?.kind).toBe("checkout_hesitation");
  });
  it("names demand when there are few orders and nothing else to read, and ignores test orders", () => {
    const [top] = storeConstraints([ev("order_paid", "b1"), ev("order_paid", "b2", ["hat"], true)], now);
    expect(top).toMatchObject({ key: "demand" });
    expect(top!.evidence).toContain("1 paid order in 30 days");
  });
});

import { actionId } from '../live';
import { decideOutcome, tallyOutcomes, type OutcomeProps } from '../outcomes';

it('storefront simulation: two new checkouts reuse one approval; paid replay stops and returns reduce the net', () => {
  const approved = state({shopDomain:'fixture.example'});
  const results: OutcomeProps[] = [];
  const ids = new Set<string>();
  for (const n of [1,2]) {
    const createdAt = T0 + n * 24 * 3600000;
    const abandoned = checkout({id:`checkout-${n}`,customerGid:`buyer-${n}`,createdAt});
    const [plan] = planFromRecords('shop',approved,[abandoned],[],createdAt+60000);
    const {action} = plan;
    const id = actionId(action.key);
    ids.add(id);
    const decide = (paid:boolean) => decideDispatch(action,snapshotFor('shop',action,{
      state:approved, subscription:'active',connected:true,optedOut:false,flagOn:true,
      fresh:{checkoutCompleted:paid,orderedSince:paid,marketing:'SUBSCRIBED',existingEmail:'NOT_SENT',email:`buyer${n}@example.invalid`},
    }),action.dueAt);
    expect(decide(false).status).toBe('send');
    const customerRef = `ref-${n}`;
    const receipt = decideOutcome({id:`order-${n}`,name:`#${n}`,createdAt:action.dueAt+60000,customerRef,financial:'PAID',cancelled:false,test:false,
      komendlyAdId:null,followUpActionId:id,total:{amountMinor:2500,currency:'USD'},refundedMinor:n===2?500:0},
      [{id,at:action.dueAt,customerRef,test:false}],{internal:false});
    expect(receipt?.matched).toBe(true);
    results.push(receipt!,receipt!);
    expect(decide(true)).toMatchObject({status:'stop',reason:'paid'});
  }
  expect(ids.size).toBe(2);
  expect(tallyOutcomes(results)).toMatchObject({linkedOrders:2,linkedNetMinor:4500,refundedMinor:500});
});
