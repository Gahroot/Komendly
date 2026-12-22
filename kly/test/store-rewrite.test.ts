import { describe, expect, it } from "vitest";
import { governorTick } from "../src/governor";
import { acceptRewrite, REWRITE_MARK, rewriteStoreCopy } from "../src/store-rewrite";
import { fakeDb, scriptedProvider } from "./fakes";

const SIGN = "— Nolan, founder, Komendly";
const good = (key: string, line: string) => ({ key, template: `${line}\n\nOpen this and Ozzy writes three Facebook ads for {business} from your site, free:\n\n{link}\n\nNo card. Reply "no" and I'll stop.\n\n${SIGN}`, rationale: "r" });
const now = new Date("2026-12-23T15:00:00Z");

describe("acceptRewrite keeps only honest, valid store copy", () => {
  it("accepts clean variants and prefixes their keys", () => {
    const out = acceptRewrite([good("Ask Owner", "Who writes the ads for {business}?"), good("site", "Your site already says what you sell.")], new Set(), "1223");
    expect(out.map((o) => o.key)).toEqual(["r1223-ask-owner", "r1223-site"]);
    expect(out[0]?.content).toMatchObject({ audience: "online", timing: "any" });
  });
  it("rejects copy that says the ads already exist, has no {link}, is unsigned, or repeats a key", () => {
    const bad = [
      { ...good("a", "I made three ads for {business}."), key: "made" },
      { key: "nolink", template: `Do you run ads for {business}?\n\n${SIGN}` },
      { key: "unsigned", template: "Do you run ads for {business}? {link}" },
      good("dup", "Who writes the ads for {business}?"),
    ];
    expect(acceptRewrite(bad, new Set(["body:r1223-dup"]), "1223")).toEqual([]);
  });
});

describe("rewriteStoreCopy", () => {
  const liveArms = [
    { id: "S1", dimension: "body", key: "d17-a", status: "active", content: { audience: "online", template: "x" }, sends: 700, clicks: 9, replies: 0, positiveReplies: 0, signups: 1, paid: 0 },
    { id: "A1", dimension: "body", key: "partner-x", status: "active", content: { audience: "agency", template: "x" }, sends: 900, clicks: 20, replies: 3, positiveReplies: 1, signups: 0, paid: 0 },
  ];
  const db = (recent: unknown = null) =>
    fakeDb({
      klyDecision: { findFirst: () => recent },
      klyArm: { findMany: (a) => ((a as { select?: unknown }).select ? [] : liveArms) },
      outboundSend: { findMany: () => [] },
    });
  it("writes the new store bodies, retires only the live store bodies and logs the rewrite", async () => {
    const f = db();
    const ai = scriptedProvider([{ variants: [good("one", "Who writes the ads for {business}?"), good("two", "How often do new ads go up for {business}?"), { key: "bad", template: "I made you ads {link}", rationale: "r" }] }]);
    const r = await rewriteStoreCopy(f.db, ai, now, "2000 emails, no positive reply");
    expect(r).toMatch(/Sending continues/);
    const created = f.of("klyArm", "create") as Array<{ data: { key: string; origin: string; content: { audience: string } } }>;
    expect(created.map((c) => c.data.key)).toEqual(["r1223-one", "r1223-two"]);
    expect(created.every((c) => c.data.origin === "ai" && c.data.content.audience === "online")).toBe(true);
    const retired = f.of("klyArm", "updateMany") as Array<{ where: { id: { in: string[] } }; data: { status: string } }>;
    expect(retired[0]?.where.id.in).toEqual(["S1"]); // the agency arm is not touched
    expect(retired[0]?.data.status).toBe("retired");
    const logged = f.of("klyDecision", "create") as Array<{ data: { kind: string; data: { mark: string } } }>;
    expect(logged.some((d) => d.data.kind === "arm_new" && d.data.data.mark === REWRITE_MARK)).toBe(true);
  });
  it("changes nothing when fewer than 2 variants pass, when the AI is off, or when it already rewrote in the last 12 hours", async () => {
    const f = db();
    expect(await rewriteStoreCopy(f.db, scriptedProvider([{ variants: [good("one", "Who writes the ads for {business}?")] }]), now, "x")).toBeNull();
    expect(f.of("klyArm", "create")).toEqual([]);
    expect(f.of("klyArm", "updateMany")).toEqual([]);
    expect(await rewriteStoreCopy(db().db, null, now, "x")).toBeNull();
    expect(await rewriteStoreCopy(db({ id: "D1" }).db, scriptedProvider([]), now, "x")).toBeNull();
  });
  it("retires an older live online arm even when more than 60 newer arms exist", async () => {
    const oldOnline = { id: "S-old", dimension: "body", key: "old-store", status: "active", content: { audience: "online", template: "x" }, sends: 2100, clicks: 5, replies: 0, positiveReplies: 0, signups: 0, paid: 0 };
    const manyAgency = Array.from({ length: 65 }, (_, i) => ({ id: `A-${i}`, dimension: "body", key: `a-${i}`, status: "retired", content: { audience: "agency", template: "x" }, sends: 10, clicks: 0, replies: 0, positiveReplies: 0, signups: 0, paid: 0 }));
    const f = fakeDb({
      klyDecision: { findFirst: () => null },
      klyArm: {
        findMany: (a) => {
          const q = a as { where?: { status?: { not?: string } }; select?: unknown; take?: number };
          if (q.select) return [];
          if (q.where?.status?.not === "retired") return [oldOnline];
          return manyAgency.slice(0, q.take ?? manyAgency.length);
        },
      },
      outboundSend: { findMany: () => [] },
    });
    const ai = scriptedProvider([{ variants: [good("fresh1", "Who writes the ads for {business}?"), good("fresh2", "How often do new ads go up for {business}?")] }]);
    const r = await rewriteStoreCopy(f.db, ai, now, "2000 emails, no positive reply");
    expect(r).toMatch(/retired old-store/);
    const retired = f.of("klyArm", "updateMany") as Array<{ where: { id: { in: string[] } }; data: { status: string } }>;
    expect(retired[0]?.where.id.in).toEqual(["S-old"]);
  });
});

describe("governor: the no-positive rule rewrites instead of stopping", () => {
  const stuck = () =>
    fakeDb({
      klyArm: { findMany: () => [{ id: "S1", createdAt: new Date("2026-12-17T20:46:33Z"), content: { audience: "online", template: "x" } }] },
      outboundSend: {
        count: (a) => {
          const w = (a as { where: { complained?: boolean; bounced?: boolean } }).where;
          return w.complained || w.bounced ? 0 : 2100;
        },
        findMany: () => [],
      },
      outboundLead: { count: () => 0, findMany: () => [] },
      klyDecision: { findFirst: () => null },
    });
  it("keeps sending (no stop) and tells Nolan once when the rewrite worked", async () => {
    const alerts: string[] = [];
    const g = await governorTick(stuck().db, async (s) => void alerts.push(s), now, {}, async () => "Rewrote the online-store email");
    expect(g).toBeNull();
    expect(alerts).toEqual(["[Kly] Rewrote the store email (it kept sending)"]);
  });
  it("stops as before when the rewrite could not happen or threw", async () => {
    expect((await governorTick(stuck().db, async () => {}, now, {}, async () => null))?.rule).toBe("no_positive");
    expect((await governorTick(stuck().db, async () => {}, now, {}, async () => { throw new Error("ai down"); }))?.rule).toBe("no_positive");
    expect((await governorTick(stuck().db, async () => {}, now, {}))?.rule).toBe("no_positive");
  });
  it("never rewrites around a complaint or bounce stop", async () => {
    const f = fakeDb({ outboundSend: { count: (a) => ((a as { where: { complained?: boolean } }).where.complained ? 1 : 100) }, klyDecision: { findFirst: () => null } });
    let called = false;
    const g = await governorTick(f.db, async () => {}, now, {}, async () => ((called = true), "x"));
    expect(g?.rule).toBe("complaint");
    expect(called).toBe(false);
  });
});
