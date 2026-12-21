// Giveaway dates, windows and numbers: all from src/lib/ads/giveaway-config.ts.
import { describe, expect, it } from "vitest";
import { AD_DEPARTMENT_PRICE_CENTS, LAUNCH_QUARTER } from "../billing-config";
import {
  DRAW_AT, ENTRY_CLOSES_AT, ENTRY_CONSENT, ENTRY_OPENS_AT, FORM_1099_THRESHOLD_CENTS, giveawayPhase, isEntryOpen, isReminderDue, isRunnerUpWindow, MAX_TOTAL_PRIZE_CENTS, PRIZE_ARV_CENTS, PRIZE_COUNT, PRIZE_MONTHS,
  REMINDER_AT, RUNNER_UP_ENDS_AT, RUNNER_UP_FIRST_MONTH_CENTS, RUNNER_UP_OFFER, RUNNER_UP_THEN_CENTS, shortDay, usd, whenWords, winnerReplyBy,
} from "../giveaway-config";

const at = (iso: string) => new Date(iso);
const ms = (d: Date, delta: number) => new Date(d.getTime() + delta);

describe("giveaway dates (America/New_York)", () => {
  it("closes Thu 31 Dec 2026 11:59 pm, draws Sat 2 Jan 2027 noon, offer until Sat 9 Jan 2027 11:59 pm", () => {
    expect(whenWords(ENTRY_CLOSES_AT)).toBe("Thursday, December 31, 2026 at 11:59 pm ET");
    expect(whenWords(DRAW_AT)).toBe("Saturday, January 2, 2027 at 12:00 pm ET");
    expect(whenWords(RUNNER_UP_ENDS_AT)).toBe("Saturday, January 9, 2027 at 11:59 pm ET");
    expect(ENTRY_CLOSES_AT.toISOString()).toBe("2027-01-01T04:59:59.999Z");
    expect(DRAW_AT.toISOString()).toBe("2027-01-02T17:00:00.000Z");
    expect(RUNNER_UP_ENDS_AT.toISOString()).toBe("2027-01-10T04:59:59.999Z");
    expect(shortDay(DRAW_AT)).toBe("Jan 2");
    expect(ENTRY_OPENS_AT.getTime()).toBeLessThanOrEqual(at("2026-12-21T12:00:00-05:00").getTime());
  });
  it("sends the one reminder 24 hours before the offer ends", () => {
    expect(RUNNER_UP_ENDS_AT.getTime() - REMINDER_AT.getTime()).toBe(24 * 3_600_000);
    expect(whenWords(REMINDER_AT)).toBe("Friday, January 8, 2027 at 11:59 pm ET");
    expect(isReminderDue(ms(REMINDER_AT, -1))).toBe(false);
    expect(isReminderDue(REMINDER_AT)).toBe(true);
    expect(isReminderDue(ms(RUNNER_UP_ENDS_AT, 1))).toBe(false);
  });
  it("gives the winner 5 days to reply", () => {
    expect(winnerReplyBy(DRAW_AT).getTime() - DRAW_AT.getTime()).toBe(5 * 86_400_000);
  });
});

describe("giveaway windows", () => {
  it("is open from launch through the last millisecond of 31 Dec ET", () => {
    expect(giveawayPhase(ms(ENTRY_OPENS_AT, -1))).toBe("before");
    expect(giveawayPhase(ENTRY_OPENS_AT)).toBe("open");
    expect(isEntryOpen(at("2026-12-31T23:59:00-05:00"))).toBe(true);
    expect(isEntryOpen(ENTRY_CLOSES_AT)).toBe(true);
    expect(isEntryOpen(ms(ENTRY_CLOSES_AT, 1))).toBe(false);
    expect(giveawayPhase(at("2027-01-01T00:00:00-05:00"))).toBe("closed");
  });
  it("is closed between the close and the draw, then runs the runner-up window until 9 Jan 11:59 pm ET", () => {
    expect(giveawayPhase(ms(DRAW_AT, -1))).toBe("closed");
    expect(isRunnerUpWindow(ms(DRAW_AT, -1))).toBe(false);
    expect(giveawayPhase(DRAW_AT)).toBe("drawn");
    expect(isRunnerUpWindow(at("2027-01-09T23:59:00-05:00"))).toBe(true);
    expect(isRunnerUpWindow(ms(RUNNER_UP_ENDS_AT, 1))).toBe(false);
    expect(giveawayPhase(at("2027-01-10T00:00:00-05:00"))).toBe("over");
  });
});

describe("giveaway values", () => {
  it("one prize: 12 months of Ozzy Ad Department, ARV 12 x the plan price = $2,364, under the $5,000 FL/NY bond line", () => {
    expect(PRIZE_COUNT).toBe(1);
    expect(PRIZE_MONTHS).toBe(12);
    expect(PRIZE_ARV_CENTS).toBe(12 * AD_DEPARTMENT_PRICE_CENTS);
    expect(usd(PRIZE_ARV_CENTS)).toBe("$2,364");
    expect(PRIZE_ARV_CENTS * PRIZE_COUNT).toBeLessThan(MAX_TOTAL_PRIZE_CENTS);
    expect(PRIZE_ARV_CENTS).toBeGreaterThanOrEqual(FORM_1099_THRESHOLD_CENTS);
  });
  it("runner-up offer is the existing $97 first month (LAUNCH_QUARTER), then $197", () => {
    expect(RUNNER_UP_OFFER).toBe(LAUNCH_QUARTER);
    expect(usd(RUNNER_UP_FIRST_MONTH_CENTS)).toBe("$97");
    expect(usd(RUNNER_UP_THEN_CENTS)).toBe("$197");
  });
  it("has the approved consent line", () => {
    expect(ENTRY_CONSENT).toBe("By entering you agree to the Official Rules and to emails about this giveaway and Komendly. Unsubscribe any time.");
  });
});
