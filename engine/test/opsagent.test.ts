import { describe, expect, it } from "vitest";
import { productFacts } from "../../src/lib/ops/agent/facts";
import type { AgentTask } from "../../src/lib/ops/agent/contract";
import { dueTasks, isDry } from "../src/opsagent/loop";
import { checkedReply, CHECK_RE, SIGNATURE, withSignature } from "../src/opsagent/reply";
import type { AIProvider } from "../src/providers/types";

const usage = { costMicros: 0, latencyMs: 1 };
/** Fake provider: answers verifier/rewrite calls from a queue of JSON objects. */
function fake(queue: unknown[]): AIProvider & { calls: string[] } {
  const calls: string[] = [];
  return {
    name: "codex", calls,
    async text(req: { system: string }) { calls.push(req.system.slice(0, 40)); const json = queue.shift(); return { text: JSON.stringify(json), json, usage }; },
    async image() { throw new Error("no"); },
    async health() { return { ok: true }; },
  } as unknown as AIProvider & { calls: string[] };
}
const facts = productFacts();
const ok = { claims: [{ claim: "Download button on each ad", supportedBy: ["kb.download"], verdict: "supported" }] };

describe("reply pipeline", () => {
  it("passes a grounded reply with one verifier call", async () => {
    const p = fake([ok]);
    const r = await checkedReply(p, "Hi Mike,\n\nOpen your pack from your Komendly dashboard and use the Download button on each ad.", facts, [], []);
    expect(r.ok).toBe(true);
    expect(r.text.endsWith(SIGNATURE)).toBe(true);
    expect(p.calls).toHaveLength(1);
    expect(r.verdicts[0]!.ok).toBe(true);
  });
  it("a supported verdict citing no real fact id counts as unsupported; one rewrite, then verified", async () => {
    const p = fake([
      { claims: [{ claim: "We publish your ads", supportedBy: ["made.up"], verdict: "supported" }] },
      { body: "Hi,\n\nI'll check this and come back to you." },
      { claims: [{ claim: "we will check and come back", supportedBy: ["support.how"], verdict: "supported" }] },
    ]);
    const r = await checkedReply(p, "Hi,\n\nWe publish your ads for you.", facts, [], []);
    expect(r.verdicts[0]!.claims[0]!.verdict).toBe("unsupported");
    expect(r.ok).toBe(true);
    expect(CHECK_RE.test(r.text)).toBe(true);
    expect(p.calls).toHaveLength(3);
  });
  it("lint failure that survives the rewrite blocks the reply", async () => {
    const p = fake([ok, { body: "You will get more leads, guaranteed." }, ok]);
    const r = await checkedReply(p, "You will get more leads.", facts, [], []);
    expect(r.ok).toBe(false);
    expect(r.problems.join(" ")).toMatch(/promise_results/);
  });
  it("signature is added once", () => expect(withSignature("Hi\n\nThanks.\n\nOzzy\nKomendly support").match(/Ozzy/g)).toHaveLength(1));
});

describe("task selection", () => {
  const t = (key: string, severity: "p1" | "p2" | "p3", kind: AgentTask["kind"] = "support"): AgentTask => ({ kind, key, title: key, detail: "", severity, createdBy: "ops-agent", email: null, userId: null, workspaceId: null, refs: {} });
  const now = new Date("2026-11-30T12:00:00Z");
  const at = (h: number) => new Date(now.getTime() - h * 3_600_000);
  it("runs new tasks, re-runs on new evidence or old failures, separates dry from live", () => {
    const tasks = [{ task: t("a", "p3"), at: at(5) }, { task: t("b", "p1", "delivery"), at: at(5) }, { task: t("c", "p3"), at: at(1) }, { task: t("d", "p3"), at: at(10) }, { task: t("e", "p3"), at: at(10) }];
    const runs = [
      { key: "c", dry: true, status: "resolved", at: at(2) }, // new evidence after the run
      { key: "d", dry: true, status: "resolved", at: at(9) }, // done
      { key: "e", dry: true, status: "failed", at: at(8) }, // failed 8h ago: retry
      { key: "a", dry: false, status: "resolved", at: at(1) }, // live run doesn't count in dry mode
    ];
    expect(dueTasks(tasks, runs, true, now).map((x) => x.key)).toEqual(["b", "a", "c", "e"]);
  });
  it("dry by default", () => { expect(isDry({})).toBe(true); expect(isDry({ OPS_AGENT_DRY: "1" })).toBe(true); expect(isDry({ OPS_AGENT_DRY: "0" })).toBe(false); });
});
