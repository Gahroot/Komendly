import { describe, expect, it } from "vitest";
import { applyEvent, applyEvents, mergeServerThread, messageKey, type ThreadEvent, type ThreadMessage } from "../thread";

const msg = (id: string, role: "user" | "assistant", over: Partial<ThreadMessage> = {}): ThreadMessage => ({
  id, role, content: "", status: role === "user" ? "done" : "queued", createdAt: "2026-12-21T10:00:00.000Z", uploadIds: [], steps: [], previews: [],
  question: null, renderIds: [], phase: null, phaseLabel: null, error: null, final: false, ...over,
});
let seq = 100;
const ev = (messageId: string, type: string, data: Record<string, unknown> = {}): ThreadEvent => ({ id: String(seq++), messageId, type, data });
const step = (id: string, status: string) => ({ id, label: `Step ${id}`, status, tool: "leads" });

describe("stream events", () => {
  it("done carrying the finished message shows answer, cards and suggestions at once (no refetch)", () => {
    const thread = [msg("u1", "user", { content: "How are my ads?" }), msg("a1", "assistant")];
    const live = applyEvents(thread, [ev("a1", "captain_step", step("s1", "running")), ev("a1", "captain_step", step("s1", "done"))]);
    expect(live[1]!.status).toBe("streaming");
    const final = { ...msg("a1", "assistant"), status: "done", content: "You got **8 inquiries**.", final: true,
      captain: { steps: [step("s1", "done")], blocks: [], suggestions: ["Show me them"], final: true } };
    const done = applyEvent(live, ev("a1", "done", { messageId: "a1", final }));
    expect(done[1]).toMatchObject({ status: "done", content: "You got **8 inquiries**.", final: true });
    expect(done[1]!.captain?.suggestions).toEqual(["Show me them"]);
    expect(done[0]).toBe(thread[0]); // other rows keep identity (memoized rows don't re-render)
  });

  it("error carrying the finished message keeps the error status and shows its text", () => {
    const thread = [msg("a1", "assistant", { status: "streaming" })];
    const out = applyEvents(thread, [
      ev("a1", "error", { message: "Sorry", final: { ...msg("a1", "assistant"), status: "error", content: "Sorry, something went wrong.", final: true } }),
      ev("a1", "done", { messageId: "a1" }),
    ]);
    expect(out[0]).toMatchObject({ status: "error", content: "Sorry, something went wrong.", final: true });
  });

  it("old done events without `final` still just mark the message done", () => {
    const out = applyEvent([msg("a1", "assistant", { status: "streaming", content: "hi" })], ev("a1", "done", {}));
    expect(out[0]).toMatchObject({ status: "done", content: "hi" });
  });

  it("a replayed tail after a reconnect (?after= older cursor) does not duplicate steps or text", () => {
    const events = [ev("a1", "captain_step", step("s1", "running")), ev("a1", "captain_step", step("s1", "done")), ev("a1", "captain_step", step("s2", "running"))];
    const once = applyEvents([msg("a1", "assistant")], events);
    const twice = applyEvents(once, events.slice(1));
    expect(twice[0]!.captain?.steps.map((s) => `${s.id}:${s.status}`)).toEqual(["s1:done", "s2:running"]);
  });
});

describe("mergeServerThread", () => {
  it("keeps unchanged rows as the same object and the client key across the optimistic -> server swap", () => {
    const u = msg("u1", "user", { content: "hi", clientKey: "tmp-u-1" });
    const a = msg("a1", "assistant", { clientKey: "tmp-a-1" });
    const local = [msg("u0", "user", { content: "old" }), u, a];
    const server = [msg("u0", "user", { content: "old" }), msg("u1", "user", { content: "hi" }), msg("a1", "assistant", { status: "streaming" })];
    const out = mergeServerThread(local, server);
    expect(out[0]).toBe(local[0]);
    expect(out[1]).toBe(u);
    expect(messageKey(out[2]!)).toBe("tmp-a-1");
    expect(out[2]!.status).toBe("streaming");
  });

  it("never drops optimistic rows of a send the server has not stored yet (the blank-reply bug)", () => {
    const local = [msg("u0", "user", { content: "old" }), msg("tmp-u-9", "user", { content: "new question" }), msg("tmp-a-9", "assistant")];
    const out = mergeServerThread(local, [msg("u0", "user", { content: "old" })]);
    expect(out.map((m) => m.id)).toEqual(["u0", "tmp-u-9", "tmp-a-9"]);
  });

  it("returns the same array when the server has nothing new", () => {
    const local = [msg("u0", "user", { content: "old" }), msg("a0", "assistant", { status: "done", content: "x", final: true })];
    const same = mergeServerThread(local, local.map((m) => ({ ...m })));
    expect(same).toBe(local);
  });

  it("treats absent and undefined optional keys as equal while detecting nested changes", () => {
    const local = [msg("a0", "assistant", { status: "done", content: "x", final: true, live: undefined, steps: [{ label: "Check" }] })];
    const same = mergeServerThread(local, [msg("a0", "assistant", { status: "done", content: "x", final: true, steps: [{ label: "Check" }] })]);
    expect(same).toBe(local);
    const changed = mergeServerThread(local, [msg("a0", "assistant", { status: "done", content: "x", final: true, steps: [{ label: "Done" }] })]);
    expect(changed).not.toBe(local);
    expect(changed[0]?.steps[0]?.label).toBe("Done");
  });
});
