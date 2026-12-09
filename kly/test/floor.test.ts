// Floor findings RF-031..RF-036: Kly must say when it stops and why, and never lose a reply or a failing mailbox.
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { statusOf } from "../src/main";
import { healthAlerts, newLoopState } from "../src/loop";
import { applyInbound, pollDue } from "../src/imap";
import { MAILBOX_FAIL_LIMIT, sealSecret } from "../src/mailboxes";
import { isSmtpAuthError, outboundEnv, senderTick } from "../src/sender";
import { pauseNextStep, NOTICE_HEARTBEAT_ID } from "../src/notices";
import { refillCycle, REFILL_EVENT } from "../src/refill";
import { domainMatchUpdate, syncConversions } from "../src/conversions";
import { fakeDb, type Handler } from "./fakes";

const NOW = new Date("2026-11-12T15:00:00Z"); // Thursday 10:00 ET
const DAY = 86_400_000;

/** engineHeartbeat stub that keeps the "kly:alerts" cursor row in memory. */
function cursorStore(initial: unknown = null): { h: Record<string, Handler>; meta: () => Record<string, unknown> | null } {
  let meta = initial as Record<string, unknown> | null;
  return {
    h: { findUnique: () => (meta ? { id: NOTICE_HEARTBEAT_ID, meta } : null), upsert: (a) => ((meta = (a as { update: { meta: Record<string, unknown> } }).update.meta), {}) },
    meta: () => meta,
  };
}

describe("RF-031 heartbeat", () => {
  it("counts every mailbox source the loop loaded, not only env Gmail boxes", () => {
    const st = { ...newLoopState(), mailboxCount: 12 };
    const s = statusOf(st, { OUTBOUND_ENABLED: "1" }, true);
    expect(s.mailboxes).toBe(12);
    expect(s.outboundEnabled).toBe(true);
    expect(s.state).toBe("running");
  });
  it("says stopped + the resume step while the governor has stopped sending", () => {
    const line = "stopped: no positive reply in 2000 sends since 2026-11-21; to resume: rewrite the cold email";
    const s = statusOf({ ...newLoopState(), mailboxCount: 12, governor: "x", governorStatus: line }, { OUTBOUND_ENABLED: "1" }, true);
    expect(s.state).toBe(line);
    expect(s.sending).toBe(false);
    expect(s.governor).toBe(line);
  });
  it("shows hot follow-up dry mode with its would-send count over 24 h", () => {
    const now = NOW.getTime();
    const st = { ...newLoopState(), mailboxCount: 3, hot: { logged: new Set<string>(), backoff: new Map(), wouldAt: [now - 1000, now - 3_600_000, now - 20 * 3_600_000, now - 30 * 3_600_000] } };
    const s = statusOf(st, { OUTBOUND_ENABLED: "1", KLY_HOT_FOLLOWUP_DRY: "1" }, true, NOW);
    expect(s.state).toBe("running; hot follow-up: DRY, would have sent 3 in 24h");
  });
});

const KEY = randomBytes(32).toString("base64");
const boxRow = (extra: Record<string, unknown> = {}) => ({ id: "A", address: "a@one.com", displayName: "A", smtpHost: "smtp.x", smtpPort: 587, smtpUser: "a@one.com", imapHost: "imap.x", imapPort: 993, secretRef: "db", secretEnc: sealSecret("pw-123456", KEY), provider: "maildoso", domain: "one.com", readyAt: new Date(NOW.getTime() - DAY), dailyCap: 15, warmupStartedAt: new Date(NOW.getTime() - 30 * DAY), paused: false, pausedReason: null, lastSentAt: null, lastPolledAt: null, imapLastUid: 0, ...extra });
const freshLead = { id: "n1", email: "n1@biz.com", emailCheck: "valid", domain: "biz.com", status: "ad_made", step: 0, mailboxId: null, timezone: "America/New_York", armIds: [], businessName: "Biz", city: "Austin", niche: "roofing", claimToken: "c", unsubToken: "u", giftToken: null, adId: "ad1", qualityNotes: null, lastSentAt: null, clickedAt: null, repliedAt: null, system: null, voiceStatus: null };

describe("RF-032 failing mailboxes", () => {
  it("recognises SMTP login errors", () => {
    expect(isSmtpAuthError(Object.assign(new Error("Invalid login: 535 5.7.8 Authentication failed"), { code: "EAUTH", responseCode: 535 }))).toBe(true);
    expect(isSmtpAuthError(new Error("550 5.1.1 mailbox unavailable"))).toBe(false);
  });
  it(`auto-pauses a mailbox after ${MAILBOX_FAIL_LIMIT} SMTP login failures and releases its leads`, async () => {
    const rows = [boxRow()];
    const f = fakeDb({ outboundMailbox: { findMany: () => rows }, outboundSend: { groupBy: () => [] }, outboundDomain: { findMany: () => [] }, outboundLead: { findMany: () => [freshLead], updateMany: () => ({ count: 1 }) }, klyArm: { findMany: () => [] } });
    const authFails = new Map<string, number>();
    const transport = () => async () => {
      throw Object.assign(new Error("Invalid login: 535 Authentication failed"), { code: "EAUTH", responseCode: 535 });
    };
    const tick = () => senderTick({ db: f.db, provider: null, env: { OUTBOUND_ENABLED: "1", ADS_TOKEN_KEY: KEY }, now: () => NOW, rng: () => 0.5, dailyVolume: 100, followUpDays: 4, maxSteps: 2, explorationPct: 0, transport, authFails });
    expect((await tick())[0]?.result).toMatch(/login failure 1\/3/);
    // The lead is handed back after each login failure, not left pinned to the broken box.
    const release = (f.of("outboundLead", "updateMany") as Array<{ where: { id?: string; mailboxId?: string }; data: { mailboxId: unknown } }>).filter((u) => u.data.mailboxId === null);
    expect(release[0]?.where).toMatchObject({ id: "n1", mailboxId: "A", step: 0 });
    await tick();
    expect((await tick())[0]?.result).toMatch(/^auth-paused after 3 smtp login failures/);
    expect(f.of("outboundMailbox", "update")).toContainEqual({ where: { id: "A" }, data: { paused: true, pausedReason: expect.stringMatching(/^auto: smtp login failed 3 times in a row/) } });
    const decision = f.of("klyDecision", "create")[0] as { data: { kind: string; summary: string } };
    expect(decision.data.kind).toBe("pause");
    expect(decision.data.summary).toMatch(/^Paused mailbox a@one\.com: smtp login failed/);
    expect(f.of("outboundLead", "updateMany")).toContainEqual({ where: { mailboxId: "A", step: 0 }, data: { mailboxId: null } });
    expect(pauseNextStep(decision.data.summary)).toMatch(/Maildoso/);
    // Paused now: the next tick sends nothing from it.
    expect((await tick()).filter((r) => r.mailbox === "a@one.com" && r.result.startsWith("smtp"))).toHaveLength(0);
  });
  it(`auto-pauses after ${MAILBOX_FAIL_LIMIT} IMAP failures with the error text, and resumes on a good poll`, async () => {
    let broken = true;
    const f = fakeDb({ outboundMailbox: { findUnique: () => { if (broken) throw new Error("Command failed: AUTHENTICATIONFAILED"); return null; } } });
    const box = { address: "a@one.com", name: "A", user: "a@one.com", appPassword: "x", smtpHost: "s", smtpPort: 587, imapHost: "i", imapPort: 993, id: "A", row: { lastPolledAt: null as Date | null, paused: false, pausedReason: null as string | null } };
    const fails = new Map<string, number>();
    const d = { db: f.db, provider: null, alert: async () => undefined, autoReply: false, cfg: {} as never, transport: null };
    for (let i = 0; i < 3; i++) {
      box.row.lastPolledAt = null;
      const r = await pollDue(d, [box], NOW, fails);
      expect(r[0]?.error).toContain("AUTHENTICATIONFAILED");
    }
    const decision = f.of("klyDecision", "create")[0] as { data: { kind: string; summary: string } };
    expect(decision.data.kind).toBe("pause");
    expect(decision.data.summary).toContain("AUTHENTICATIONFAILED");
    expect(box.row.paused).toBe(true);
    broken = false;
    box.row.lastPolledAt = null;
    await pollDue(d, [box], NOW, fails);
    expect(box.row.paused).toBe(false);
    expect((f.of("klyDecision", "create")[1] as { data: { kind: string } }).data.kind).toBe("resume");
  });
});

describe("RF-033 replies reach the web inbox", () => {
  const mailbox = { address: "a@one.com", name: "A", user: "a@one.com", appPassword: "x", smtpHost: "s", smtpPort: 587, imapHost: "i", imapPort: 993 };
  const d = (f: ReturnType<typeof fakeDb>) => ({ db: f.db, provider: null, alert: async () => undefined, autoReply: false, cfg: outboundEnv({}), transport: null, now: () => NOW });
  // fakeDb's default findFirst is {}: say "nothing found" explicitly.
  const none = { findFirst: () => null };
  const reply = { kind: "reply" as const, refs: [], failedRecipient: null, fromAddress: "stranger@x.com", subject: "Re: your ad", snippet: "who is this?" };
  it("records an unmatched reply as email_replied with leadId null instead of dropping it", async () => {
    const f = fakeDb({ outboundLead: none, outboundSend: none, adsEvent: none });
    expect(await applyInbound(d(f), mailbox, "A", reply, "<m1@x.com>")).toBe("reply: no matching lead");
    expect(f.of("adsEvent", "create")).toEqual([{ data: { name: "email_replied", workspaceId: null, props: { source: "kly", emailId: "kly:<m1@x.com>", from: "stranger@x.com", subject: "Re: your ad", snippet: "who is this?", text: "who is this?", mailbox: "a@one.com", leadId: null, kind: "reply", receivedAt: NOW.toISOString() } } }]);
  });
  it("records a matched reply with its leadId; skips a message already recorded; never records bounces; auto-replies only flagged auto", async () => {
    const lead = { id: "L1", email: "stranger@x.com", domain: "x.com", workspaceId: null, businessName: "X", website: "x.com", status: "sent", repliedAt: null, claimToken: "c", unsubToken: "u" };
    const f = fakeDb({ outboundLead: { findFirst: () => lead }, outboundSend: none, adsEvent: none });
    await applyInbound(d(f), mailbox, "A", reply, "<m2@x.com>");
    expect((f.of("adsEvent", "create")[0] as { data: { props: { leadId: string } } }).data.props.leadId).toBe("L1");
    const dup = fakeDb({ outboundLead: { findFirst: () => lead }, outboundSend: none, adsEvent: { findFirst: () => ({ id: "E1" }) } });
    await applyInbound(d(dup), mailbox, "A", reply, "<m2@x.com>");
    expect(dup.of("adsEvent", "create")).toHaveLength(0);
    const other = fakeDb({ outboundLead: { findFirst: () => lead }, outboundSend: none, adsEvent: none });
    await applyInbound(d(other), mailbox, "A", { ...reply, kind: "bounce", failedRecipient: "stranger@x.com" }, "<b@x>");
    expect(other.of("adsEvent", "create")).toHaveLength(0);
    expect(await applyInbound(d(other), mailbox, "A", { ...reply, kind: "auto_reply", autoReason: "autoresponder text" }, "<o@x>")).toBe("auto_reply");
    const autoRows = other.of("adsEvent", "create") as Array<{ data: { props: { auto?: boolean; autoReason?: string } } }>;
    expect(autoRows).toHaveLength(1);
    expect(autoRows[0]?.data.props).toMatchObject({ auto: true, autoReason: "autoresponder text", leadId: "L1" });
    // An automated message never touches the lead (no repliedAt -> not in KlyDaily.replies).
    expect(JSON.stringify(other.of("outboundLead", "update"))).not.toContain("repliedAt");
  });
});

describe("RF-034 pause alerts", () => {
  it("maps each pause reason to a plain next step", () => {
    expect(pauseNextStep("Paused every mailbox on hellokomendly.com: listed on Spamhaus DBL.")).toBe("Request delisting at https://check.spamhaus.org/ for hellokomendly.com; Kly keeps it paused until clean.");
    expect(pauseNextStep("Paused mailbox a@one.com: 3 bounces in the last 10 sends.")).toMatch(/bounce cool-down/);
    expect(pauseNextStep("Paused mailbox a@one.com: spam complaint (1 in last 50).")).toMatch(/complaint cool-down/);
    expect(pauseNextStep("Paused mailbox a@one.com: smtp login failed 3 times in a row (535).")).toMatch(/password/);
    expect(pauseNextStep("Paused mailbox a@one.com: imap poll failed 3 times in a row (x).")).toMatch(/not being read/);
  });
  it("marks pauses alerted only after the email went out (a failed send retries next tick) and never says 'handles these itself'", async () => {
    const rows = [{ createdAt: new Date(NOW.getTime() - 60_000), summary: "Paused every mailbox on hellokomendly.com: listed on Spamhaus DBL." }];
    const c = cursorStore({ alertedUntil: new Date(NOW.getTime() - 3_600_000).toISOString() });
    const f = fakeDb({ klyDecision: { findMany: () => rows }, engineHeartbeat: c.h });
    const state = { alertedUntil: null as Date | null };
    await expect(healthAlerts(f.db, async () => { throw new Error("smtp down"); }, state, NOW)).rejects.toThrow("smtp down");
    const sent: string[] = [];
    expect(await healthAlerts(f.db, async (_s, t) => void sent.push(t), state, NOW)).toBe(1);
    expect(sent[0]).toContain("Next step: Request delisting at https://check.spamhaus.org/ for hellokomendly.com");
    expect(sent[0]).not.toContain("handles these itself");
    expect(c.meta()?.alertedUntil).toBe(NOW.toISOString());
  });
  it("on boot resumes from the saved cursor instead of skipping what was never emailed", async () => {
    const c = cursorStore({ alertedUntil: new Date(NOW.getTime() - 3_600_000).toISOString() });
    const rows = [{ createdAt: new Date(NOW.getTime() - 60_000), summary: "Paused mailbox a@one.com: 3 bounces in the last 10 sends." }];
    const f = fakeDb({ klyDecision: { findMany: () => rows }, engineHeartbeat: c.h });
    expect(await healthAlerts(f.db, async () => undefined, { alertedUntil: null }, NOW)).toBe(1);
  });
});

describe("RF-035 refill alert", () => {
  it("emails the refill step with the source to add, and retries a failed email on the next tick", async () => {
    const c = cursorStore();
    let events: Array<{ createdAt: Date; props: unknown }> = [];
    let beat: unknown = null;
    const f = fakeDb({
      adsFeatureFlag: { findUnique: () => ({ enabled: true }) },
      klyPlace: { count: () => 3 },
      outboundLead: { count: () => 2 },
      adsEvent: { create: (a) => ((events = [{ createdAt: NOW, props: (a as { data: { props: unknown } }).data.props }]), {}), findFirst: () => events[0] ?? null },
      engineHeartbeat: { findUnique: (a) => ((a as { where: { id: string } }).where.id === NOTICE_HEARTBEAT_ID ? c.h.findUnique!(a) : beat ? { meta: beat } : null), upsert: (a) => ((a as { where: { id: string } }).where.id === NOTICE_HEARTBEAT_ID ? c.h.upsert!(a) : ((beat = (a as { update: { meta: unknown } }).update?.meta ?? (a as { create: { meta: unknown } }).create.meta), {})) },
    });
    let fail = true;
    const sent: string[] = [];
    const alert = async (_s: string, t: string) => {
      if (fail) throw new Error("smtp down");
      sent.push(t);
    };
    expect((await refillCycle(f.db, NOW, alert))?.length).toBeGreaterThan(0);
    expect(sent).toHaveLength(0);
    expect(c.meta()?.sent).toBeUndefined();
    fail = false;
    const later = new Date(NOW.getTime() + 60_000);
    await refillCycle(f.db, later, alert);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("scripts/import-adlib.ts");
    expect(sent[0]).toContain("adlib");
    expect((c.meta()?.sent as Record<string, string>)[REFILL_EVENT]).toBe(later.toISOString());
    await refillCycle(f.db, new Date(NOW.getTime() + 120_000), alert);
    expect(sent).toHaveLength(1);
  });
});

describe("RF-036 domain-matched signups link the workspace", () => {
  it("sets lead.workspaceId with the status (idempotent)", async () => {
    const f = fakeDb({
      outboundLead: { findMany: (a) => ((a as { where: { workspaceId: unknown } }).where.workspaceId === null ? [{ id: "L1", domain: "acme.com", status: "sent", signedUpAt: null, paidAt: null }] : []) },
      brandProfile: { findFirst: () => ({ workspaceId: "W1", workspace: { adsPlan: "trial", subscriptionStatus: "trialing", suspendedAt: null } }) },
    });
    expect(await syncConversions(f.db, NOW)).toBe(1);
    expect(f.of("outboundLead", "update")).toEqual([{ where: { id: "L1" }, data: { workspaceId: "W1", status: "signed_up", signedUpAt: NOW } }]);
    // Already signed_up but unlinked: only the link is added; linked + same status: nothing.
    expect(domainMatchUpdate({ status: "signed_up", signedUpAt: NOW, paidAt: null }, "signed_up", false, "W1", NOW)).toEqual({ workspaceId: "W1" });
    expect(domainMatchUpdate({ status: "signed_up", signedUpAt: NOW, paidAt: null, workspaceId: "W1" }, "signed_up", false, "W1", NOW)).toBeNull();
  });
});
