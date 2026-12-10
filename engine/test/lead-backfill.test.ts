// Lead reconciliation: stores leads the webhook missed, never emails old ones, never emails twice.
import { describe, expect, it } from "vitest";
import type { LeadAlertDeps, LeadOwner, NewLeadRow } from "../../src/lib/ads/leads/alert";
import { backfillLeads, emptyBackfill } from "../../src/lib/ads/leads/backfill";
import { reconcileLeads, type BackfillSource } from "../src/jobs/lead-backfill";

const NOW = new Date("2026-12-10T12:00:00Z");
const owner: LeadOwner = { workspaceId: "w1", userId: "u1", email: "joe@biz.com", businessName: "Roof Co", userToken: "UT", mandate: true };
const iso = (minAgo: number) => new Date(NOW.getTime() - minAgo * 60_000).toISOString();
const lead = (id: string, minAgo: number) => ({ id, created_time: iso(minAgo), ad_id: "9", ad_name: "Roof ad", field_data: [{ name: "full_name", values: ["Jane Doe"] }, { name: "email", values: ["jane@x.com"] }] });

function fakeDeps(preStored: Array<{ leadgenId: string; notifiedAt: Date | null }> = []) {
  const rows = new Map<string, { id: string; notifiedAt: Date | null; row?: NewLeadRow }>(preStored.map((p) => [p.leadgenId, { id: `r-${p.leadgenId}`, notifiedAt: p.notifiedAt }]));
  const sent: string[] = [];
  const teamLeads: string[] = [];
  const deps: LeadAlertDeps = {
    appUrl: "https://app.example", now: () => NOW,
    ownerForChange: async () => owner,
    findLead: async (g) => { const r = rows.get(g); return r ? { id: r.id, notifiedAt: r.notifiedAt, workspaceId: owner.workspaceId, deletedAt: null } : null; },
    storeLead: async (row) => { if (rows.has(row.leadgenId)) return null; const r = { id: `r-${row.leadgenId}`, notifiedAt: null, row }; rows.set(row.leadgenId, r); return { id: r.id, notifiedAt: null, workspaceId: row.workspaceId, deletedAt: null }; },
    claimNotify: async (id) => { const r = [...rows.values()].find((x) => x.id === id)!; if (r.notifiedAt) return false; r.notifiedAt = NOW; return true; },
    releaseNotify: async (id) => { [...rows.values()].find((x) => x.id === id)!.notifiedAt = null; },
    recordTeamLead: async ({ leadgenId }) => { teamLeads.push(leadgenId); },
    optedOut: async () => false,
    getLead: async () => { throw new Error("backfill supplies the lead itself"); },
    unsubscribeUrl: () => "https://app.example/unsub",
    send: async (m) => { sent.push(m.subject); },
  };
  return { deps, rows, sent, teamLeads };
}

function fakeGraph(pages: unknown[][], opts: { status?: number } = {}) {
  const urls: string[] = [];
  const fetch = async (input: string): Promise<Response> => {
    urls.push(input);
    if (opts.status) return new Response(JSON.stringify({ error: { message: "nope" } }), { status: opts.status });
    const u = new URL(input);
    const idx = Number(u.searchParams.get("after") ?? 0);
    const next = idx + 1 < pages.length ? { next: "https://graph.facebook.com/next", cursors: { after: String(idx + 1) } } : undefined;
    return new Response(JSON.stringify({ data: pages[idx] ?? [], paging: next }), { status: 200 });
  };
  return { fetch, urls };
}
const run = (w: ReturnType<typeof fakeDeps>, g: ReturnType<typeof fakeGraph>, over: Partial<Parameters<typeof backfillLeads>[3]> = {}) =>
  backfillLeads(owner, [{ formId: "F1", pageId: "P1" }], w.deps, { now: NOW, graphVersion: "v25.0", fetch: g.fetch, emailsAllowed: true, pageToken: "PT", ...over }, emptyBackfill());

describe("lead backfill", () => {
  it("pages GET {form_id}/leads with the page token and follows cursors", async () => {
    const w = fakeDeps();
    const g = fakeGraph([[lead("L1", 600)], [lead("L2", 700)]]);
    const r = await run(w, g);
    expect(g.urls).toHaveLength(2);
    expect(g.urls[0]).toContain("/v25.0/F1/leads?");
    expect(g.urls[0]).toContain("access_token=PT");
    expect(r).toMatchObject({ forms: 1, seen: 2, stored: 2 });
  });
  it("old missed leads are stored and marked notified WITHOUT an email; recent ones are emailed once", async () => {
    const w = fakeDeps();
    const r = await run(w, fakeGraph([[lead("old", 60 * 24 * 3), lead("new", 20)]]));
    expect(r).toMatchObject({ stored: 2, silent: 1, emailed: 1 });
    expect(w.sent).toHaveLength(1);
    expect(w.rows.get("old")!.notifiedAt).not.toBeNull(); // marked: no later sender can email it
    expect(w.rows.get("new")!.notifiedAt).not.toBeNull();
    expect(w.rows.get("old")!.row).toMatchObject({ workspaceId: "w1", formId: "F1", pageId: "P1", email: "jane@x.com", name: "Jane Doe" });
  });
  it("dedupes: leads already stored (webhook got them) are skipped and never re-emailed; a second run does nothing", async () => {
    const w = fakeDeps([{ leadgenId: "L1", notifiedAt: new Date("2026-12-10T11:50:00Z") }]);
    const g = fakeGraph([[lead("L1", 15), lead("L2", 600)]]);
    const a = await run(w, g);
    expect(a).toMatchObject({ stored: 1, skipped: 1, emailed: 0 });
    const b = await run(w, fakeGraph([[lead("L1", 15), lead("L2", 600)]]));
    expect(b).toMatchObject({ stored: 0, skipped: 2, emailed: 0 });
    expect(w.sent).toHaveLength(0);
    expect(w.rows.size).toBe(2);
  });
  it("a recent lead stored by the webhook whose email failed (notifiedAt null) is emailed once by the backfill", async () => {
    const w = fakeDeps([{ leadgenId: "L1", notifiedAt: null }]);
    const r = await run(w, fakeGraph([[lead("L1", 30)]]));
    expect(r.emailed).toBe(1);
    await run(w, fakeGraph([[lead("L1", 30)]]));
    expect(w.sent).toHaveLength(1);
  });
  it("sys_lead_alerts off: stores everything, emails nothing, and leaves recent leads unmarked", async () => {
    const w = fakeDeps();
    const r = await run(w, fakeGraph([[lead("new", 10), lead("old", 5000)]]), { emailsAllowed: false });
    expect(r).toMatchObject({ stored: 2, emailed: 0, silent: 1 });
    expect(w.sent).toHaveLength(0);
    expect(w.rows.get("new")!.notifiedAt).toBeNull();
  });
  it("records team activity for backfilled leads; a Graph error is collected, not thrown", async () => {
    const w = fakeDeps();
    await run(w, fakeGraph([[lead("L9", 900)]]));
    expect(w.teamLeads).toEqual(["L9"]);
    const bad = await run(fakeDeps(), fakeGraph([], { status: 400 }));
    expect(bad.errors[0]).toMatch(/meta_400/);
    expect(bad.forms).toBe(0);
  });
  it("opted-out owners get no email but the lead is stored", async () => {
    const w = fakeDeps();
    w.deps.optedOut = async () => true;
    const r = await run(w, fakeGraph([[lead("new", 5)]]));
    expect(r).toMatchObject({ stored: 1, emailed: 0 });
    expect(w.sent).toHaveLength(0);
  });
  it("one owner's failure doesn't stop the others (engine reconcile)", async () => {
    const w = fakeDeps();
    const src: BackfillSource = { targets: async () => [
      async () => { throw new Error("Meta connection expired"); },
      async () => ({ owner, forms: [{ formId: "F1", pageId: "P1" }], pageToken: "PT" }),
      async () => null,
    ] };
    const r = await reconcileLeads(src, w.deps, { now: NOW, fetch: fakeGraph([[lead("L1", 900)]]).fetch, emailsAllowed: true });
    expect(r).toMatchObject({ owners: 1, stored: 1 });
    expect(r.errors[0]).toMatch(/expired/);
  });
});
