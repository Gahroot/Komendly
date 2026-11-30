import { describe, expect, it } from "vitest";
import { adBlocker, codeFixStale, errorSignature, idsIn, incidentStale, qcFailures, type JobLite } from "../freshness";
import { classifyMessage, CUSTOMER_QUIET_UNTIL, escalationMode, mailCooldown } from "../policy";
import { buildSummary, coderIsDry, etParts, summaryDue } from "../summary";

const now = new Date("2026-11-30T21:00:00Z");
const ago = (m: number) => new Date(now.getTime() - m * 60_000);
const job = (id: string, type: string, status: string, at: Date, lastError: string | null = null, adId = "ad1"): JobLite => ({ id, type, adId, status, lastError, createdAt: at });

describe("freshness (Robb's motion ad, 30 Nov)", () => {
  const jobs = [
    job("j1", "render_motion", "dead", ago(65), "Output invalid or too large (4:5, 1911290 bytes)"),
    job("j2", "render_motion", "succeeded", ago(40)),
    job("j3", "qc", "succeeded", ago(10)),
  ];
  const qc = { checks: [{ name: "size_4:5", pass: true }, { name: "vision_end_card_policy", pass: false, detail: "CTA sits in the bottom 35%" }] };
  it("current blocker is QC, not the old dead render", () => {
    expect(adBlocker({ id: "ad1", status: "failed_qc", files: 4, qcReport: qc }, jobs)).toEqual({ state: "qc", detail: "failed QC: vision_end_card_policy: CTA sits in the bottom 35%" });
    expect(qcFailures(qc)).toHaveLength(1);
    expect(adBlocker({ id: "ad1", status: "ready", files: 4, qcReport: null }, jobs).state).toBe("ok");
    expect(adBlocker({ id: "ad1", status: "failed", files: 0, qcReport: null }, [job("j9", "render_motion", "queued", ago(1))]).state).toBe("pending");
  });
  it("code_fix is stale when the newest attempt succeeded", () => {
    expect(codeFixStale({ cited: [jobs[0]!], sameAds: jobs, signatures: new Map(), now })).toMatch(/newest render_motion for ad ad1 succeeded/);
  });
  it("code_fix is stale when the error stopped occurring after a deploy", () => {
    const only = [jobs[0]!];
    const sig = errorSignature(jobs[0]!.lastError);
    expect(codeFixStale({ cited: only, sameAds: only, signatures: new Map([[sig, { lastAt: ago(180), laterSuccesses: 5 }]]), now })).toMatch(/stopped occurring/);
    expect(codeFixStale({ cited: only, sameAds: only, signatures: new Map([[sig, { lastAt: ago(30), laterSuccesses: 5 }]]), now })).toBeNull();
    expect(codeFixStale({ cited: only, sameAds: only, signatures: new Map([[sig, { lastAt: ago(180), laterSuccesses: 1 }]]), now })).toBeNull();
  });
  it("error signature ignores sizes and ids; ids are found in text", () => {
    expect(errorSignature("Output invalid or too large (4:5, 1911290 bytes)")).toBe(errorSignature("Output invalid or too large (4:5, 2412796 bytes)"));
    expect(idsIn("job cmx3otuk70114c2jnq0tnr742 and ops_ffp_b36c7faeee98a1fa")).toEqual(["cmx3otuk70114c2jnq0tnr742", "ops_ffp_b36c7faeee98a1fa"]);
  });
  it("incidents not seen for 30 min are cleared", () => {
    expect(incidentStale({ status: "contained", lastSeenAt: ago(31).toISOString() }, now)).toBe(true);
    expect(incidentStale({ status: "open", lastSeenAt: ago(3).toISOString() }, now)).toBe(false);
    expect(incidentStale({ status: "resolved", lastSeenAt: ago(1).toISOString() }, now)).toBe(true);
  });
});

describe("escalation mode: only NEW human-only items email Nolan now", () => {
  const base = { taskKind: "incident", firstSeenAt: ago(60), alreadyEscalated: false, now };
  it.each([
    [{ ...base, category: "human_only" }, "immediate"],
    [{ ...base, category: "human_only", firstSeenAt: new Date("2026-11-27T03:00:00Z") }, "summary"], // Spamhaus since 27 Nov
    [{ ...base, category: "human_only", alreadyEscalated: true }, "summary"],
    [{ ...base, category: "needs_check" }, "summary"],
    [{ ...base, category: "unusual" }, "summary"],
    [{ ...base, category: "needs_check", taskKind: "support" }, "immediate"],
    [{ ...base, category: "angry", firstSeenAt: ago(5000) }, "immediate"],
    [{ ...base, category: "legal", alreadyEscalated: true }, "summary"],
  ] as const)("%o -> %s", (i, mode) => expect(escalationMode(i)).toBe(mode));
  it("newsletters in caps are not angry", () => expect(classifyMessage("🎉 YOUR MCP SERVER HAS BEEN APPROVED! GREAT NEWS TODAY")).toEqual([]));
});

describe("shared mail cooldown + quiet period", () => {
  it("no new conversations before 2 Dec", () => {
    expect(mailCooldown({ kind: "proactive", sentAt: [], now })).toMatchObject({ ok: false, retryAt: CUSTOMER_QUIET_UNTIL });
    expect(mailCooldown({ kind: "proactive", sentAt: [], now: new Date("2026-12-02T06:00:00Z") }).ok).toBe(true);
  });
  it("proactive: 72h gap and max 3 a week (founder notes count)", () => {
    const later = new Date("2026-12-05T12:00:00Z");
    const h = (n: number) => new Date(later.getTime() - n * 3_600_000);
    expect(mailCooldown({ kind: "proactive", sentAt: [h(10)], now: later }).ok).toBe(false);
    expect(mailCooldown({ kind: "proactive", sentAt: [h(80)], now: later }).ok).toBe(true);
    expect(mailCooldown({ kind: "proactive", sentAt: [h(80), h(100), h(150)], now: later }).ok).toBe(false);
  });
  it("replies to a customer's message: allowed in the quiet period, max 3 emails in 24h", () => {
    expect(mailCooldown({ kind: "reply", sentAt: [ago(60)], now }).ok).toBe(true);
    expect(mailCooldown({ kind: "reply", sentAt: [ago(60), ago(120), ago(600)], now }).ok).toBe(false);
  });
});

describe("daily summary", () => {
  it("is due once per ET day after 8am", () => {
    expect(etParts(new Date("2026-12-01T12:59:00Z"))).toEqual({ date: "2026-12-01", hour: 7 });
    expect(summaryDue(new Date("2026-12-01T12:59:00Z"))).toBeNull();
    expect(summaryDue(new Date("2026-12-01T13:01:00Z"))).toBe("summary:2026-12-01");
    expect(summaryDue(new Date("2026-12-02T03:00:00Z"))).toBe("summary:2026-12-01");
  });
  it("is short, separates dry ops-coder updates, lists waiting items", () => {
    const m = buildSummary({
      dry: true, dateLabel: "2026-12-01", adminUrl: "https://x",
      cameIn: [{ kind: "support", title: "Re: unlock" }, { kind: "incident", title: "blocklist" }],
      actions: [{ tool: "reply_customer", dry: true, args: { to: "a@b.com", subject: "Re: unlock" }, result: "" }, { tool: "requeue_ad", dry: true, args: {}, result: "" }],
      coder: [{ key: "fix:x", status: "shipped", note: "[DRY RUN] would push" }, { key: "fix:y", status: "shipped", note: "done", commit: "abcdef1234" }],
      waiting: [{ title: "hellokomendly.com on Spamhaus", reason: "request delisting", since: "2026-11-27" }],
    });
    expect(coderIsDry("[DRY RUN] x")).toBe(true);
    expect(m.subject).toBe("Ozzy Ops daily: 1 thing waiting on you (dry run)");
    expect(m.text).toContain("would reply to a@b.com");
    expect(m.text).toContain("fix:x: dry run, would be shipped");
    expect(m.text).toContain("fix:y: shipped (abcdef1)");
    expect(m.text).toContain("1 shipped for real");
    expect(m.text.split("\n").length).toBeLessThan(30);
  });
});

import { routeMail } from "../policy";
describe("re-route (routeMail)", () => {
  const env = { ADS_ALERT_EMAIL: "sold@nolangrout.com" };
  const on = { active: true, env, now, defaultReplyTo: "nolan@komendly.com" };
  it("off: unchanged", () => expect(routeMail({ to: "sold@nolangrout.com", subject: "x", text: "" }, { ...on, active: false })).toEqual({ action: "send", replyTo: undefined }));
  it("owner alerts become tasks, human-only ones still email", () => {
    const r = routeMail({ to: "sold@nolangrout.com", subject: "Delivery issue: 3 ads stuck (run 123)", text: "..." }, on);
    expect(r).toMatchObject({ action: "task", task: { key: "alert:delivery-issue-#-ads-stuck-run-#:2026-11-30", severity: "p2" } });
    expect(routeMail({ to: "nolan@prestyj.com", subject: "Codex login: re-authorize needed", text: "" }, on).action).toBe("send");
  });
  it("the agent's own mail always goes through", () => expect(routeMail({ to: "nolan@prestyj.com", subject: "x", text: "", headers: { "X-Komendly-Ops": "summary" } }, on).action).toBe("send"));
  it("customer Reply-To moves to the agent mailbox", () => {
    expect(routeMail({ to: "c@cust.com", subject: "hi", text: "", replyTo: "Nolan <nolan@prestyj.com>" }, on)).toEqual({ action: "send", replyTo: "hello@getkomendly.com" });
    expect(routeMail({ to: "c@cust.com", subject: "hi", text: "" }, on)).toEqual({ action: "send", replyTo: "hello@getkomendly.com" });
    expect(routeMail({ to: "c@cust.com", subject: "hi", text: "", replyTo: "billing@x.com" }, on)).toEqual({ action: "send", replyTo: "billing@x.com" });
  });
});

import { handledEarlier, incidentHumanOnly, stableJson } from "../freshness";
import { doneActions, type ActionRow } from "../summary";
describe("dry review fixes (30 Nov)", () => {
  const d = (s: string) => new Date(s);
  it("merchman13: founder emailed after his 18 Nov message -> handled earlier", () => {
    expect(handledEarlier({ receivedAt: d("2026-11-18T19:40:45Z"), outboundAt: [d("2026-11-18T17:11:57Z"), d("2026-11-24T15:40:13Z")], laterInboundAt: [], now })).toMatch(/emailed them after it \(2026-11-24\)/);
  });
  it("older than 10 days with no follow-up, or superseded by a newer message", () => {
    expect(handledEarlier({ receivedAt: d("2026-11-19T00:00:00Z"), outboundAt: [], laterInboundAt: [], now })).toMatch(/older than 10 days/);
    expect(handledEarlier({ receivedAt: d("2026-11-28T00:00:00Z"), outboundAt: [], laterInboundAt: [d("2026-11-29T00:00:00Z")], now })).toMatch(/wrote again/);
    expect(handledEarlier({ receivedAt: d("2026-11-28T00:00:00Z"), outboundAt: [d("2026-11-27T00:00:00Z")], laterInboundAt: [d("2026-11-28T00:00:00Z")], now })).toBeNull();
  });
  it("only deliverability/billing/provider incidents are human-only", () => {
    expect(incidentHumanOnly("deliverability")).toBe(true);
    expect(incidentHumanOnly("funnel")).toBe(false);
    expect(incidentHumanOnly("")).toBe(false);
  });
  it("stableJson ignores key order (jsonb)", () => expect(stableJson({ b: 1, a: { d: 2, c: 3 } })).toBe(stableJson({ a: { c: 3, d: 2 }, b: 1 })));
  it("DONE lists only today's current-build actions from each task's newest run", () => {
    const at = d("2026-11-30T21:30:00Z"), old = d("2026-11-30T21:10:00Z");
    const row = (x: Partial<ActionRow>): ActionRow => ({ key: "k", at, build: "b2", tool: "file_code_fix", ok: true, dry: true, blocked: null, args: {}, result: "", runAt: at, ...x });
    const rows = [
      row({ key: "a", at: old, runAt: old, build: "b1" }), // earlier build
      row({ key: "b", at: old, runAt: old }), // superseded by b's newer run
      row({ key: "b", tool: "resolve" }),
      row({ key: "c", blocked: "stale evidence" }),
      row({ key: "d", at: d("2026-11-29T20:00:00Z"), runAt: d("2026-11-29T20:00:00Z") }), // yesterday
      row({ key: "qc:1", tool: "requeue_ad", args: { adId: "x" }, runAt: null }),
      row({ key: "qc:1", tool: "requeue_ad", args: { adId: "x" }, runAt: null }),
    ];
    const latest = new Map([["a", old], ["b", at], ["c", at], ["d", d("2026-11-29T20:00:00Z")]]);
    expect(doneActions(rows, { build: "b2", now, latestRunAt: latest }).map((r) => `${r.key}:${r.tool}`)).toEqual(["b:resolve", "qc:1:requeue_ad"]);
  });
});
