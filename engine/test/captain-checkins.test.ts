import { describe, expect, it } from "vitest";
import {
  CAPTAIN_CHECKINS_FLAG, CAPTAIN_FLAG, CaptainTurnPayloadSchema, captainAttachment, type CaptainProposal,
} from "../../src/lib/captain/contracts";
import { captainCheckinTick, QUIET_MS } from "../src/captain/checkins";
import { captainFollowupTick } from "../src/captain/followup";
import { RENEWAL_QUESTIONS } from "../src/captain/prompt";
import { runCaptainTurn } from "../src/captain/turn";
import { call, fakeStore, NOW, reply, scriptedProvider } from "./helpers/captain-fakes";

const DAY = 86_400_000;
const captainReply = [{ captain: { v: 1, steps: [], blocks: [], suggestions: [] } }];

/** A workspace whose owner has an idle Captain chat (sess1 with one Captain reply), both flags on. */
function home(o: { flags?: boolean; periodEnd?: Date | null; nothingToReport?: boolean } = {}) {
  const f = fakeStore();
  const { state } = f;
  state.sessions.get("sess1")!.status = "idle";
  Object.assign(state.messages.get("a1")!, { status: "done", content: "Your ads spent $150.50 this month.", attachments: captainReply });
  // The owner last talked to Captain 3 days ago (weekly check-ins wait for a quiet chat).
  for (const id of ["u1", "a1"]) state.messages.get(id)!.createdAt = new Date(NOW.getTime() - 3 * DAY - (id === "u1" ? 1000 : 0));
  if (o.flags !== false) { state.flags.set(CAPTAIN_FLAG, true); state.flags.set(CAPTAIN_CHECKINS_FLAG, true); }
  if (o.periodEnd !== undefined) state.workspaces.get("ws1")!.currentPeriodEnd = o.periodEnd;
  if (o.nothingToReport) state.meta = { connected: false, needsReconnect: false, reason: "Meta isn't connected" };
  return f;
}
const kinds = (s: ReturnType<typeof fakeStore>["state"]) => s.adsEvents.filter((e) => e.name === "captain_followup").map((e) => e.props as { kind: string; ref: string });
const deps = (store: ReturnType<typeof fakeStore>["store"], provider: ReturnType<typeof scriptedProvider>["provider"]) =>
  ({ store, provider, usage: [], now: () => NOW, signal: new AbortController().signal, jobId: "job-checkin" });

describe("Captain check-ins: scheduler", () => {
  it("does nothing unless both flags are explicitly on", async () => {
    for (const flags of [{}, { [CAPTAIN_FLAG]: true }, { [CAPTAIN_CHECKINS_FLAG]: true }, { [CAPTAIN_FLAG]: true, [CAPTAIN_CHECKINS_FLAG]: false }]) {
      const { store, state } = home({ flags: false });
      for (const [k, v] of Object.entries(flags)) state.flags.set(k, v);
      expect(await captainCheckinTick(store, NOW)).toEqual([]);
      expect(state.jobs).toEqual([]);
      expect(state.sessions.get("sess1")!.status).toBe("idle");
    }
  });

  it("starts one weekly check-in per ISO week, even across ticks, and only with something to report", async () => {
    const { store, state } = home();
    expect(await captainCheckinTick(store, NOW)).toEqual([{ workspaceId: "ws1", kind: "weekly_check", ref: "2026-W51", outcome: "started" }]);
    expect(state.sessions.get("sess1")!.status).toBe("queued");
    // A second tick in the same week (session busy, then idle again after the turn): nothing new.
    await captainCheckinTick(store, new Date(NOW.getTime() + 3_600_000));
    state.sessions.get("sess1")!.status = "idle";
    expect(await captainCheckinTick(store, new Date(NOW.getTime() + 2 * 3_600_000))).toEqual([]);
    expect(state.jobs).toHaveLength(1);
    // The store's lock re-checks too: a racing start of the same week is refused.
    expect(await store.startCheckin({ workspaceId: "ws1", sessionId: "sess1", ownerId: "owner1", kind: "weekly_check", ref: "2026-W51", now: NOW })).toEqual({ started: false, reason: "exists" });
    // Next week: one more.
    const next = await captainCheckinTick(store, new Date(NOW.getTime() + 7 * DAY));
    expect(next).toEqual([{ workspaceId: "ws1", kind: "weekly_check", ref: "2026-W52", outcome: "started" }]);
    expect(kinds(state).map((k) => k.ref)).toEqual(["2026-W51", "2026-W52"]);

    const quiet = home({ nothingToReport: true });
    expect(await captainCheckinTick(quiet.store, NOW)).toEqual([]);
    expect(quiet.state.jobs).toEqual([]);
    // An objective is something to report.
    quiet.state.adsEvents.push({ id: "obj1", name: "captain_objective", workspaceId: "ws1", userId: "owner1", createdAt: NOW,
      props: { title: "More boiler jobs", outcome: "leads", status: "active", setAt: NOW.toISOString(), setByUserId: "owner1", sessionId: "sess1" } });
    expect((await captainCheckinTick(quiet.store, NOW))[0]).toMatchObject({ kind: "weekly_check", outcome: "started" });
  });

  it("waits for a quiet chat before a weekly check-in, but not before a renewal report", async () => {
    const { store, state } = home();
    // The owner just talked to Captain: no "while you were away" report an hour later.
    for (const id of ["u1", "a1"]) state.messages.get(id)!.createdAt = new Date(NOW.getTime() - 3_600_000);
    expect(await captainCheckinTick(store, NOW)).toEqual([]);
    expect(state.jobs).toEqual([]);
    // Still too soon a day later; due once the chat has been quiet for two days.
    expect(await captainCheckinTick(store, new Date(NOW.getTime() + DAY))).toEqual([]);
    expect(await captainCheckinTick(store, new Date(NOW.getTime() - 3_600_000 + QUIET_MS))).toEqual([{ workspaceId: "ws1", kind: "weekly_check", ref: "2026-W51", outcome: "started" }]);

    // A renewal report inside its window doesn't wait for quiet.
    const r = home({ periodEnd: new Date(NOW.getTime() + DAY) });
    for (const id of ["u1", "a1"]) r.state.messages.get(id)!.createdAt = new Date(NOW.getTime() - 3_600_000);
    expect(await captainCheckinTick(r.store, NOW)).toEqual([{ workspaceId: "ws1", kind: "renewal_report", ref: new Date(NOW.getTime() + DAY).toISOString().slice(0, 10), outcome: "started" }]);
  });

  it("starts the renewal report once per billing period inside the 3-day window, not outside it", async () => {
    const end = new Date(NOW.getTime() + 2 * DAY);
    const { store, state } = home({ periodEnd: end, nothingToReport: true });
    expect(await captainCheckinTick(store, NOW)).toEqual([{ workspaceId: "ws1", kind: "renewal_report", ref: "2026-12-19", outcome: "started" }]);
    state.sessions.get("sess1")!.status = "idle";
    expect(await captainCheckinTick(store, new Date(NOW.getTime() + DAY))).toEqual([]);
    expect(kinds(state)).toEqual([expect.objectContaining({ kind: "renewal_report", ref: "2026-12-19" })]);

    // Next period: a new report when its window opens.
    state.workspaces.get("ws1")!.currentPeriodEnd = new Date(end.getTime() + 31 * DAY);
    expect(await captainCheckinTick(store, new Date(end.getTime() + 29 * DAY))).toEqual([{ workspaceId: "ws1", kind: "renewal_report", ref: "2027-01-19", outcome: "started" }]);

    for (const periodEnd of [new Date(NOW.getTime() + 4 * DAY), new Date(NOW.getTime() - DAY), null]) {
      const far = home({ periodEnd, nothingToReport: true });
      expect(await captainCheckinTick(far.store, NOW)).toEqual([]);
    }
    const canceled = home({ periodEnd: end, nothingToReport: true });
    canceled.state.workspaces.get("ws1")!.subscriptionStatus = "canceled";
    expect(await captainCheckinTick(canceled.store, NOW)).toEqual([]);
  });

  it("skips a busy chat and starts on the next tick once it is idle", async () => {
    const { store, state } = home();
    state.sessions.get("sess1")!.status = "working";
    expect(await captainCheckinTick(store, NOW)).toEqual([{ workspaceId: "ws1", kind: "weekly_check", ref: "2026-W51", outcome: "busy" }]);
    expect(state.jobs).toEqual([]);
    expect(kinds(state)).toEqual([]);
    state.sessions.get("sess1")!.status = "idle";
    expect((await captainCheckinTick(store, new Date(NOW.getTime() + 3_600_000)))[0]).toMatchObject({ outcome: "started" });
    expect(state.jobs).toHaveLength(1);
  });

  it("skips workspaces that aren't on a paid plan or are suspended, and chats that aren't Captain's", async () => {
    const trial = home();
    Object.assign(trial.state.workspaces.get("ws1")!, { adsPlan: "trial", subscriptionStatus: "none" });
    expect(await captainCheckinTick(trial.store, NOW)).toEqual([]);

    const lapsed = home();
    lapsed.state.workspaces.get("ws1")!.subscriptionStatus = "canceled";
    expect(await captainCheckinTick(lapsed.store, NOW)).toEqual([]);

    const suspended = home();
    suspended.state.workspaces.get("ws1")!.suspendedAt = NOW;
    expect(await captainCheckinTick(suspended.store, NOW)).toEqual([]);

    const video = home();
    video.state.messages.get("a1")!.attachments = [{ renderId: "r1" }];
    expect(await captainCheckinTick(video.store, NOW)).toEqual([]);

    const archived = home();
    archived.state.sessions.get("sess1")!.archivedAt = NOW;
    expect(await captainCheckinTick(archived.store, NOW)).toEqual([]);
    expect([trial, lapsed, suspended, video, archived].flatMap((x) => x.state.jobs)).toEqual([]);
  });

  it("starts a Captain turn job with followupId and no user message", async () => {
    const { store, state } = home();
    await captainCheckinTick(store, NOW);
    const job = state.jobs[0]!;
    expect(job.type).toBe("ozzy_captain_turn");
    const payload = CaptainTurnPayloadSchema.parse(job.payload);
    expect(payload.followupId).toBe(state.adsEvents.find((e) => e.name === "captain_followup")!.id);
    expect(payload.userMessageId).toBeUndefined();
    expect(payload.userId).toBe("owner1");
    expect(state.messages.get(payload.assistantMessageId)).toMatchObject({ role: "assistant", status: "queued", jobId: job.id });
    // The contract still requires a user message for every other turn.
    expect(CaptainTurnPayloadSchema.safeParse({ sessionId: "s", assistantMessageId: "a", userId: "u" }).success).toBe(false);
    // The follow-up loop never posts a canned message for a check-in.
    expect(await captainFollowupTick(store, NOW)).toEqual([]);
  });
});

describe("Captain check-ins: the turn", () => {
  it("runs a weekly check-in turn with no user message and posts the reply; the session goes back to idle", async () => {
    const { store, state } = home();
    await captainCheckinTick(store, NOW);
    const payload = state.jobs[0]!.payload;
    const p = scriptedProvider([
      { calls: [call("meta_performance", { range: { preset: "last_7d" }, level: "campaign" })] },
      reply("This week you spent $150.50 (measured on Meta) for 10 leads Meta reports. My one recommendation: keep the lead campaign as it is.", ["b1"],
        ["Approve the launch", "Which ad brought the leads?", "Yes, go ahead"]),
    ]);
    const r = await runCaptainTurn(payload, deps(store, p.provider));
    expect(r).toMatchObject({ ok: true, toolCalls: 1 });
    const m = state.messages.get(payload.assistantMessageId as string)!;
    expect(m.status).toBe("done");
    expect(m.content).toContain("$150.50");
    const cap = captainAttachment(m.attachments)!;
    expect(cap.suggestions).toEqual(["Which ad brought the leads?"]);
    expect(state.sessions.get("sess1")!.status).toBe("idle");
    const prompt = p.prompts[0]!.prompt;
    expect(prompt).toContain("This turn is a follow-up you started yourself: Weekly check-in while the owner was away");
    expect(prompt).toContain("if there is nothing worth saying, say so in one line");
    expect(prompt).not.toContain("The owner just said");
    // History is still loaded.
    expect(prompt).toContain("Ozzy: Your ads spent $150.50 this month.");
    expect(prompt).toContain("Owner: How are my ads doing this month?");
  });

  it("gives the renewal report the five questions, in order, with the renewal date", async () => {
    const { store, state } = home({ periodEnd: new Date(NOW.getTime() + 2 * DAY) });
    await captainCheckinTick(store, NOW);
    const p = scriptedProvider([reply("You spent $150.50 (measured). Business it brought: unknown. Keep paying: reduce.")]);
    await runCaptainTurn(state.jobs[0]!.payload, deps(store, p.provider));
    const prompt = p.prompts[0]!.prompt;
    expect(prompt).toContain("Renewal report (their plan renews on 2026-12-19): answer exactly these five questions, in this order, short and honest:");
    let at = -1;
    for (const q of RENEWAL_QUESTIONS) {
      const i = prompt.indexOf(q);
      expect(i).toBeGreaterThan(at);
      at = i;
    }
    expect(prompt).toContain("Should I keep paying (recommend continuing, reducing or stopping, whichever the evidence supports; never oversell)?");
    expect(prompt).toContain("keep Meta-reported, owner-told and payment-verified separate; unknown is unknown");
    expect(state.messages.get(state.jobs[0]!.payload.assistantMessageId as string)!.status).toBe("done");
  });

  it("refuses a turn with no user message unless it is a follow-up", async () => {
    const { store } = home();
    const p = scriptedProvider([reply("x")]);
    await expect(runCaptainTurn({ sessionId: "sess1", assistantMessageId: "a1", userId: "owner1" }, deps(store, p.provider))).rejects.toThrow(/bad ozzy_captain_turn payload/);
  });
});

describe("Captain follow-ups: proposal card details", () => {
  const proposal = (checks: Record<string, unknown>): CaptainProposal => ({
    v: 1, action: "change", sessionId: "sess1", messageId: "a1", createdByUserId: "owner1", createdAt: NOW.toISOString(),
    expiresAt: new Date(NOW.getTime() + DAY).toISOString(), title: "Pause Leads", summary: "Pause the Leads campaign.", consentText: "I agree to pause it.",
    args: { metaCampaignId: "111", change: "pause" }, checks, currency: "USD", adAccountId: "77",
  });
  async function post(checks: Record<string, unknown>) {
    const { store, state } = fakeStore();
    state.sessions.get("sess1")!.status = "idle";
    state.flags.set(CAPTAIN_FLAG, true);
    const pid = await store.addEvent({ workspaceId: "ws1", userId: "owner1", name: "captain_proposal", props: proposal(checks) as unknown as Record<string, unknown> });
    await store.addEvent({ workspaceId: "ws1", userId: "owner1", name: "captain_decision", props: { proposalId: pid, status: "declined", byUserId: "owner1", at: NOW.toISOString(), note: null, receipts: {} } });
    await store.addEvent({ workspaceId: "ws1", userId: null, name: "captain_followup", props: { kind: "proposal_done", sessionId: "sess1", ref: pid, postedMessageId: null, at: NOW.toISOString() } });
    expect(await captainFollowupTick(store, NOW)).toHaveLength(1);
    const block = captainAttachment(state.posted[0]!.attachments)!.blocks[0]!;
    if (block.kind !== "proposal") throw new Error("proposal block");
    return block.details;
  }

  it("uses the owner-facing rows stored in checks.details", async () => {
    expect(await post({ details: [{ label: "Campaign", value: "Leads (#111)" }, { label: "Ad account", value: "Joe's Plumbing" }] }))
      .toEqual([{ label: "Campaign", value: "Leads (#111)" }, { label: "Ad account", value: "Joe's Plumbing" }]);
  });

  it("falls back to the ad account id", async () => {
    expect(await post({})).toEqual([{ label: "Ad account", value: "77" }]);
    expect(await post({ details: "garbage" })).toEqual([{ label: "Ad account", value: "77" }]);
  });

  it("posts the card's own note before what it produced, even when the result was queued first", async () => {
    const { store, state } = fakeStore();
    state.sessions.get("sess1")!.status = "idle";
    state.flags.set(CAPTAIN_FLAG, true);
    store.googleCampaigns = async () => [{ id: "pub1", status: "published", campaignName: "Cedar search" }] as never;
    const pid = await store.addEvent({ workspaceId: "ws1", userId: "owner1", name: "captain_proposal", props: proposal({}) as unknown as Record<string, unknown> });
    await store.addEvent({ workspaceId: "ws1", userId: null, name: "captain_followup", props: { kind: "google_created", sessionId: "sess1", ref: "pub1", postedMessageId: null, at: NOW.toISOString() } });
    await store.addEvent({ workspaceId: "ws1", userId: "owner1", name: "captain_decision", props: { proposalId: pid, status: "executed", byUserId: "owner1", at: NOW.toISOString(), note: "Creating your Google campaign now, paused.", receipts: {} } });
    await store.addEvent({ workspaceId: "ws1", userId: null, name: "captain_followup", props: { kind: "proposal_done", sessionId: "sess1", ref: pid, postedMessageId: null, at: NOW.toISOString() } });
    expect(await captainFollowupTick(store, NOW)).toHaveLength(2);
    expect(state.posted.map((p) => p.content.slice(0, 20))).toEqual(["Creating your Google ", "Your Google campaign "].map((x) => x.slice(0, 20)));
  });
});
