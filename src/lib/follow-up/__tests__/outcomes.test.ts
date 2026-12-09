import { describe, expect, it } from "vitest";
import { reportOrder, type OrderEvidence, type OrderMatch } from "../outcomes";

const order = { workspaceId: "workspace-1", source: "shopify:test-shop", orderId: "order-10" };
const paid: OrderEvidence = { ...order, kind: "paid", sourceEventId: "evt-paid", test: false, currency: "USD", amountMinor: 5000 };
const refund: OrderEvidence = { ...order, kind: "processed_refund", refundId: "refund-1", sourceEventId: "evt-refund", test: false, currency: "USD", amountMinor: 750 };
const match: OrderMatch = { order, actionKey: "action-1", sourceRecordId: "checkout-3", matchEvidenceId: "provider-link" };

describe("follow-up outcome reporting", () => {
  it("does not turn test payments, refunds without payment, or another workspace's orders into verified sales", () => {
    expect(reportOrder(order, [{ ...paid, test: true }, refund, { ...paid, workspaceId: "workspace-2" }], match)).toEqual({ status: "unknown", reason: "no_paid_evidence" });
  });

  it("separates provider verification from explicit workflow matching", () => {
    expect(reportOrder(order, [paid])).toMatchObject({ status: "verified_paid", matchedActionKey: null, matchEvidenceId: null });
    expect(reportOrder(order, [paid], match)).toMatchObject({ status: "verified_paid", matchedActionKey: "action-1", matchEvidenceId: "provider-link" });
    expect(reportOrder(order, [paid], { ...match, order: { ...order, workspaceId: "workspace-2" } })).toMatchObject({ matchedActionKey: null });
  });

  it("accounts for distinct refunds without double-counting replays", () => {
    expect(reportOrder(order, [paid, refund, { ...refund, sourceEventId: "evt-refund-replay" }, { ...refund, refundId: "refund-2", sourceEventId: "evt-refund-2", amountMinor: 250 }])).toMatchObject({
      status: "verified_paid", currency: "USD", paidMinor: 5000, recordedRefundMinor: 1000, netOfRecordedRefundsMinor: 4000,
      evidenceIds: ["evt-paid", "evt-refund", "evt-refund-2", "evt-refund-replay"],
    });
  });

  it("keeps conflicting financial evidence unknown rather than guessing", () => {
    for (const rows of [[paid, { ...paid, amountMinor: 8000 }], [paid, { ...refund, currency: "EUR" }], [paid, refund, { ...refund, amountMinor: 1 }], [paid, { ...refund, amountMinor: 5001 }]]) {
      expect(reportOrder(order, rows)).toEqual({ status: "unknown", reason: "conflicting_evidence" });
    }
  });
});

import { claimsOf, decideOutcome, outcomeProps, tallyOutcomes, type OutcomeOrder, type SentFollowUp } from "../outcomes";
import { followUpActionFrom, komendlyAdFrom, withFollowUpTag } from "../../ads/attribution";
import { LIVE, sourceEvents, summarize } from "../live";

describe("one evidence definition for order outcomes", () => {
  const HOUR = 3_600_000, T = Date.UTC(2026, 11, 1);
  const act = `fu-act:${"a".repeat(32)}`;
  const sent: SentFollowUp[] = [{ id: act, at: T, customerRef: "c_1", test: false }];
  const order = (o: Partial<OutcomeOrder> = {}): OutcomeOrder => ({ id: "gid://shopify/Order/1", name: "#1001", createdAt: T + 30 * HOUR, test: false, financial: "PAID", cancelled: false,
    customerRef: "c_1", komendlyAdId: null, followUpActionId: null, total: { amountMinor: 5000, currency: "USD" }, refundedMinor: 0, ...o });

  it("matches a follow-up only with source evidence: Ozzy's tagged email link on the Shopify order", () => {
    const link = withFollowUpTag("https://shop.example/products/hat", act);
    const utm = Object.fromEntries(new URL(link).searchParams);
    expect(utm).toMatchObject({ utm_source: "komendly", utm_medium: "email", utm_campaign: "ozzy_follow_up" });
    expect(komendlyAdFrom({ source: utm.utm_source, content: utm.utm_content })).toBeNull(); // an email link is never an ad
    const tagged = followUpActionFrom({ source: utm.utm_source, content: utm.utm_content });
    expect(tagged).toBe(act);
    const p = decideOutcome(order({ followUpActionId: tagged }), sent, { internal: false })!;
    expect(p).toMatchObject({ matched: true, via: "ozzy_follow_up", actionId: act, test: false, association: null });
    expect(claimsOf(p)).toMatchObject({ linked: true, assist: true, acquisition: false, association: false });
    // A tag that doesn't resolve to a send by this workspace before the order proves nothing.
    expect(decideOutcome(order({ followUpActionId: `fu-act:${"b".repeat(32)}`, customerRef: null }), sent, { internal: false })).toBeNull();
  });

  it("records a same-customer purchase within 14 days without source evidence as an association, never a result", () => {
    const p = decideOutcome(order(), sent, { internal: false })!;
    expect(p).toMatchObject({ matched: false, assist: null, association: { actionId: act, hoursAfter: 30 } });
    expect(p.matchEvidence).toContain("Timing only");
    expect(claimsOf(p)).toMatchObject({ linked: false, association: true });
    expect(tallyOutcomes([p])).toMatchObject({ linkedOrders: 0, assistOrders: 0, associatedOrders: 1, associatedNetMinor: 5000 });
    expect(decideOutcome(order({ createdAt: T + 15 * 24 * HOUR }), sent, { internal: false })).toBeNull();
    // Legacy rows written by the old timing rule read as associations too.
    const legacy = outcomeProps.parse({ orderId: "o", orderName: "#1", status: "verified_paid", matched: true, actionId: act, matchEvidence: "x", amountMinor: 1, refundedMinor: 0, currency: "USD", at: T, test: false });
    expect(claimsOf(legacy)).toMatchObject({ linked: false, association: true });
  });

  it("stores an ad acquisition and a later follow-up assist on one order and counts the order once", () => {
    const p = decideOutcome(order({ komendlyAdId: "ad_7", followUpActionId: act, refundedMinor: 1000 }), sent, { internal: false })!;
    expect(p).toMatchObject({ via: "komendly_ad", adId: "ad_7", matched: true, status: "refunded", acquisition: { adId: "ad_7" }, assist: { actionId: act } });
    const t = tallyOutcomes([p, { ...p }]); // a re-sync replay of the same order
    expect(t).toMatchObject({ orders: 1, linkedOrders: 1, linkedNetMinor: 4000, acquisitionOrders: 1, acquisitionNetMinor: 4000, assistOrders: 1, assistNetMinor: 4000, refundedMinor: 1000 });
    const now = T + 31 * HOUR;
    const s = summarize([{ id: "x", name: LIVE.OUTCOME, createdAt: now - 1, props: p }], now);
    expect(s).toMatchObject({ verifiedOrders: 1, adOrders: 1, assistOrders: 1, linkedRevenueMinor: 4000 });
  });

  it("keeps test orders, test-mode sends and the internal pilot store out of every count", () => {
    const testOrder = decideOutcome(order({ komendlyAdId: "ad_7", test: true }), sent, { internal: false })!;
    const pilot = decideOutcome(order({ komendlyAdId: "ad_7", id: "o2" }), sent, { internal: true })!;
    const testSend = decideOutcome(order({ id: "o3", followUpActionId: act }), [{ ...sent[0]!, test: true }], { internal: false })!;
    const testAssoc = decideOutcome(order({ id: "o4" }), [{ ...sent[0]!, test: true }], { internal: false })!;
    for (const p of [testOrder, pilot, testSend, testAssoc]) {
      expect(p.test).toBe(true);
      expect(claimsOf(p)).toMatchObject({ linked: false, association: false });
    }
    expect(tallyOutcomes([testOrder, pilot, testSend, testAssoc])).toMatchObject({ orders: 0, linkedOrders: 0, associatedOrders: 0, refundedMinor: 0, currency: null });
    const src = sourceEvents("ws", [], [{ id: "o", name: "#1", createdAt: T, test: false, financial: "PAID", cancelled: false, customerGid: null, handles: [], total: { amountMinor: 1, currency: "USD" }, refundedMinor: 0, komendlyAdId: null }], true);
    expect(src.every((r) => r.props.test)).toBe(true);
  });
});
