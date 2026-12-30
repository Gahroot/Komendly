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

import { setMailRouter, createSmtpSender } from "../src/lifecycle/mail";
import { rerouteConfigured } from "../src/opsagent/route";
describe("re-route switch", () => {
  it("only when live and OPS_AGENT_REROUTE=1", () => {
    expect(rerouteConfigured({ OPS_AGENT_REROUTE: "1" })).toBe(false); // dry by default
    expect(rerouteConfigured({ OPS_AGENT_DRY: "0" })).toBe(false);
    expect(rerouteConfigured({ OPS_AGENT_DRY: "0", OPS_AGENT_REROUTE: "1" })).toBe(true);
  });
  it("a router returning null drops the mail before SMTP", async () => {
    setMailRouter(async () => null);
    const send = createSmtpSender({ SMTP_HOST: "127.0.0.1", SMTP_PORT: "1", SMTP_USER: "u", SMTP_PASS: "p" } as NodeJS.ProcessEnv);
    await expect(send({ to: "sold@nolangrout.com", subject: "x", text: "x", html: "", headers: {} })).resolves.toBeUndefined();
    setMailRouter(null);
  });
});

import { qcRefill, SUBSCRIBER_STATUSES } from "../src/opsagent/refill";
describe("qc refill ownership", () => {
  it("skips subscribers (subscriber-success owns them), covers other paying customers, dry writes nothing but the audit row", async () => {
    const created: unknown[] = [];
    const adQueries: unknown[] = [];
    const db = {
      creditLedger: { findMany: async () => [{ workspaceId: "sub" }, { workspaceId: "unlock" }] },
      adsWorkspace: { findMany: async (q: { where: { subscriptionStatus: { in: string[] } } }) => { expect(q.where.subscriptionStatus.in).toEqual([...SUBSCRIBER_STATUSES]); return [{ id: "sub" }]; } },
      ad: { findMany: async (q: { where: { workspaceId: { in: string[] } } }) => { adQueries.push(q.where.workspaceId.in); return [{ id: "a1", kind: "static", runId: "r1", workspaceId: "unlock", status: "failed_qc", qcReport: { checks: [{ name: "x", pass: false, detail: "d" }] }, visualBrief: null, run: { kind: "standard", userId: "u" } }]; } },
      adJob: { count: async () => 0, findMany: async () => [] },
      adAsset: { count: async () => 1, findMany: async () => [] },
      adsEvent: { count: async () => 0, findMany: async () => [], create: async (x: unknown) => { created.push(x); } },
      $transaction: async () => { throw new Error("dry must not write"); },
    };
    const r = await qcRefill(db as never, true, new Date("2026-11-30T21:00:00Z"));
    expect(adQueries).toEqual([["unlock"]]);
    expect(r).toEqual({ requeued: 1, skipped: 0 });
    expect(created).toHaveLength(1);
  });
});
