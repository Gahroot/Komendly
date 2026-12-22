import { describe, expect, it, vi } from "vitest";
import { filterSignupRows, parseSignupFilter, type SignupView } from "@/lib/ads/signups";
import { loadSpamUserIds, SPAM_EVENT } from "@/lib/spam-accounts";

const db = (over: Record<string, unknown[]> = {}) => ({
  adsEvent: { findMany: vi.fn(async (q: { where: { name: string } }) => (q.where.name === SPAM_EVENT ? ["bot", "verified", "ran", "paid"].map((userId) => ({ name: SPAM_EVENT, userId })) : over.buys ?? [{ userId: "paid" }])) },
  user: { findMany: vi.fn(async () => over.people ?? [{ id: "verified" }]) },
  adRun: { findMany: vi.fn(async () => over.runs ?? [{ userId: "ran" }]) },
});

describe("spam accounts", () => {
  it("only hides marked accounts that never acted like a person", async () => {
    expect(await loadSpamUserIds(db())).toEqual(["bot"]);
  });
  it("shows everyone when it can't load", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await loadSpamUserIds({ adsEvent: { findMany: async () => { throw new Error("down"); } } })).toEqual([]);
  });
  it("the sign-ups page hides spam and test rows until asked", () => {
    const row = (email: string, isSpam: boolean, isTest = false) => ({ email, isSpam, isTest, isMeta: false, stage: "not_verified", workspaceId: email, signedUpAt: new Date(0) }) as SignupView;
    const rows = [row("real", false), row("bot", true), row("test", false, true)];
    expect(filterSignupRows(rows, parseSignupFilter({})).map((r) => r.email)).toEqual(["real"]);
    expect(filterSignupRows(rows, parseSignupFilter({ test: "1" }))).toHaveLength(3);
  });
});
