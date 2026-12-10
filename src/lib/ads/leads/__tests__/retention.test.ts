import { describe, expect, it } from "vitest";
import { isLeadExpired, leadRetentionCutoff, purgeOldLeads, redactMirroredLeads, PURGED_LEAD_SUMMARY, REDACTED_TEXT, type LeadRetentionDb } from "../retention";

type Lead = { id: string; leadgenId: string; receivedAt: Date; deletedAt: Date | null; name: string | null; email: string | null; phone: string | null; zip: string | null; answers: unknown };
const now = new Date("2026-11-22T12:00:00Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);

type Opp = { id: string; source: string; sourceObjectId: string; occurredAt: Date; stage: string; outcome: string | null; contactName: string | null; contactEmail: string | null; contactPhone: string | null; zip: string | null; service: string | null; message: string | null; details: unknown };
type Att = { id: string; opportunityId: string; state: string; recipient: string | null; payload: unknown; evidence: unknown; error: string | null };
function fakeDb(leads: Lead[], actions: Array<{ dedupeKey?: string; summary: string; kind?: string; evidence?: unknown }>, opps: Opp[] = [], atts: Att[] = []): LeadRetentionDb {
  type W = { receivedAt?: { lt: Date }; deletedAt?: { not: null }; OR?: unknown[]; id?: { in: string[] } };
  const match = (l: Lead, w: W) =>
    (!w.receivedAt || l.receivedAt < w.receivedAt.lt) &&
    (!w.deletedAt || l.deletedAt !== null) &&
    (!w.OR || [l.name, l.email, l.phone, l.zip].some((v) => v !== null)) &&
    (!w.id || w.id.in.includes(l.id));
  return {
    metaLead: {
      findMany: async ({ where, take }) => leads.filter((l) => match(l, where as W)).slice(0, take).map((l) => ({ id: l.id, leadgenId: l.leadgenId })),
      deleteMany: async ({ where }) => {
        const gone = leads.filter((l) => match(l, where as W));
        for (const g of gone) leads.splice(leads.indexOf(g), 1);
        return { count: gone.length };
      },
      updateMany: async ({ where, data }) => {
        const hit = leads.filter((l) => match(l, where as W));
        for (const l of hit) Object.assign(l, data);
        return { count: hit.length };
      },
    },
    marketingAction: {
      updateMany: async ({ where, data }) => {
        const w = where as { dedupeKey?: { in: string[] }; OR?: Array<{ kind?: string; dedupeKey?: { in?: string[]; endsWith?: string }; evidence?: { equals?: string } }> };
        const hit = actions.filter((a) => w.dedupeKey ? w.dedupeKey.in.includes(a.dedupeKey ?? "") : (w.OR ?? []).some((c) =>
          (c.dedupeKey?.in && c.dedupeKey.in.includes(a.dedupeKey ?? "")) ||
          (c.dedupeKey?.endsWith && (a.dedupeKey ?? "").endsWith(c.dedupeKey.endsWith) && a.kind === c.kind) ||
          (c.evidence?.equals && (a.evidence as { opportunityId?: string } | undefined)?.opportunityId === c.evidence.equals)));
        for (const a of hit) Object.assign(a, data);
        return { count: hit.length };
      },
    },
    growthOpportunity: {
      findMany: async ({ where, take }) => {
        const w = where as { source: string; occurredAt?: { lt: Date }; sourceObjectId?: { in: string[] } };
        return opps.filter((o) => o.source === w.source && (!w.occurredAt || o.occurredAt < w.occurredAt.lt) && (!w.sourceObjectId || w.sourceObjectId.in.includes(o.sourceObjectId)) && [o.contactName, o.contactEmail, o.contactPhone, o.zip, o.message, o.service].some((v) => v !== null)).slice(0, take).map((o) => ({ id: o.id, sourceObjectId: o.sourceObjectId }));
      },
      updateMany: async ({ where, data }) => {
        const w = where as { id: { in: string[] } };
        const hit = opps.filter((o) => w.id.in.includes(o.id));
        for (const o of hit) Object.assign(o, data);
        return { count: hit.length };
      },
    },
    growthActionAttempt: {
      findMany: async ({ where }) => atts.filter((a) => (where as { opportunityId: { in: string[] } }).opportunityId.in.includes(a.opportunityId)).map((a) => ({ id: a.id })),
      updateMany: async ({ where, data }) => {
        const w = where as { opportunityId?: { in: string[] }; state?: { in: string[] }; id?: { in: string[] } };
        const hit = atts.filter((a) => (!w.opportunityId || w.opportunityId.in.includes(a.opportunityId)) && (!w.state || w.state.in.includes(a.state)) && (!w.id || w.id.in.includes(a.id)));
        for (const a of hit) Object.assign(a, data);
        return { count: hit.length };
      },
    },
  };
}

const lead = (id: string, age: number, deleted = false): Lead => ({ id, leadgenId: `g${id}`, receivedAt: daysAgo(age), deletedAt: deleted ? daysAgo(1) : null, name: "Jane", email: "j@x.co", phone: null, zip: "94110", answers: [{ label: "ZIP", text: "94110" }] });

describe("lead retention", () => {
  it("cutoff is 180 days", () => {
    expect(leadRetentionCutoff(now).toISOString()).toBe("2026-05-26T12:00:00.000Z");
    expect(isLeadExpired(daysAgo(181), now)).toBe(true);
    expect(isLeadExpired(daysAgo(179), now)).toBe(false);
  });

  it("hard-deletes leads older than 180 days, clears PII of soft-deleted ones, scrubs their activity lines; idempotent", async () => {
    const leads = [lead("old", 200), lead("old2", 181), lead("new", 10), lead("del", 5, true)];
    const actions = [{ dedupeKey: "lead:gold", summary: "New lead: Jane from 94110" }, { dedupeKey: "lead:gdel", summary: "New lead: Jane from 94110" }, { dedupeKey: "lead:gnew", summary: "New lead: Jane from 94110" }];
    const db = fakeDb(leads, actions);
    expect(await purgeOldLeads(now, db, { batch: 1 })).toEqual({ deleted: 2, scrubbed: 1, growthRedacted: 0 });
    expect(leads.map((l) => l.id)).toEqual(["new", "del"]);
    expect(leads[1]).toMatchObject({ name: null, email: null, phone: null, zip: null, answers: [] });
    expect(leads[0]!.name).toBe("Jane");
    expect(actions.map((a) => a.summary)).toEqual([PURGED_LEAD_SUMMARY, PURGED_LEAD_SUMMARY, "New lead: Jane from 94110"]);
    expect(await purgeOldLeads(now, db)).toEqual({ deleted: 0, scrubbed: 0, growthRedacted: 0 });
  });

  const opp = (id: string, age: number, source = "meta_lead"): Opp => ({ id, source, sourceObjectId: `g${id}`, occurredAt: daysAgo(age), stage: "won", outcome: "won", contactName: "Jane", contactEmail: "j@x.co", contactPhone: "555", zip: "94110", service: null, message: "ZIP: 94110", details: { ZIP: "94110" } });
  const att = (id: string, opportunityId: string, state = "sent"): Att => ({ id, opportunityId, state, recipient: "j@x.co", payload: { subject: "Re: x", text: "Hi Jane" }, evidence: { opportunity: { id: opportunityId } }, error: "550 j@x.co" });

  it("redacts mirrored Meta-lead PII on GrowthOpportunity/attempts/activity after 180 days, keeps stage, outcome and counts", async () => {
    const opps = [opp("o1", 200), opp("o2", 10), opp("o3", 300, "web_form")];
    const atts = [att("a1", "o1"), att("a2", "o1", "needs_approval"), att("a3", "o2")];
    const actions = [
      { dedupeKey: "inq_rx:o1", summary: "New inquiry from Jane" }, { dedupeKey: "inq_sent:a1", summary: "Replied to Jane" }, { dedupeKey: "stage:cal:e1:o1", kind: "stage_updated", summary: "Jane booked" },
      { summary: "You marked Jane won", evidence: { opportunityId: "o1" } }, { dedupeKey: "inq_rx:o2", summary: "New inquiry from Jane" },
    ];
    const db = fakeDb([], actions, opps, atts);
    expect(await purgeOldLeads(now, db)).toMatchObject({ growthRedacted: 1 });
    expect(opps[0]).toMatchObject({ contactName: null, contactEmail: null, contactPhone: null, zip: null, message: null, details: {}, stage: "won", outcome: "won" });
    expect(opps[1]!.contactName).toBe("Jane"); // recent: untouched
    expect(opps[2]!.contactName).toBe("Jane"); // other source: its own retention, not a Meta mirror
    expect(atts[0]).toMatchObject({ recipient: null, payload: { subject: REDACTED_TEXT, text: REDACTED_TEXT }, error: null, state: "sent" });
    expect(atts[1]).toMatchObject({ state: "rejected", recipient: null }); // a pending draft can never send blanked
    expect(atts[2]!.recipient).toBe("j@x.co");
    expect(actions.map((a) => a.summary)).toEqual([PURGED_LEAD_SUMMARY, PURGED_LEAD_SUMMARY, PURGED_LEAD_SUMMARY, PURGED_LEAD_SUMMARY, "New inquiry from Jane"]);
    expect(await purgeOldLeads(now, db)).toMatchObject({ growthRedacted: 0 }); // idempotent
  });

  it("the owner deleting a lead redacts its mirror at once (no 180-day wait)", async () => {
    const opps = [opp("o1", 5)];
    const db = fakeDb([], [], opps, []);
    expect(await redactMirroredLeads(["go1"], db)).toBe(1);
    expect(opps[0]).toMatchObject({ contactEmail: null, message: null, stage: "won" });
  });
});
