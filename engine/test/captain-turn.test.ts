import { describe, expect, it } from "vitest";
import { CAPTAIN_MAX_TOOL_CALLS, captainAttachment } from "../../src/lib/captain/contracts";
import { NUMBERS_FALLBACK, REFUSALS, runCaptainTurn } from "../src/captain/turn";
import { call, fakeStore, NOW, reply, scriptedProvider } from "./helpers/captain-fakes";

const payload = { sessionId: "sess1", userMessageId: "u1", assistantMessageId: "a1", userId: "owner1" };
const deps = (store: ReturnType<typeof fakeStore>["store"], provider: ReturnType<typeof scriptedProvider>["provider"]) =>
  ({ store, provider, usage: [], now: () => NOW, signal: new AbortController().signal, jobId: "job1" });
const types = (s: ReturnType<typeof fakeStore>["state"]) => s.studioEvents.map((e) => e.type);

describe("Captain turn", () => {
  it("answers a read question from the Meta report with evidence-labelled cards", async () => {
    const { store, state } = fakeStore();
    const p = scriptedProvider([
      { progress: "Reading Meta", calls: [call("meta_performance", { range: { preset: "this_month" }, level: "campaign" })] },
      reply("This month you spent $150.50: $100.50 on lead campaigns for 10 leads (Meta's count), and $50 on sales for 4 purchases Meta reports (not verified payments).", ["b1", "b2"], ["Which ad brought the leads?"]),
    ]);
    const r = await runCaptainTurn(payload, deps(store, p.provider));
    expect(r).toMatchObject({ ok: true, toolCalls: 1 });
    const m = state.messages.get("a1")!;
    expect(m.status).toBe("done");
    expect(m.content).toContain("$150.50");
    const cap = captainAttachment(m.attachments)!;
    expect(cap.blocks.map((b) => b.kind)).toEqual(["metrics", "table"]);
    const metrics = cap.blocks[0]!;
    if (metrics.kind !== "metrics") throw new Error("metrics first");
    expect(metrics.items.find((i) => i.label === "Spend")).toMatchObject({ value: "$150.50", evidence: "measured" });
    expect(metrics.items.find((i) => i.label.startsWith("Leads"))).toMatchObject({ value: "10", evidence: "reported" });
    expect(metrics.items.find((i) => i.label.startsWith("Purchases"))).toMatchObject({ value: "4", evidence: "reported" });
    expect(cap.steps).toEqual([expect.objectContaining({ tool: "meta_performance", label: "Reading your Meta results", status: "done" })]);
    expect(cap.suggestions).toEqual(["Which ad brought the leads?"]);
    // The model saw the tool result (with the evidence wording) in its second prompt.
    expect(p.prompts[1]!.prompt).toMatch(/Meta-reported purchases are not verified payments/);
    expect(p.prompts[0]!.jsonSchema).toBeTruthy();
    expect(types(state)).toEqual(["captain_step", "captain_step", "captain_blocks", "done"]);
    expect(state.sessions.get("sess1")!.status).toBe("idle");
  });

  it("feeds invalid tool arguments back to the model instead of crashing", async () => {
    const { store, state } = fakeStore();
    const p = scriptedProvider([
      { calls: [call("meta_performance", { range: { preset: "forever" }, level: "campaign" }), { tool: "leads", argsJson: "{not json" }] },
      reply("I couldn't read that range. Which dates do you mean?"),
    ]);
    await runCaptainTurn(payload, deps(store, p.provider));
    expect(p.prompts[1]!.prompt).toMatch(/\[meta_performance\] ERROR: invalid arguments: range/);
    expect(p.prompts[1]!.prompt).toMatch(/\[leads\] ERROR: argsJson is not valid JSON/);
    const cap = captainAttachment(state.messages.get("a1")!.attachments)!;
    expect(cap.steps.map((s) => s.status)).toEqual(["failed", "failed"]);
    expect(state.messages.get("a1")!.status).toBe("done");
  });

  it("stops running tools at the per-turn cap", async () => {
    const { store, state } = fakeStore();
    const six = Array.from({ length: 6 }, () => call("business_memory"));
    const p = scriptedProvider([{ calls: six }, { calls: six }, { calls: six }, { calls: six }, reply("Here's what I know.")]);
    const r = await runCaptainTurn(payload, deps(store, p.provider)) as { toolCalls: number };
    expect(r.toolCalls).toBe(CAPTAIN_MAX_TOOL_CALLS);
    expect(p.prompts.some((x) => /tool limit for this turn/.test(x.prompt))).toBe(true);
    expect(state.messages.get("a1")!.content).toBe("Here's what I know.");
  });

  it("runs one correction round for unsupported numbers, then falls back without them", async () => {
    const { store, state } = fakeStore();
    const p = scriptedProvider([
      { calls: [call("meta_performance", { range: { preset: "this_month" }, level: "account" })] },
      reply("You spent $150.50. You'll get 37 leads next week."),
      reply("You spent $150.50. Expect 42 more leads."),
    ]);
    await runCaptainTurn(payload, deps(store, p.provider));
    expect(p.prompts[2]!.prompt).toMatch(/not in any tool result.*37/);
    const m = state.messages.get("a1")!;
    expect(m.content).toBe("You spent $150.50.");
    const cap = captainAttachment(m.attachments)!;
    expect(cap.steps.at(-1)).toMatchObject({ label: "Double-checking the numbers", status: "done" });

    const second = fakeStore();
    const q = scriptedProvider([reply("You'll get 99 leads."), reply("Still 99 leads.")]);
    await runCaptainTurn(payload, deps(second.store, q.provider));
    expect(second.state.messages.get("a1")!.content).toBe(NUMBERS_FALLBACK);
  });

  it("a restarted job resets progress and never posts twice", async () => {
    const { store, state } = fakeStore();
    state.messages.get("a1")!.status = "streaming";
    state.studioEvents.push({ sessionId: "sess1", messageId: "a1", type: "captain_step", data: { id: "s1", label: "x", status: "running" } });
    const p = scriptedProvider([reply("Hello again.")]);
    await runCaptainTurn(payload, deps(store, p.provider));
    expect(types(state)).toEqual(["captain_step", "reset", "done"]);
    expect(state.messages.get("a1")!.content).toBe("Hello again.");
    // The job runs once more after the reply was written: nothing new.
    const again = scriptedProvider([reply("Duplicate!")]);
    expect(await runCaptainTurn(payload, deps(store, again.provider))).toEqual({ skipped: "done" });
    expect(again.calls()).toBe(0);
    expect(state.messages.get("a1")!.content).toBe("Hello again.");
    expect(types(state).filter((t) => t === "done")).toHaveLength(1);
  });

  it("refuses anyone but the workspace owner, and archived chats, with the session left idle", async () => {
    const { store, state } = fakeStore();
    const p = scriptedProvider([reply("should not run")]);
    expect(await runCaptainTurn({ ...payload, userId: "member9" }, deps(store, p.provider))).toEqual({ refused: "not_owner" });
    expect(p.calls()).toBe(0);
    expect(state.messages.get("a1")).toMatchObject({ status: "error", content: REFUSALS.not_owner });
    expect(state.sessions.get("sess1")!.status).toBe("idle");
    expect(types(state)).toEqual(["error", "done"]);

    const b = fakeStore();
    b.state.sessions.get("sess1")!.archivedAt = NOW;
    expect(await runCaptainTurn(payload, deps(b.store, p.provider))).toEqual({ refused: "archived" });
  });

  it("closes the reply with a friendly error when the model call throws", async () => {
    const { store, state } = fakeStore();
    const p = scriptedProvider([() => { throw new Error("provider down"); }]);
    const r = await runCaptainTurn(payload, deps(store, p.provider));
    expect(r).toMatchObject({ failed: expect.stringContaining("provider down") });
    expect(state.messages.get("a1")).toMatchObject({ status: "error", content: REFUSALS.error });
    expect(state.sessions.get("sess1")!.status).toBe("idle");
  });

  it("recovers fenced and trailing-comma JSON text responses without wasting a step", async () => {
    const { store, state } = fakeStore();
    let calls = 0;
    const provider = {
      name: "fake",
      text: async () => {
        calls++;
        return {
          text: "Sure!\n```json\n{\"progress\":\"Done\",\"calls\":[],\"reply\":{\"text\":\"Everything looks quiet today.\",\"attach\":[],\"suggestions\":[],},}\n```",
          json: undefined,
          usage: { costMicros: 0, latencyMs: 1 },
        };
      },
      image: async () => { throw new Error("no images"); },
      health: async () => ({ ok: true }),
    };
    const r = await runCaptainTurn(payload, deps(store, provider as never));
    expect(r).toMatchObject({ ok: true, toolCalls: 0 });
    expect(calls).toBe(1);
    expect(state.messages.get("a1")).toMatchObject({ status: "done", content: "Everything looks quiet today." });
  });

  it("runs consecutive read-only tool calls concurrently while keeping deterministic block IDs and order", async () => {
    const { store, state } = fakeStore();
    const order: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((res) => { releaseFirst = res; });
    const origDelegations = store.delegations.bind(store);
    const origCreative = store.creative.bind(store);
    store.delegations = async (...args) => {
      order.push("delegations:start");
      await firstGate;
      order.push("delegations:end");
      return origDelegations(...args);
    };
    store.creative = async (...args) => {
      order.push("creative:start");
      releaseFirst();
      return origCreative(...args);
    };
    const p = scriptedProvider([
      { calls: [call("account_status"), call("my_creative", { limit: 4, sinceDays: 30 })] },
      reply("Checked both.", ["b1"]),
    ]);
    const r = await runCaptainTurn(payload, deps(store, p.provider));
    expect(r).toMatchObject({ ok: true, toolCalls: 2 });
    expect(order.indexOf("creative:start")).toBeLessThan(order.indexOf("delegations:end"));
    expect(p.prompts[1]!.prompt.indexOf("[account_status]")).toBeLessThan(p.prompts[1]!.prompt.indexOf("[my_creative]"));
    const cap = captainAttachment(state.messages.get("a1")!.attachments)!;
    expect(cap.steps.map((s) => `${s.tool}:${s.status}`)).toEqual(["account_status:done", "my_creative:done"]);
  });
});
