import { describe, expect, it } from "vitest";
import { pollPlan } from "../src/imap";

const at = new Date("2026-12-01T00:00:00Z");

describe("pollPlan", () => {
  it("never-polled mailbox starts from now and skips its history", () => {
    expect(pollPlan({ imapLastUid: 0, lastPolledAt: null }, 5)).toEqual({ fetchFrom: null, baseline: 4 });
  });
  it("an empty mailbox that was already polled reads its first message (the Dec 2026 bug)", () => {
    expect(pollPlan({ imapLastUid: 0, lastPolledAt: at }, 2)).toEqual({ fetchFrom: 1, baseline: 0 });
  });
  it("still-empty polled mailbox fetches nothing", () => {
    expect(pollPlan({ imapLastUid: 0, lastPolledAt: at }, 1)).toEqual({ fetchFrom: null, baseline: 0 });
  });
  it("reads only messages after the stored UID", () => {
    expect(pollPlan({ imapLastUid: 7, lastPolledAt: at }, 10)).toEqual({ fetchFrom: 8, baseline: 7 });
    expect(pollPlan({ imapLastUid: 7, lastPolledAt: at }, 8)).toEqual({ fetchFrom: null, baseline: 7 });
  });
  it("unknown uidNext falls back to fetching after the stored UID", () => {
    expect(pollPlan({ imapLastUid: 3, lastPolledAt: at }, null)).toEqual({ fetchFrom: 4, baseline: 3 });
  });
});
