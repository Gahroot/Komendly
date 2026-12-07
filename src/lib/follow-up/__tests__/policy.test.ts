import { describe, expect, it } from "vitest";
import { decideDispatch, planAction, reconcileDelivery, type ApprovedRule, type DispatchSnapshot, type Opportunity } from "../policy";

const rule: ApprovedRule = { workspaceId: "w1", offerId: "product-1", kind: "conversion", version: "a", approvedAt: 100, delayMs: 25 };
const opportunity: Opportunity = { workspaceId: "w1", offerId: "product-1", kind: "conversion", source: "shop-a", sourceRecordId: "checkout-1", occurredAt: 85 };
const action = planAction(rule, opportunity, 100)!;
const eligible: DispatchSnapshot = { workspaceId: "w1", actionKey: action.key, ruleVersion: "a", workflow: "active", connection: "connected", subscription: "active", consent: "permitted", record: "eligible", existingFlow: "not_sent" };

describe("follow-up policy", () => {
  it("schedules an existing opportunity but never before approval or the delay", () => {
    expect(action.dueAt).toBe(110);
    expect(planAction(rule, { ...opportunity, occurredAt: 50 }, 100)?.dueAt).toBe(100);
    expect(planAction(rule, opportunity, 99)).toBeNull();
    expect(planAction(rule, { ...opportunity, occurredAt: 101 }, 100)).toBeNull();
  });

  it("schedules fresh repeat-sale work using the approved delay", () => {
    const repeat = planAction({ ...rule, kind: "repeat_sale" }, { ...opportunity, kind: "repeat_sale", occurredAt: 130 }, 131);
    expect(repeat?.dueAt).toBe(155);
    expect(repeat?.key).not.toBe(action.key);
  });

  it("rejects an out-of-scope or malformed event", () => {
    expect(planAction(rule, { ...opportunity, workspaceId: "w2" }, 100)).toBeNull();
    expect(planAction(rule, { ...opportunity, offerId: "product-2" }, 100)).toBeNull();
    expect(planAction(rule, { ...opportunity, sourceRecordId: " " }, 100)).toBeNull();
    expect(planAction({ ...rule, delayMs: -1 }, opportunity, 100)).toBeNull();
  });

  it("uses a stable action key across replay and policy edits and namespaces it to the source and workspace", () => {
    expect(planAction({ ...rule, version: "b" }, { ...opportunity, occurredAt: 90 }, 100)?.key).toBe(action.key);
    expect(planAction(rule, { ...opportunity, source: "shop-b" }, 100)?.key).not.toBe(action.key);
    expect(planAction({ ...rule, workspaceId: "w2" }, { ...opportunity, workspaceId: "w2" }, 100)?.key).not.toBe(action.key);
  });

  it("only allows dispatch once due with a matching, eligible snapshot", () => {
    expect(decideDispatch(action, eligible, 109)).toEqual({ status: "wait", dueAt: 110 });
    expect(decideDispatch(action, eligible, 110)).toEqual({ status: "send", idempotencyKey: action.key });
    expect(decideDispatch(action, { ...eligible, actionKey: "different" }, 110)).toEqual({ status: "review", reason: "snapshot_mismatch" });
    expect(decideDispatch(action, { ...eligible, workspaceId: "w2" }, 110)).toEqual({ status: "review", reason: "snapshot_mismatch" });
  });

  it.each([
    [{ workflow: "paused" }, "paused"],
    [{ ruleVersion: "new" }, "rule_changed"],
    [{ connection: "disconnected" }, "disconnected"],
    [{ subscription: "ended" }, "subscription_ended"],
    [{ consent: "opted_out" }, "opted_out"],
    [{ record: "paid" }, "paid"],
    [{ record: "refunded" }, "refunded"],
    [{ record: "replied" }, "replied"],
    [{ record: "ineligible" }, "ineligible"],
    [{ existingFlow: "sent" }, "existing_flow_acted"],
  ] as const)("stops when fresh state is %j", (patch, reason) => {
    expect(decideDispatch(action, { ...eligible, ...patch }, 110)).toEqual({ status: "stop", reason });
  });

  it.each(["consent", "connection", "subscription", "record", "existingFlow"] as const)("requires evidence for %s", (field) => {
    expect(decideDispatch(action, { ...eligible, [field]: "unknown" }, 110)).toEqual({ status: "review", reason: "state_unknown" });
  });

  it("keeps provider acceptance distinct from delivery and never retries an ambiguous send", () => {
    expect(reconcileDelivery({ status: "accepted", providerReceiptId: "receipt-1" }, 110)).toEqual({ status: "accepted", providerReceiptId: "receipt-1" });
    expect(reconcileDelivery({ status: "delivered", providerReceiptId: "receipt-1" }, 110)).toEqual({ status: "delivered", providerReceiptId: "receipt-1" });
    expect(reconcileDelivery({ status: "definitely_not_sent", retryAt: 125 }, 110)).toEqual({ status: "retry", dueAt: 125 });
    expect(reconcileDelivery({ status: "uncertain" }, 110)).toEqual({ status: "review", reason: "delivery_uncertain" });
    expect(reconcileDelivery({ status: "accepted", providerReceiptId: " " }, 110)).toEqual({ status: "review", reason: "delivery_uncertain" });
  });
});
