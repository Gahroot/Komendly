// Giveaway logic: entry idempotency, the runner-up $97 window (server-enforced via getLaunchOfferState), draw
// eligibility and a uniform pick with an injected random source, and which emails go to whom.
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ adRun: { findMany: vi.fn() }, adsEvent: { findFirst: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import { getGiveawayOfferUntil, getLaunchOfferState } from "../launch-offer";
import { businessKey, drawPool, isExcludedEmail, parseEntryInput, parseGiveawayCookie, pickWinner, postDrawEmails, recordGiveawayEntry, runnerUpOfferUntil, serializeGiveawayCookie, type DrawCandidate, type EntryRow, type EntryStore } from "../giveaway";
import { DRAW_AT, ENTRY_CLOSES_AT, ENTRY_OPENS_AT, RUNNER_UP_ENDS_AT, REMINDER_AT } from "../giveaway-config";
import { giveawayEmail } from "../giveaway-emails";

const OPEN = new Date("2026-12-22T12:00:00-05:00");
const AFTER_DRAW = new Date("2027-01-03T12:00:00-05:00");

/** In-memory store with a real per-user lock (serialises concurrent calls like the Postgres advisory lock). */
function memoryStore() {
  const rows: Array<EntryRow & { id: string }> = [];
  const locks = new Map<string, Promise<unknown>>();
  const store: EntryStore = {
    async locked(userId, fn) {
      const prev = locks.get(userId) ?? Promise.resolve();
      const run = prev.then(() => fn({
        findEntry: async (u) => rows.find((r) => r.userId === u) ?? null,
        createEntry: async (row) => { await new Promise((r) => setTimeout(r, 5)); const id = `e${rows.length + 1}`; rows.push({ ...row, id }); return { id }; },
      }));
      locks.set(userId, run.catch(() => undefined));
      return run;
    },
  };
  return { rows, store };
}
const entry = { answer: "  our handmade   candles ", storeUrl: "https://www.candleshop.com/collections/all" };

describe("giveaway entry", () => {
  it("records one giveaway_entered per user with {answer, storeUrl, firstTouch}, idempotent under concurrent submits", async () => {
    const { rows, store } = memoryStore();
    const input = { userId: "u1", workspaceId: "w1", entry, firstTouch: { utm_source: "facebook" }, via: "signup" };
    const results = await Promise.all([recordGiveawayEntry(store, input, OPEN), recordGiveawayEntry(store, input, OPEN), recordGiveawayEntry(store, input, OPEN)]);
    expect(rows).toHaveLength(1);
    expect(results.map((r) => r.status).sort()).toEqual(["already", "already", "created"]);
    expect(rows[0]!.props).toMatchObject({ answer: "our handmade candles", storeUrl: entry.storeUrl, storeDomain: "candleshop.com", firstTouch: { utm_source: "facebook" } });
    expect((await recordGiveawayEntry(store, { ...input, entry: { ...entry, answer: "something else" } }, OPEN)).status).toBe("already");
    expect(rows).toHaveLength(1);
  });
  it("refuses entries outside the entry period and bad input", async () => {
    const { rows, store } = memoryStore();
    const input = { userId: "u1", workspaceId: "w1", entry, via: "signup" };
    expect((await recordGiveawayEntry(store, input, new Date(ENTRY_CLOSES_AT.getTime() + 1))).status).toBe("closed");
    expect((await recordGiveawayEntry(store, input, new Date(ENTRY_OPENS_AT.getTime() - 1))).status).toBe("closed");
    expect(await recordGiveawayEntry(store, { ...input, entry: { ...entry, answer: "" } }, OPEN)).toMatchObject({ status: "invalid" });
    expect(await recordGiveawayEntry(store, { ...input, entry: { ...entry, storeUrl: "not a link" } }, OPEN)).toMatchObject({ status: "invalid" });
    expect(rows).toHaveLength(0);
  });
  it("carries the form through sign-up in a cookie (encoded or already decoded)", () => {
    const raw = serializeGiveawayCookie(parseEntryInput(entry) as { answer: string; storeUrl: string });
    expect(parseGiveawayCookie(raw)).toEqual({ answer: "our handmade candles", storeUrl: entry.storeUrl });
    expect(parseGiveawayCookie(decodeURIComponent(raw))).toEqual({ answer: "our handmade candles", storeUrl: entry.storeUrl });
    expect(parseGiveawayCookie("garbage")).toBeNull();
  });
});

describe("runner-up offer window ($97 first month, server-enforced)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.adRun.findMany.mockResolvedValue([]); // never finished a free pack: the normal 72h window is closed
  });
  const events = (o: { entered: boolean; winner?: boolean }) =>
    db.adsEvent.findFirst.mockImplementation(async ({ where }: { where: { name: string } }) =>
      (where.name === "giveaway_entered" && o.entered) || (where.name === "giveaway_winner" && o.winner) ? { id: "x" } : null);

  it("pure rule: entered, not the winner, from the draw until 9 Jan 11:59 pm ET", () => {
    expect(runnerUpOfferUntil({ entered: true, drawnWinner: false }, AFTER_DRAW)).toEqual(RUNNER_UP_ENDS_AT);
    expect(runnerUpOfferUntil({ entered: true, drawnWinner: false }, new Date(DRAW_AT.getTime() - 1))).toBeNull();
    expect(runnerUpOfferUntil({ entered: true, drawnWinner: false }, new Date(RUNNER_UP_ENDS_AT.getTime() + 1))).toBeNull();
    expect(runnerUpOfferUntil({ entered: false, drawnWinner: false }, AFTER_DRAW)).toBeNull();
    expect(runnerUpOfferUntil({ entered: true, drawnWinner: true }, AFTER_DRAW)).toBeNull();
  });
  it("opens the launch offer (the checkout's own check) for an entrant after the draw, until the deadline", async () => {
    events({ entered: true });
    expect(await getLaunchOfferState("w1", AFTER_DRAW)).toEqual({ open: true, expiresAt: RUNNER_UP_ENDS_AT });
    expect(await getGiveawayOfferUntil("w1", AFTER_DRAW)).toEqual(RUNNER_UP_ENDS_AT);
  });
  it("stays closed before the draw, after the deadline, for non-entrants and for the winner", async () => {
    events({ entered: true });
    expect((await getLaunchOfferState("w1", OPEN)).open).toBe(false);
    expect((await getLaunchOfferState("w1", new Date(RUNNER_UP_ENDS_AT.getTime() + 1))).open).toBe(false);
    events({ entered: false });
    expect((await getLaunchOfferState("w1", AFTER_DRAW)).open).toBe(false);
    events({ entered: true, winner: true });
    expect((await getLaunchOfferState("w1", AFTER_DRAW)).open).toBe(false);
  });
});

describe("draw", () => {
  let n = 0;
  const cand = (o: Partial<DrawCandidate>): DrawCandidate => ({ entryId: `e${++n}`, userId: `u${n}`, workspaceId: `w${n}`, email: `owner${n}@shop${n}.com`, storeUrl: `shop${n}.com`, enteredAt: new Date(OPEN.getTime() + n * 1000), fraud: false, previousWinner: false, ...o });

  it("excludes internal/test emails, fraud, duplicate people and duplicate businesses (by store domain), and late entries", () => {
    const keep = cand({});
    const pool = [
      keep,
      cand({ email: "hello+giveaway-qa@getkomendly.com" }),
      cand({ email: "a@komendly.com" }), cand({ email: "x@prestyj.com" }), cand({ email: "n@nolangrout.com" }), cand({ email: "s@mail.shopify.com" }),
      cand({ fraud: true }),
      cand({ userId: keep.userId, workspaceId: "other" }),
      cand({ storeUrl: `https://www.${keep.storeUrl}/products/x` }),
      cand({ enteredAt: new Date(ENTRY_CLOSES_AT.getTime() + 1) }),
      cand({ previousWinner: true }),
    ];
    const { eligible, excluded } = drawPool(pool);
    expect(eligible.map((c) => c.entryId)).toEqual([keep.entryId]);
    expect(excluded.map((e) => e.reason)).toEqual(["internal_account", "internal_account", "internal_account", "internal_account", "internal_account", "fraud", "duplicate_person", "duplicate_business", "previous_winner", "outside_entry_period"]);
  });
  it("dedupes marketplace shops by path, not by the shared host", () => {
    expect(businessKey("https://www.etsy.com/shop/CandleCo?ref=x")).toBe("etsy.com/shop/candleco");
    expect(businessKey("etsy.com/shop/OtherShop")).toBe("etsy.com/shop/othershop");
    expect(businessKey("https://Shop.Example.com/")).toBe("shop.example.com");
    expect(isExcludedEmail("Owner@GetKomendly.com")).toBe(true);
    expect(isExcludedEmail("owner@notkomendly.com")).toBe(false);
  });
  it("picks with the injected random source: index = randomInt(pool size)", () => {
    const pool = ["a", "b", "c", "d"];
    const seen: number[] = [];
    expect(pickWinner(pool, (max) => { seen.push(max); return 2; })).toEqual({ winner: "c", index: 2 });
    expect(seen).toEqual([4]);
    expect(pickWinner([], () => 0)).toBeNull();
    expect(() => pickWinner(pool, () => 4)).toThrow();
    expect(() => pickWinner(pool, () => 1.5)).toThrow();
  });
  it("is uniform with node:crypto randomInt (chi-square over 40,000 draws)", async () => {
    const { randomInt } = await import("node:crypto");
    const k = 8, draws = 40_000;
    const counts = new Array<number>(k).fill(0);
    for (let i = 0; i < draws; i++) counts[pickWinner(Array.from({ length: k }, (_, j) => j), (m) => randomInt(m))!.index]!++;
    const exp = draws / k;
    const chi = counts.reduce((s, c) => s + (c - exp) ** 2 / exp, 0);
    expect(chi).toBeLessThan(24.3); // df=7, p=0.001
  });
});

describe("giveaway emails", () => {
  const r = (userId: string, o: Partial<{ paid: boolean; unsubscribed: boolean; suspended: boolean; sent: string[] }> = {}) => ({ userId, email: `${userId}@x.com`, paid: false, unsubscribed: false, suspended: false, ...o, sent: new Set(o.sent ?? []) as never });

  it("after the draw: winner email to the winner, result email to everyone else; nothing before a winner exists", () => {
    const recipients = [r("win"), r("a"), r("b", { unsubscribed: true }), r("c", { suspended: true })];
    expect(postDrawEmails({ now: AFTER_DRAW, winnerUserIds: new Set(), recipients })).toEqual([]);
    expect(postDrawEmails({ now: OPEN, winnerUserIds: new Set(["win"]), recipients })).toEqual([]);
    expect(postDrawEmails({ now: AFTER_DRAW, winnerUserIds: new Set(["win"]), recipients }).map((d) => `${d.userId}:${d.kind}`)).toEqual(["win:winner", "a:result"]);
  });
  it("one reminder in the last 24 hours, only to entrants who got the result email and didn't buy", () => {
    const recipients = [r("a", { sent: ["result"] }), r("b", { sent: ["result"], paid: true }), r("c", { sent: ["result", "reminder"] })];
    expect(postDrawEmails({ now: new Date(REMINDER_AT.getTime() - 1), winnerUserIds: new Set(["w"]), recipients })).toEqual([]);
    expect(postDrawEmails({ now: REMINDER_AT, winnerUserIds: new Set(["w"]), recipients }).map((d) => `${d.userId}:${d.kind}`)).toEqual(["a:reminder"]);
  });
  it("copy is honest: nobody is 'selected', no exclusivity, scarcity, results or banned words", () => {
    const ctx = { appUrl: "https://www.komendly.com", unsubscribeUrl: "https://u", postalAddress: "2211 Cole St, Birmingham, MI 48009" };
    for (const kind of ["entry", "winner", "result", "reminder"] as const) {
      const e = giveawayEmail(kind, ctx);
      const text = [e.subject, e.preheader, ...e.paragraphs, e.cta?.label].join(" ");
      expect(text).not.toMatch(/selected|exclusive|rare|only a few|hurry|unlimited|one[- ]click|guarantee|leads|sales|ROI|results|captain/i);
      expect(text).toContain("2211 Cole St");
    }
    expect(giveawayEmail("result", ctx).paragraphs.join(" ")).toMatch(/every entrant who didn't win can get \$97 for the first month/);
    expect(giveawayEmail("winner", ctx).paragraphs.join(" ")).toMatch(/Ad spend is not included/);
  });
});
