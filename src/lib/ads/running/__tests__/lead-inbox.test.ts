import { describe, expect, it } from "vitest";
import { LEADS_EMPTY, isLeadStatus, latestStatuses, mailHref, newCount, parseAnswers, smsHref, telHref } from "../lead-inbox";
import { ALERT_REASONS, ALERTS_SENDING, alertExample, parseAlertsPref } from "../alerts";
import { STORE_NOT_CONNECTED, asOfLabel, isSalesRange, salesTiles } from "../sales";

describe("lead inbox", () => {
  it("makes call and text links from a messy phone number", () => {
    expect(telHref("(555) 123-4567")).toBe("tel:5551234567");
    expect(telHref("+1 555 123 4567")).toBe("tel:+15551234567");
    expect(smsHref("+1 555 123 4567")).toBe("sms:+15551234567");
    expect(telHref("12")).toBeNull();
    expect(telHref(null)).toBeNull();
    expect(telHref("tel:555<script>")).toBeNull(); // junk is stripped, and 3 digits is too short to dial
    expect(telHref("tel:555-123-4567<b>")).toBe("tel:5551234567");
    expect(telHref("javascript:alert(1)")).toBeNull();
  });
  it("only mails a real address", () => {
    expect(mailHref("a@b.co")).toBe("mailto:a@b.co");
    expect(mailHref("nope")).toBeNull();
  });
  it("newest status wins and no row means new", () => {
    const m = latestStatuses([
      { createdAt: "2026-12-10T10:05:00Z", props: { leadId: "L1", status: "booked" } },
      { createdAt: "2026-12-10T10:00:00Z", props: { leadId: "L1", status: "called" } },
      { createdAt: "2026-12-10T10:00:00Z", props: { leadId: "L2", status: "bogus" } },
    ]);
    expect(m.get("L1")).toBe("booked");
    expect(m.has("L2")).toBe(false);
    expect(newCount([{ status: "new" }, { status: "called" }, { status: "new" }])).toBe(2);
    expect(isLeadStatus("called")).toBe(true);
    expect(isLeadStatus("won")).toBe(false);
  });
  it("keeps only usable answers", () => {
    expect(parseAnswers([{ label: "Service", text: " Roof repair " }, { label: "x", text: "" }, 5, null])).toEqual([{ label: "Service", text: "Roof repair" }]);
    expect(parseAnswers("nope")).toEqual([]);
  });
  it("the empty state promises nothing", () => {
    expect(LEADS_EMPTY).toMatch(/contact form/);
    expect(LEADS_EMPTY).toMatch(/Sales/);
  });
});

describe("alerts", () => {
  it("only knows email or off", () => {
    expect(parseAlertsPref({ mode: "email" })).toBe("email");
    expect(parseAlertsPref({ mode: "sms" })).toBeNull();
  });
  it("sending is off until Nolan says go", () => {
    expect(ALERTS_SENDING).toBe(false);
  });
  it("only promises emails that exist today: no marketing, no weekly report", () => {
    expect(ALERT_REASONS).toEqual(["Ozzy needs your OK on something", "Your ads stopped at your monthly limit", "Facebook needs to be reconnected"]);
  });
  it("shows a real waiting ask when there is one, otherwise a labelled example", () => {
    expect(alertExample(null).real).toBe(false);
    const real = alertExample({ headline: "Winter set", spentMinor: 3100, currency: "USD", resultKind: "leads", windowDays: 7 });
    expect(real.real).toBe(true);
    expect(real.line).toBe("Ozzy wants to pause “Winter set”: $31 spent in 7 days, no leads.");
  });
});

describe("sales", () => {
  it("always four tiles in the same order", () => {
    const t = salesTiles({ spentMinor: 12_000, visits: 1234, orders: 3, salesMinor: 21_000 }, "USD");
    expect(t.map((x) => x.label)).toEqual(["Ad spend", "Visits from ads", "Orders from ads", "Sales from ads"]);
    expect(t.map((x) => x.value)).toEqual(["$120", "1,234", "3", "$210"]);
    expect(t.some((x) => x.hint)).toBe(false);
  });
  it("a zero is labelled, not left looking like a result", () => {
    const t = salesTiles({ spentMinor: 5000, visits: 40, orders: 0, salesMinor: 0 }, "USD");
    expect(t[2]).toMatchObject({ label: "Orders from ads", value: "0", hint: "None counted yet" });
    expect(salesTiles({ spentMinor: 0, visits: 0, orders: 0, salesMinor: 0 }, "USD").some((x) => x.hint)).toBe(false);
    expect(salesTiles({ spentMinor: 100, visits: 1, orders: 1, salesMinor: 50 }, "USD")[2]!.label).toBe("Order from ads");
  });
  it("as-of time and ranges", () => {
    expect(asOfLabel("2026-12-10T15:42:00Z", "UTC")).toBe("as of 3:42 PM");
    expect(isSalesRange("7d")).toBe(true);
    expect(isSalesRange("year")).toBe(false);
  });
  it("says Not connected, plainly", () => {
    expect(STORE_NOT_CONNECTED.badge).toBe("Not connected");
  });
});
