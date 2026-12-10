// Shopify follow-up: quiet hours (store timezone) + per-contact frequency cap. Reuses enforce.ts inQuietHours.
import { describe, expect, it } from "vitest";
import { contactCapped, FU_CONTACT_COOLDOWN_MS, quietUntil } from "../live";
import { decideDispatch, planAction, type DispatchSnapshot } from "../policy";

const action = planAction({ workspaceId: "w1", offerId: "p", kind: "conversion", version: "a", approvedAt: 100, delayMs: 25 }, { workspaceId: "w1", offerId: "p", kind: "conversion", source: "s", sourceRecordId: "c1", occurredAt: 85 }, 100)!;
const eligible: DispatchSnapshot = { workspaceId: "w1", actionKey: action.key, ruleVersion: "a", workflow: "active", connection: "connected", subscription: "active", consent: "permitted", record: "eligible", existingFlow: "not_sent" };
const at = (iso: string) => Date.parse(iso);

describe("quiet hours", () => {
  it("is quiet 21:00-08:00 in the store's timezone and resumes at the first quarter-hour after", () => {
    // 2026-12-10 03:00 UTC = 22:00 New York (EST): quiet, resumes 08:00 NY = 13:00 UTC.
    expect(quietUntil(at("2026-12-10T03:00:00Z"), "America/New_York")).toBe(at("2026-12-10T13:00:00Z"));
    // 15:00 UTC = 10:00 NY: fine. 15:00 UTC = 07:00 Los Angeles: quiet until 16:00 UTC.
    expect(quietUntil(at("2026-12-10T15:00:00Z"), "America/New_York")).toBeNull();
    expect(quietUntil(at("2026-12-10T15:00:00Z"), "America/Los_Angeles")).toBe(at("2026-12-10T16:00:00Z"));
  });
  it("falls back to the default timezone when Shopify gave none, and treats an unreadable one as quiet (fail closed)", () => {
    expect(quietUntil(at("2026-12-10T03:00:00Z"), null)).toBe(at("2026-12-10T13:00:00Z"));
    expect(quietUntil(at("2026-12-10T15:00:00Z"), "Not/AZone")).not.toBeNull();
  });
  it("a due, otherwise-sendable action waits for the quiet window to end instead of sending or being dropped", () => {
    const now = at("2026-12-10T03:00:00Z");
    expect(decideDispatch(action, { ...eligible, quietUntil: now + 600_000 }, now + 1)).toEqual({ status: "wait", dueAt: now + 600_000 });
    expect(decideDispatch(action, { ...eligible, quietUntil: now - 1 }, now + 1)).toMatchObject({ status: "send" });
    expect(decideDispatch(action, { ...eligible, quietUntil: null }, now)).toMatchObject({ status: "send" });
  });
  it("a stop reason still wins over waiting (paid buyers are never nudged tomorrow)", () => {
    expect(decideDispatch(action, { ...eligible, record: "paid", quietUntil: 999_999_999_999_999 }, 200)).toEqual({ status: "stop", reason: "paid" });
  });
});

describe("per-contact cap", () => {
  const now = at("2026-12-10T12:00:00Z");
  it("blocks a second follow-up inside the cooldown and allows it after", () => {
    expect(contactCapped([now - 86_400_000], now)).toBe(true);
    expect(contactCapped([now - FU_CONTACT_COOLDOWN_MS - 1], now)).toBe(false);
    expect(contactCapped([], now)).toBe(false);
  });
  it("stops (not waits) when capped", () => {
    expect(decideDispatch(action, { ...eligible, contactCapped: true }, 200)).toEqual({ status: "stop", reason: "contact_cap" });
  });
});
