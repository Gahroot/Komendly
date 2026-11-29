import { describe, expect, it } from "vitest";
import { partnersDueReminder } from "../partner-admin";

const now = new Date("2026-11-29T12:00:00Z");
const h = (n: number) => new Date(now.getTime() - n * 3_600_000);

describe("partnersDueReminder", () => {
  it("reminds once for applications waiting 48 h or more", () => {
    const pending = [{ id: "a", updatedAt: h(49) }, { id: "b", updatedAt: h(47) }, { id: "c", updatedAt: h(100) }];
    expect(partnersDueReminder(pending, [], now)).toEqual(["a", "c"]);
    expect(partnersDueReminder(pending, [{ partnerId: "c", at: h(50) }], now)).toEqual(["a"]);
  });
  it("a re-submitted application gets a new reminder", () => {
    expect(partnersDueReminder([{ id: "a", updatedAt: h(49) }], [{ partnerId: "a", at: h(200) }], now)).toEqual(["a"]);
  });
});
