import { describe, expect, it } from "vitest";
import type { CaptainBlock } from "@/lib/captain/contracts";
import { applyCaptainEvent, captainFromAttachments, mergeCaptainBlocks, runningCaptainStep, upsertCaptainStep } from "../captain-thread";
import { applyEvent, applyEvents, ozzyEventFor, type ThreadMessage } from "../thread";

function msg(over: Partial<ThreadMessage> = {}): ThreadMessage {
  return {
    id: "a1", role: "assistant", content: "", status: "queued", createdAt: "2026-12-17T00:00:00Z", uploadIds: [], steps: [], previews: [],
    question: null, renderIds: [], phase: null, phaseLabel: null, error: null, final: false, ...over,
  };
}
const ev = (id: number, type: string, data: Record<string, unknown>, messageId: string | null = "a1") => ({ id: String(id), type, data, messageId });
const notice = (id: string, text: string): CaptainBlock => ({ kind: "notice", id, tone: "info", text });
const work = (status: "queued" | "ready"): CaptainBlock => ({ kind: "work", id: "w1", target: "ads", label: "3 new ads", status });

describe("captain_step upsert", () => {
  it("adds steps in order, updates one by id, and keeps replays as the same array", () => {
    let steps = upsertCaptainStep([], { id: "s1", label: "Reading your Meta results", status: "running" });
    steps = upsertCaptainStep(steps, { id: "s2", label: "Checking your inquiries", status: "running" });
    steps = upsertCaptainStep(steps, { id: "s1", label: "Reading your Meta results", status: "done", detail: "30 days" });
    expect(steps.map((s) => `${s.id}:${s.status}`)).toEqual(["s1:done", "s2:running"]);
    expect(upsertCaptainStep(steps, { id: "s1", label: "Reading your Meta results", status: "done", detail: "30 days" })).toBe(steps);
    expect(runningCaptainStep(steps)?.id).toBe("s2");
  });

  it("folds live events into the message and marks it streaming; a reconnect replay changes nothing", () => {
    const events = [
      ev(1, "captain_step", { id: "s1", label: "Reading your Meta results", status: "running", tool: "meta_performance" }),
      ev(2, "captain_step", { id: "s1", label: "Reading your Meta results", status: "done", tool: "meta_performance" }),
      ev(3, "captain_step", { id: "s2", label: "Matching inquiries to payments", status: "failed", detail: "Stripe isn't connected" }),
      ev(4, "captain_blocks", { blocks: [work("queued"), notice("n1", "Sample")] }),
      ev(5, "captain_blocks", { blocks: [work("ready")] }),
    ];
    const [m] = applyEvents([msg()], events);
    expect(m!.status).toBe("streaming");
    expect(m!.captain!.steps.map((s) => s.status)).toEqual(["done", "failed"]);
    expect(m!.captain!.blocks.map((b) => `${b.id}:${b.kind === "work" ? b.status : "-"}`)).toEqual(["w1:ready", "n1:-"]);
    // Ordered replays (a resync from a snapshot) land on the same state.
    const again = applyEvents([m!], events);
    expect(again[0]!.captain).toStrictEqual(m!.captain);
    expect(applyEvents([m!], [events[1]!])[0]).toBe(m);
  });

  it("drops malformed events without touching the message", () => {
    const list = [msg()];
    expect(applyEvent(list, ev(1, "captain_step", { id: "s1", label: "x", status: "exploded" }))).toBe(list);
    expect(applyEvent(list, ev(2, "captain_blocks", { blocks: [{ kind: "metrics", id: "m", title: "No items", source: "meta", items: [] }] }))).toBe(list);
    expect(applyEvent(list, ev(3, "captain_blocks", { nope: true }))).toBe(list);
  });

  it("mergeCaptainBlocks replaces by id and appends new ones", () => {
    expect(mergeCaptainBlocks([notice("a", "1"), notice("b", "2")], [notice("b", "3"), notice("c", "4")]).map((b) => (b.kind === "notice" ? b.text : ""))).toEqual(["1", "3", "4"]);
  });
});

describe("finished Captain answer (attachment)", () => {
  const attachments = [{ renderId: "r-unrelated" }, { captain: { v: 1, steps: [{ id: "s1", label: "Reading your Meta results", status: "done" }], blocks: [notice("n1", "Sample data")], suggestions: ["Show me the leads"] } }];
  it("reads steps, blocks and suggestions as final", () => {
    const c = captainFromAttachments(attachments);
    expect(c).toMatchObject({ final: true, suggestions: ["Show me the leads"] });
    expect(c!.blocks).toHaveLength(1);
  });
  it("ignores replayed captain events once the answer is final", () => {
    const m = msg({ status: "done", final: true, captain: captainFromAttachments(attachments) });
    const list = [m];
    expect(applyEvent(list, ev(9, "captain_step", { id: "s9", label: "Late", status: "running" }))).toBe(list);
    expect(applyCaptainEvent(m.captain, "captain_blocks", { blocks: [notice("x", "y")] })).toBeNull();
  });
  it("returns null for video replies and junk", () => {
    expect(captainFromAttachments([{ renderId: "r1", label: "A" }])).toBeNull();
    expect(captainFromAttachments(null)).toBeNull();
    expect(captainFromAttachments([{ captain: { v: 2 } }])).toBeNull();
  });
});

describe("video turns are untouched", () => {
  it("a full video turn never gets a captain key", () => {
    const [m] = applyEvents([msg()], [
      ev(1, "status", { phase: "building", label: "Building" }),
      ev(2, "tool", { label: "Scene 1" }),
      ev(3, "render", { renderId: "r1" }),
      ev(4, "done", {}),
    ]);
    expect("captain" in m!).toBe(false);
    expect(m!.renderIds).toEqual(["r1"]);
  });
  it("a reset clears a live Captain fold", () => {
    const [m] = applyEvents([msg()], [ev(1, "captain_step", { id: "s1", label: "Reading", status: "running" }), ev(2, "reset", { label: "Starting again" })]);
    expect(m!.captain).toBeNull();
  });
  it("the mascot says the running step", () => {
    expect(ozzyEventFor(ev(1, "captain_step", { id: "s1", label: "Reading your Meta results", status: "running" }))?.line).toBe("Reading your Meta results");
    expect(ozzyEventFor(ev(2, "captain_step", { id: "s1", label: "Reading your Meta results", status: "done" }))).toBeNull();
  });
});
