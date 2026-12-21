import { describe, expect, it } from "vitest";
import { seededRng } from "../src/arms";
import type { StoredMailbox } from "../src/mailboxes";
import { composeWarmup, composeWarmupReply, engageMailbox, engagementPlan, isWarmupMessageId, isWarmupSender, junkFolder, pairKey, planWarmupPairs, receiveCap, warmupHealthTick, warmupMessageId, warmupSendTick, warmupVerdict, type ImapLike, type WarmupSettings } from "../src/warmup";
import { fakeDb } from "./fakes";

const S: WarmupSettings = { warmupEnabled: true, warmupPerDay: 40, warmupGmailCap: 25, warmupReplyPct: 35, warmupMinDays: 14, warmupReadySpamPct: 10, warmupPauseSpamPct: 25 };
const SECRET = "test-secret";
const now = new Date("2026-12-10T20:00:00Z"); // 15:00 ET

function box(id: string, domain: string, provider = "maildoso", row: Partial<StoredMailbox["row"]> = {}): StoredMailbox {
  return { id, address: `${id}@${domain}`, name: provider === "gmail" ? "Ozzy Grout" : "Nolan at Komendly", user: `${id}@${domain}`, appPassword: "x".repeat(10), smtpHost: "smtp", smtpPort: 465, imapHost: "imap", imapPort: 993, provider, domain, row: { id, paused: false, pausedReason: null, warmupEnabled: true, warmupSince: null, warmupPolledAt: null, coldStartedAt: null, ...row } as StoredMailbox["row"] };
}

describe("pairing", () => {
  const senders = ["a", "b", "c", "d", "e", "f"].flatMap((d) => [1, 2, 3, 4].map((n) => ({ id: `${d}${n}`, domain: d, want: 3 })));
  const receivers = senders.map((s) => ({ id: s.id, domain: s.domain, cap: 60, receivedToday: 0 }));
  it("prefers another domain, never repeats a pair, meets the per-mailbox target", () => {
    const plan = planWarmupPairs(senders, receivers, new Set(), "salt");
    const dom = (id: string) => id[0];
    expect(plan.every((p) => dom(p.senderId) !== dom(p.recipientId))).toBe(true);
    const keys = plan.map((p) => pairKey(p.senderId, p.recipientId));
    expect(new Set(keys).size).toBe(keys.length);
    for (const s of ["a1", "b1"]) expect(plan.filter((p) => p.senderId === s).length).toBe(3);
  });
  it("skips pairs already used today and falls back to the same domain only when needed", () => {
    const used = new Set(receivers.filter((r) => r.domain !== "a").map((r) => pairKey("a1", r.id)));
    const plan = planWarmupPairs([{ id: "a1", domain: "a", want: 1 }], receivers, used, "salt");
    expect(plan).toHaveLength(1);
    expect(plan[0]?.recipientId).toMatch(/^a[234]$/);
  });
  it("caps Gmail receivers and Gmail never sends", () => {
    expect(receiveCap("gmail", S)).toBe(25);
    expect(receiveCap("maildoso", S)).toBe(60);
    const many = Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, domain: `d${i % 6}`, want: 3 }));
    const plan = planWarmupPairs(many, [{ id: "g", domain: "getkomendly.com", cap: 25, receivedToday: 20 }], new Set(), "x", 500);
    expect(plan.length).toBe(5);
    expect(isWarmupSender(box("g", "getkomendly.com", "gmail"))).toBe(false);
    expect(isWarmupSender(box("m", "trykomendly.com", "maildoso", { paused: true, pausedReason: "admin" }))).toBe(false);
    expect(isWarmupSender(box("m", "trykomendly.com", "maildoso", { paused: true, pausedReason: "auto: warm-up spam placement 30%" }))).toBe(true);
    expect(isWarmupSender(box("m", "trykomendly.com", "maildoso", { warmupEnabled: false }))).toBe(false);
  });
});

describe("recognition", () => {
  it("recognises Kly warm-up ids, not real replies or forged tags", () => {
    const id = warmupMessageId("trykomendly.com", SECRET);
    expect(id).toMatch(/^<[0-9a-z]{16}\.[0-9a-z]{9}@trykomendly\.com>$/);
    expect(isWarmupMessageId(id, SECRET)).toBe(true);
    expect(isWarmupMessageId(id.slice(1, -1), SECRET)).toBe(true);
    expect(isWarmupMessageId(id, "other-secret")).toBe(false);
    expect(isWarmupMessageId("<CAKx1y2z3=abc@mail.gmail.com>", SECRET)).toBe(false);
    expect(isWarmupMessageId("<0123456789abcdef.000000000@x.com>", SECRET)).toBe(false);
    expect(isWarmupMessageId(null, SECRET)).toBe(false);
  });
  it("composes plain varied mail with no links", () => {
    const rng = seededRng(7);
    const subjects = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const m = composeWarmup(rng, "Nolan at Komendly", "Ozzy at Komendly");
      subjects.add(m.subject);
      expect(m.text).not.toMatch(/https?:|www\.|unsubscribe/i);
      expect(m.text).toMatch(/Nolan$/);
    }
    expect(subjects.size).toBeGreaterThan(5);
    expect(composeWarmupReply(rng, "Ozzy", "Nolan", "Timeline").subject).toBe("Re: Timeline");
    expect(composeWarmupReply(rng, "Ozzy", "Nolan", "Re: Timeline").subject).toBe("Re: Timeline");
  });
});

describe("engagement decisions", () => {
  const base = { seen: false, flagged: false, depth: 1, maxDepth: 2, canReply: true, alreadyEngaged: false };
  it("rescues spam to the inbox and records a spam placement", () => {
    const p = engagementPlan({ ...base, folder: "spam" }, () => 0.99);
    expect(p).toMatchObject({ placement: "spam", rescue: true, markRead: true, file: false, reply: true });
  });
  it("reads, files and replies only within the thread depth; Gmail never replies", () => {
    expect(engagementPlan({ ...base, folder: "inbox" }, () => 0)).toMatchObject({ placement: "inbox", markRead: true, star: true, file: true, reply: true });
    expect(engagementPlan({ ...base, folder: "inbox", maxDepth: 1 }, () => 0.99)).toMatchObject({ star: false, reply: false });
    expect(engagementPlan({ ...base, folder: "inbox", canReply: false }, () => 0.5).reply).toBe(false);
    expect(engagementPlan({ ...base, folder: "inbox", alreadyEngaged: true, seen: true }, () => 0)).toMatchObject({ placement: null, file: true, reply: false, star: false });
  });
  it("finds the junk folder by special use, then by name", () => {
    expect(junkFolder([{ path: "INBOX" }, { path: "[Gmail]/Spam", specialUse: "\\Junk" }])).toBe("[Gmail]/Spam");
    expect(junkFolder([{ path: "INBOX" }, { path: "INBOX.Junk" }])).toBe("INBOX.Junk");
    expect(junkFolder([{ path: "INBOX" }])).toBeNull();
  });
  it("only touches warm-up mail with a DB row for this receiver, rescues and files it", async () => {
    const wid = warmupMessageId("usekomendly.com", SECRET);
    const spamId = warmupMessageId("lovekomendly.com", SECRET);
    const ops: string[] = [];
    let folder = "";
    const imap: ImapLike = {
      connect: async () => undefined, logout: async () => undefined,
      list: async () => [{ path: "INBOX" }, { path: "Spam", specialUse: "\\Junk" }],
      mailboxCreate: async (p) => ops.push(`create ${p}`),
      getMailboxLock: async (p) => ((folder = p), { release: () => undefined }),
      search: async () => [1, 2],
      fetchAll: async () => (folder === "INBOX" ? [{ uid: 1, envelope: { messageId: wid } }, { uid: 2, envelope: { messageId: "<real@prospect.com>" } }] : [{ uid: 2, envelope: { messageId: spamId } }]),
      messageFlagsAdd: async (r, f) => (ops.push(`${folder} flag ${f.join()} ${r.join()}`), true),
      messageMove: async (r, to) => ops.push(`${folder} move ${r.join()} -> ${to}`),
    };
    const f = fakeDb({ klyWarmupMessage: { findMany: (a) => {
      const ids = (a as { where: { messageId: { in: string[] } } }).where.messageId.in;
      return ids.map((m) => ({ id: m === wid ? "w1" : "w2", messageId: m, depth: 1, maxDepth: 1, seenAt: null }));
    } } });
    const r = await engageMailbox(f.db, box("r", "trykomendly.com"), S, SECRET, now, () => 0.99, () => imap);
    expect(r).toMatchObject({ inbox: 1, spam: 1, filed: 1 });
    expect(ops).toContain("create Warmup");
    expect(ops).toContain("INBOX move 1 -> Warmup");
    expect(ops).toContain("Spam move 2 -> INBOX");
    expect(ops.some((o) => o.startsWith("INBOX") && o.includes(" 2"))).toBe(false); // the real mail is untouched
  });

  it("closes the IMAP client if connect() throws or logout() rejects", async () => {
    let closedOnConnect = 0;
    const failConnect: ImapLike = {
      connect: async () => { throw new Error("Failed to establish connection in required time"); },
      logout: async () => undefined,
      close: () => { closedOnConnect++; },
      list: async () => [],
      mailboxCreate: async () => undefined,
      getMailboxLock: async () => ({ release: () => undefined }),
      search: async () => [],
      fetchAll: async () => [],
      messageFlagsAdd: async () => true,
      messageMove: async () => undefined,
    };
    const f = fakeDb();
    await expect(engageMailbox(f.db, box("r", "trykomendly.com"), S, SECRET, now, () => 0.99, () => failConnect)).rejects.toThrow(/connection/i);
    expect(closedOnConnect).toBe(1);

    let closedOnLogout = 0;
    const failLogout: ImapLike = {
      ...failConnect,
      connect: async () => undefined,
      logout: async () => { throw new Error("logout failed"); },
      close: () => { closedOnLogout++; },
    };
    await engageMailbox(f.db, box("r", "trykomendly.com"), S, SECRET, now, () => 0.99, () => failLogout);
    expect(closedOnLogout).toBe(1);
  });
});

describe("sending", () => {
  it("sends due warm-up mail between pool mailboxes, never from Gmail, and records it in one createMany", async () => {
    const boxes = [box("a", "trykomendly.com"), box("b", "usekomendly.com"), box("c", "lovekomendly.com"), box("g", "getkomendly.com", "gmail")];
    const sent: Array<{ from: string; to: string; messageId: string }> = [];
    const f = fakeDb({ klyWarmupMessage: { groupBy: () => [] } });
    const r = await warmupSendTick({ db: f.db, settings: S, boxes, transport: () => async (m) => void sent.push(m), now, rng: seededRng(1), secret: SECRET, rt: { lastHealthAt: 0 } });
    expect(r.sent).toBeGreaterThan(0);
    expect(sent.every((m) => !m.from.includes("getkomendly.com"))).toBe(true);
    expect(sent.every((m) => isWarmupMessageId(m.messageId, SECRET))).toBe(true);
    expect(f.of("klyWarmupMessage", "createMany")).toHaveLength(1);
    const groupBys = f.of("klyWarmupMessage", "groupBy") as Array<{ by: string[]; where: { senderId?: { in: string[] }; recipientId?: { in: string[] } } }>;
    const sentQ = groupBys.find((g) => g.by[0] === "senderId");
    const recvQ = groupBys.find((g) => g.by[0] === "recipientId");
    expect(sentQ?.where.senderId?.in).toEqual(["a", "b", "c"]);
    expect(recvQ?.where.recipientId?.in).toEqual(["g"]);
  });
});

describe("readiness / auto-pause", () => {
  it("pauses above 25% spam, resumes under 10%, ignores tiny samples", () => {
    expect(warmupVerdict({ inbox: 60, spam: 40, missing: 0 }, S, false)).toBe("pause");
    expect(warmupVerdict({ inbox: 80, spam: 20, missing: 0 }, S, false)).toBeNull();
    expect(warmupVerdict({ inbox: 5, spam: 5, missing: 0 }, S, false)).toBeNull();
    expect(warmupVerdict({ inbox: 95, spam: 5, missing: 0 }, S, true)).toBe("resume");
  });
  it("auto-pauses cold sending with a KlyDecision while warm-up continues", async () => {
    const b = box("a", "trykomendly.com");
    const f = fakeDb({ klyWarmupMessage: { groupBy: () => [{ senderId: "a", placement: "inbox", _count: { _all: 30 } }, { senderId: "a", placement: "spam", _count: { _all: 20 } }] } });
    const out = await warmupHealthTick({ db: f.db, settings: S, boxes: [b], now, rt: { lastHealthAt: 0 } });
    expect(out[0]).toMatch(/paused/);
    expect((f.of("outboundMailbox", "update")[0] as { data: { pausedReason: string } }).data.pausedReason).toMatch(/^auto: warm-up spam placement 40%/);
    expect(f.of("klyDecision", "create")).toHaveLength(1);
    expect(isWarmupSender(b)).toBe(true);
  });
});

describe("Nov 14 safeguards", () => {
  it("ramps warm-up from 3/day by +2 per day up to the target", async () => {
    const { rampedTarget } = await import("../src/warmup");
    expect(rampedTarget(40, null, now)).toBe(3);
    expect(rampedTarget(40, new Date(now.getTime() - 86_400_000 * 2.5), now)).toBeGreaterThanOrEqual(7);
    expect(rampedTarget(40, new Date(now.getTime() - 86_400_000 * 60), now)).toBe(40);
  });
  it("delivery canary switches warm-up off when receivers find almost nothing", async () => {
    const { canaryVerdict } = await import("../src/warmup");
    expect(canaryVerdict(50, 0)).toBeNull();
    expect(canaryVerdict(1000, 900)).toBeNull();
    expect(canaryVerdict(32829, 0)).toMatch(/found only 0 of 32829/);
    const b = box("a", "trykomendly.com");
    const f = fakeDb({ klyWarmupMessage: { count: (a) => ((a as { where: { seenAt?: unknown } }).where.seenAt ? 3 : 400), groupBy: () => [] } });
    const out = await warmupHealthTick({ db: f.db, settings: S, boxes: [b], now, rt: { lastHealthAt: 0 } });
    expect(out).toEqual(["warm-up off: delivery canary"]);
    expect((f.of("klySettings", "update")[0] as { data: unknown }).data).toEqual({ warmupEnabled: false });
    expect(f.of("klyDecision", "create")).toHaveLength(1);
  });
});

describe("Maildoso peers never receive (Nov 14)", () => {
  it("warm-up sends only to Gmail inboxes", async () => {
    const boxes = [box("a", "trykomendly.com"), box("b", "usekomendly.com"), box("g", "getkomendly.com", "gmail")];
    const sent: Array<{ to: string }> = [];
    const f = fakeDb({ klyWarmupMessage: { groupBy: () => [] } });
    await warmupSendTick({ db: f.db, settings: S, boxes, transport: () => async (m) => void sent.push(m), now, rng: seededRng(1), secret: SECRET, rt: { lastHealthAt: 0 } });
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.every((m) => m.to.endsWith("@getkomendly.com"))).toBe(true);
  });
  it("with warm-up off, pauses a domain whose Gmail spam check is bad and sends nothing", async () => {
    const { warmupTick } = await import("../src/warmup");
    const boxes = [box("a", "trykomendly.com"), box("g", "getkomendly.com", "gmail")];
    const f = fakeDb({
      klyWarmupMessage: { groupBy: () => [{ senderDomain: "trykomendly.com", placement: "inbox", _count: { _all: 10 } }, { senderDomain: "trykomendly.com", placement: "spam", _count: { _all: 15 } }] },
      outboundDomain: { findMany: () => [{ domain: "trykomendly.com", paused: false }] },
    });
    const sent: unknown[] = [];
    const r = await warmupTick({ db: f.db, settings: { ...S, warmupEnabled: false }, boxes, transport: () => async (m) => void sent.push(m), now, rng: seededRng(1), secret: SECRET, rt: { lastHealthAt: 0 } }).catch(() => null);
    expect(sent).toHaveLength(0);
    expect((f.of("outboundDomain", "update")[0] as { data: { pausedReason: string } }).data.pausedReason).toMatch(/^spam check: 60%/);
    expect(r === null || r.sent === 0).toBe(true);
  });
});

describe("canary after the warm-up restart (Nov 15)", () => {
  it("judges only mail sent to the Gmail receivers, so old Maildoso-peer mail can't switch warm-up off", async () => {
    const b = box("a", "trykomendly.com");
    const g = box("g", "getkomendly.com", "gmail");
    const wheres: unknown[] = [];
    const f = fakeDb({ klyWarmupMessage: { count: (a) => (wheres.push((a as { where: unknown }).where), 0), groupBy: () => [] } });
    const out = await warmupHealthTick({ db: f.db, settings: S, boxes: [b, g], now, rt: { lastHealthAt: 0 } });
    expect(out).not.toContain("warm-up off: delivery canary");
    expect(JSON.stringify(wheres[0])).toContain('"recipientId":{"in":["g"]}');
  });
});

describe("warm-up skips blocklisted / spam-check-paused domains (Nov 15)", () => {
  it("sends nothing from a paused listed domain", async () => {
    const boxes = [box("a", "trykomendly.com"), box("k", "kommendly.com"), box("g", "getkomendly.com", "gmail")];
    const sent: Array<{ from: string }> = [];
    const f = fakeDb({ klyWarmupMessage: { groupBy: () => [] }, outboundDomain: { findMany: () => [{ domain: "kommendly.com" }] } });
    await warmupSendTick({ db: f.db, settings: S, boxes, transport: () => async (m) => void sent.push(m as { from: string }), now, rng: seededRng(1), secret: SECRET, rt: { lastHealthAt: 0 } });
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.some((m) => JSON.stringify(m).includes("kommendly.com"))).toBe(false);
  });
});

describe("whole-domain warm-up ceiling (Nov 16)", () => {
  it("grows with domain age and caps", async () => {
    const { domainWarmupCap } = await import("../src/warmup");
    const now = new Date("2026-11-16T15:00:00Z");
    expect(domainWarmupCap(now, now)).toBe(10);
    expect(domainWarmupCap(new Date(now.getTime() - 86_400_000 * 3), now)).toBeGreaterThanOrEqual(30);
    expect(domainWarmupCap(new Date(now.getTime() - 86_400_000 * 90), now)).toBe(200);
  });
  it("a brand-new domain with 50 mailboxes sends at most its day-1 total", async () => {
    const now = new Date("2026-11-16T18:30:00Z");
    const boxes = [...Array.from({ length: 50 }, (_, i) => box(`n${i}`, "joinkomendly.com")), box("g", "getkomendly.com", "gmail")];
    for (const b of boxes) (b.row as { warmupSince: Date | null }).warmupSince = new Date("2026-01-01T00:00:00Z");
    const sent: unknown[] = [];
    const f = fakeDb({ klyWarmupMessage: { groupBy: () => [] }, outboundDomain: { findMany: (a) => ((a as { where: { paused?: boolean } }).where.paused ? [] : [{ domain: "joinkomendly.com", createdAt: now }]) } });
    await warmupSendTick({ db: f.db, settings: S, boxes, transport: () => async (m) => void sent.push(m), now, rng: seededRng(1), secret: SECRET, rt: { lastHealthAt: 0 } });
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.length).toBeLessThanOrEqual(10);
  });
});
