// Delegated external Meta campaigns: the team operates ONLY campaigns with an active MarketingDelegation row, inside the
// owner's monthly limit and daily ceiling, never raises anything, fails closed when spend can't be verified, and honours
// keepRunningOnCancel. A fake Graph records every write so "never touched" is asserted on the wire.
import { describe, expect, it } from "vitest";
import { teamOpsTick, teamPause, type ActionInput, type MandatePatch, type TeamMandate, type TeamStore } from "../src/jobs/team-ops";
import { Fence, type DelegationPatch, type TeamDelegation } from "../src/jobs/team-delegation";
import { dayKey } from "../../src/lib/ads/team/contracts";

const NOW = new Date("2026-11-22T17:00:00Z");
const TODAY = dayKey(NOW, "America/New_York");

type Call = { method: string; path: string; params: Record<string, unknown> };
interface Camp { status: string; name: string; objective: string; account: string; daily?: number; spend: number; spendRows?: "normal" | "empty" | "junk"; dailyRows?: Array<{ day: string; spend: number }> }
class FakeMeta {
  calls: Call[] = [];
  currency = "USD";
  campaigns = new Map<string, Camp>();
  adsets: Array<{ id: string; campaign_id: string; daily_budget: number; status: string }> = [];
  ads: Array<{ id: string; campaign_id: string; adset_id: string; status: string; name: string }> = [];
  failPost: ((c: Call) => boolean) | null = null;
  failInsights = false;
  writes = () => this.calls.filter((c) => c.method === "POST");
  wroteTo = (id: string) => this.writes().filter((c) => c.path === id);
  paused = (id: string) => this.wroteTo(id).some((c) => c.params.status === "PAUSED");
  activated = (id: string) => this.wroteTo(id).some((c) => c.params.status === "ACTIVE");
  budgetWrites = (id: string) => this.wroteTo(id).filter((c) => c.params.daily_budget !== undefined).map((c) => Number(c.params.daily_budget));
  fetch = async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const u = new URL(String(input));
    const method = init?.method ?? "GET";
    const raw = method === "POST" ? new URLSearchParams(String(init?.body)) : u.searchParams;
    const params: Record<string, unknown> = {};
    for (const [k, v] of raw) { try { params[k] = /^[\[{]/.test(v) ? JSON.parse(v) : v; } catch { params[k] = v; } }
    const c: Call = { method, path: u.pathname.replace(/^\/v[\d.]+\/?/, ""), params };
    this.calls.push(c);
    if (method === "POST" && this.failPost?.(c)) return new Response(JSON.stringify({ error: { message: "Service temporarily unavailable", code: 2 } }), { status: 500 });
    if (method === "GET" && this.failInsights && c.path.endsWith("insights")) return new Response(JSON.stringify({ error: { message: "Please reduce the amount of data", code: 1 } }), { status: 500 });
    return new Response(JSON.stringify(this.route(c)), { status: 200 });
  };
  route(c: Call): unknown {
    const p = c.path;
    if (c.method === "POST") {
      const camp = this.campaigns.get(p);
      if (camp && typeof c.params.status === "string") camp.status = c.params.status;
      if (camp && c.params.daily_budget) camp.daily = Number(c.params.daily_budget);
      const set = this.adsets.find((s) => s.id === p);
      if (set && c.params.daily_budget) set.daily_budget = Number(c.params.daily_budget);
      const ad = this.ads.find((a) => a.id === p);
      if (ad && typeof c.params.status === "string") ad.status = c.params.status;
      return { success: true };
    }
    if (p === "act_1") return { name: "Acct", timezone_name: "America/New_York", currency: this.currency, account_status: 1, funding_source: "card" };
    if (p === "act_1/insights") {
      const level = String(c.params.level);
      if (level === "campaign") {
        const ids = ((c.params.filtering as Array<{ value: string[] }> | undefined)?.[0]?.value) ?? [...this.campaigns.keys()];
        return { data: ids.flatMap((id) => (this.campaigns.get(id)?.dailyRows ?? []).map((r) => ({ campaign_id: id, campaign_name: id, spend: (r.spend / 100).toFixed(2), date_start: r.day, impressions: "100", inline_link_clicks: "3" }))) };
      }
      return { data: [] }; // ad level: nothing to optimize
    }
    const [id, edge] = p.split("/");
    const camp = this.campaigns.get(id!);
    if (edge === "adsets") return { data: this.adsets.filter((a) => a.campaign_id === id).map((a) => ({ ...a, daily_budget: String(a.daily_budget) })) };
    if (edge === "ads") return { data: this.ads.filter((a) => a.campaign_id === id).map((a) => ({ id: a.id, name: a.name, adset_id: a.adset_id, campaign_id: a.campaign_id, status: a.status, effective_status: a.status })) };
    if (edge === "insights") {
      if (camp?.spendRows === "empty") return { data: [] };
      if (camp?.spendRows === "junk") return { data: [{ impressions: "5" }] };
      return { data: [{ spend: ((camp?.spend ?? 0) / 100).toFixed(2) }] };
    }
    if (camp) return { id, name: camp.name, status: camp.status, effective_status: camp.status, objective: camp.objective, account_id: camp.account, daily_budget: camp.daily ? String(camp.daily) : undefined, spend_cap: undefined };
    return {};
  }
}

const mandate = (over: Partial<TeamMandate> = {}): TeamMandate => ({
  id: "m1", workspaceId: "w1", status: "active", state: "live", stateReason: null, monthlyLimitMinor: 60000, currency: "USD", zips: ["94110"], privacyUrl: null, adAccountId: "act_1", pageId: "555",
  authorizedAt: new Date("2026-11-01T00:00:00Z"), leadFormId: "1999", campaignId: "2001", spendBeforeMonthMinor: 0, capMonth: "2026-11", spendCapMinor: 60000, launchedAt: new Date("2026-11-01T00:00:00Z"),
  lastCheckedAt: null, lastAnalyzedOn: TODAY, lastLifetimeSpendMinor: null, workspace: { ownerId: "u1", adsPlan: "autopilot", subscriptionStatus: "active", suspendedAt: null }, ...over,
});
const deleg = (over: Partial<TeamDelegation> = {}): TeamDelegation => ({
  id: "d1", workspaceId: "w1", adAccountId: "act_1", metaCampaignId: "3001", campaignName: "Spring promo", status: "active", state: "running", stateReason: null, consentedAt: new Date("2026-11-10T00:00:00Z"),
  dailyBudgetCeilingMinor: 2000, keepRunningOnCancel: false, revokedAt: null, lastAnalyzedOn: TODAY, lastSpendMinor: null, lastSpendMonth: null, ...over,
});

function world(o: { m?: TeamMandate; dels?: TeamDelegation[]; kill?: boolean; sub?: boolean } = {}) {
  const m = o.m ?? mandate();
  const dels = o.dels ?? [deleg()];
  const meta = new FakeMeta();
  meta.campaigns.set("2001", { status: "ACTIVE", name: "Komendly", objective: "OUTCOME_LEADS", account: "1", daily: 1800, spend: 5000 });
  meta.campaigns.set("3001", { status: "ACTIVE", name: "Spring promo", objective: "OUTCOME_LEADS", account: "1", daily: 2000, spend: 9000, dailyRows: [{ day: "2026-11-12", spend: 3000 }, { day: "2026-11-20", spend: 2000 }] });
  meta.campaigns.set("3002", { status: "ACTIVE", name: "Not delegated", objective: "OUTCOME_TRAFFIC", account: "1", daily: 9900, spend: 99999, dailyRows: [{ day: "2026-11-20", spend: 90000 }] });
  meta.adsets.push({ id: "3101", campaign_id: "3001", daily_budget: 2000, status: "ACTIVE" }, { id: "3201", campaign_id: "3002", daily_budget: 9900, status: "ACTIVE" });
  meta.ads.push({ id: "3301", campaign_id: "3001", adset_id: "3101", status: "ACTIVE", name: "ad a" }, { id: "3302", campaign_id: "3002", adset_id: "3201", status: "ACTIVE", name: "other" });
  const actions = new Map<string, ActionInput>();
  const patches: MandatePatch[] = [];
  const dpatches: Array<[string, DelegationPatch]> = [];
  const store: TeamStore = {
    killSwitch: async () => !!o.kill,
    mandates: async () => [m],
    mandate: async () => m,
    token: async () => ({ mode: "graph", accessToken: "USER" }),
    brand: async () => ({ name: "Roof Co", website: "https://roof.example", niche: "roofers", screenText: "Roof Co" }),
    readyAds: async () => [],
    media: async () => ({ kind: "image", bytes: new Uint8Array([1]), mime: "image/png", filename: "x" }),
    updateMandate: async (_id, p) => { patches.push(p); Object.assign(m, p); },
    action: async (a) => { if (actions.has(a.dedupeKey)) return false; actions.set(a.dedupeKey, a); return true; },
    lastActionAt: async () => null,
    event: async () => undefined,
    publishRows: async () => [],
    recordPublish: async () => undefined,
    upsertPerf: async () => undefined,
    requestDrop: async () => true,
    delegations: async () => dels.filter((d) => d.status === "active" || d.status === "revoking"),
    updateDelegation: async (id, p) => { dpatches.push([id, p]); Object.assign(dels.find((d) => d.id === id)!, p); },
  };
  let t = 0;
  const deps = () => ({ store, fetch: meta.fetch, now: () => new Date(NOW.getTime() + t++ * 60_000), graphVersion: "v25.0", appUrl: "https://app.example" });
  return { m, dels, meta, store, actions, patches, dpatches, deps, tick: () => teamOpsTick(deps()), pause: (reason: string) => teamPause({ ...deps(), db: {} as never }, "w1", reason, `job-${reason}`), kinds: () => [...actions.values()].map((a) => a.kind) };
}
const undelegatedTouched = (meta: FakeMeta) => meta.writes().filter((c) => ["3002", "3201", "3302"].includes(c.path));

describe("delegated-only operation", () => {
  it("operates the delegated campaign and never writes to an undelegated one in the same account", async () => {
    const w = world();
    w.meta.campaigns.get("3001")!.daily = 5000;
    w.meta.adsets[0]!.daily_budget = 5000;
    const r = await w.tick();
    expect(r.errors).toBe(0);
    expect(undelegatedTouched(w.meta)).toEqual([]);
    for (const c of w.meta.writes()) expect(["3001", "3101", "2001", "3301"]).toContain(c.path); // only the delegated tree + the Komendly campaign
    expect(w.meta.calls.some((c) => c.path === "3002" || c.path.startsWith("3002/") || c.path.startsWith("3201/"))).toBe(false); // not even read
  });
  it("with no delegation row it does not read or write any external campaign", async () => {
    const w = world({ dels: [] });
    await w.tick();
    expect(w.meta.calls.some((c) => c.path.startsWith("30"))).toBe(false);
  });
  it("a revoked / ended delegation is no longer operated", async () => {
    const w = world({ dels: [deleg({ status: "revoked", revokedAt: NOW })] });
    w.meta.campaigns.get("3001")!.daily = 9000;
    await w.tick();
    expect(w.meta.calls.some((c) => c.path.startsWith("30"))).toBe(false);
  });
  it("the Fence refuses any id outside the delegated campaign", () => {
    const f = new Fence("3001");
    f.add("3101");
    expect(() => f.allow("3001")).not.toThrow();
    expect(() => f.allow("3101")).not.toThrow();
    expect(() => f.allow("3002")).toThrow(/refused/);
  });
  it("a campaign that belongs to another ad account is blocked, not touched", async () => {
    const w = world();
    w.meta.campaigns.get("3001")!.account = "999";
    await w.tick();
    expect(w.meta.writes().filter((c) => c.path.startsWith("3"))).toEqual([]);
    expect(w.dels[0]!.state).toBe("blocked");
  });
});

describe("owner's ceiling and monthly limit", () => {
  it("lowers a budget above the owner's ceiling, and never raises one below it", async () => {
    const w = world();
    w.meta.campaigns.get("3001")!.daily = 5000;
    w.meta.adsets[0]!.daily_budget = 5000;
    await w.tick();
    expect(w.meta.budgetWrites("3001").every((b) => b <= 2000)).toBe(true);
    expect(w.meta.budgetWrites("3101").every((b) => b <= 2000)).toBe(true);
    expect(w.meta.budgetWrites("3001").length + w.meta.budgetWrites("3101").length).toBeGreaterThan(0);

    const low = world();
    low.meta.campaigns.get("3001")!.daily = 500;
    low.meta.adsets[0]!.daily_budget = 500;
    await low.tick();
    expect(low.meta.budgetWrites("3001")).toEqual([]);
    expect(low.meta.budgetWrites("3101")).toEqual([]);
  });
  it("the ceiling can't exceed what the mandate's monthly limit allows per day", async () => {
    const w = world({ dels: [deleg({ dailyBudgetCeilingMinor: 900000 })] });
    w.meta.campaigns.get("3001")!.daily = 50000;
    w.meta.adsets[0]!.daily_budget = 50000;
    await w.tick();
    const max = Math.floor((60000 * 0.95) / 30.4) + 1;
    for (const b of [...w.meta.budgetWrites("3001"), ...w.meta.budgetWrites("3101")]) expect(b).toBeLessThanOrEqual(max);
  });
  it("delegated spend counts against the SAME monthly limit as the Komendly campaign: both together over the limit pauses the delegated one", async () => {
    // Komendly spent $400 this month, the delegated one $300 since consent: neither alone is over $600, together they are.
    const w = world({ m: mandate({ lastLifetimeSpendMinor: 40000 }) });
    w.meta.campaigns.get("2001")!.spend = 40000;
    w.meta.campaigns.get("3001")!.dailyRows = [{ day: "2026-11-15", spend: 30000 }];
    const r = await w.tick();
    expect(r.errors).toBe(0);
    expect(w.meta.paused("3001")).toBe(true);
    expect(w.dels[0]!.state).toBe("capped");
    expect(w.kinds()).toContain("capped");
    expect(undelegatedTouched(w.meta)).toEqual([]);
  });
  it("spend before the consent date does not count; a capped campaign resumes only when verified spend leaves room", async () => {
    const w = world({ dels: [deleg({ state: "capped", stateReason: "x" })] });
    w.meta.campaigns.get("3001")!.status = "PAUSED"; // paused by us earlier
    w.meta.campaigns.get("3001")!.dailyRows = [{ day: "2026-11-05", spend: 90000 }, { day: "2026-11-15", spend: 1000 }]; // $900 before consent is ignored
    await w.tick();
    expect(w.meta.activated("3001")).toBe(true);
    expect(w.dels[0]!.state).toBe("running");
  });
  it("a campaign the owner paused in Meta is left alone (never resumed)", async () => {
    const w = world({ dels: [deleg({ state: "running" })] });
    w.meta.campaigns.get("3001")!.status = "PAUSED";
    await w.tick();
    expect(w.meta.activated("3001")).toBe(false);
    expect(w.meta.wroteTo("3001")).toEqual([]);
    expect(w.dels[0]!.state).toBe("owner_paused");
  });
});

describe("fail closed", () => {
  it("empty or junk insights for the delegated campaign after measured spend = unknown: paused, not resumed, no budget changes", async () => {
    const w = world({ dels: [deleg({ lastSpendMinor: 5000, lastSpendMonth: "2026-11" })] });
    w.meta.campaigns.get("3001")!.dailyRows = []; // Meta answers with nothing although we measured $50 before
    await w.tick();
    expect(w.meta.paused("3001")).toBe(true);
    expect(w.dels[0]!.state).toBe("held");
    expect(w.meta.activated("3001")).toBe(false);
  });
  it("a Meta insights error pauses nothing it can't verify as safe: running delegated campaign is held, nothing raised", async () => {
    const w = world({ dels: [deleg({ lastSpendMinor: 100, lastSpendMonth: "2026-11" })] });
    w.meta.failInsights = true;
    const r = await w.tick();
    expect(r.errors).toBeGreaterThan(0);
    expect(w.meta.paused("3001")).toBe(true);
    expect(w.meta.activated("3001")).toBe(false);
    expect([...w.actions.values()].some((a) => a.outcome === "failed")).toBe(true);
  });
  it("the Komendly campaign: empty lifetime insights after measured spend does not look like $0 (not raised, paused)", async () => {
    const w = world({ m: mandate({ lastLifetimeSpendMinor: 30000, spendCapMinor: null }), dels: [] });
    w.meta.campaigns.get("2001")!.spendRows = "empty";
    await w.tick();
    expect(w.meta.paused("2001")).toBe(true);
    expect(w.meta.writes().some((c) => c.params.spend_cap !== undefined)).toBe(false);
    expect(w.m.state).toBe("paused");
    expect(w.m.stateReason).toMatch(/couldn't verify/i);
  });
  it("junk insights (no spend field) are unknown too", async () => {
    const w = world({ dels: [] });
    w.meta.campaigns.get("2001")!.spendRows = "junk";
    await w.tick();
    expect(w.meta.paused("2001")).toBe(true);
  });
  it("a non-2-decimal ad account currency (JPY) refuses to compute: campaign held, blocked, no budget or cap writes", async () => {
    const w = world();
    w.meta.currency = "JPY";
    w.meta.campaigns.get("3001")!.daily = 90000;
    await w.tick();
    expect(w.meta.paused("2001")).toBe(true);
    expect(w.m.state).toBe("blocked");
    expect(w.meta.writes().some((c) => c.params.daily_budget !== undefined || c.params.spend_cap !== undefined)).toBe(false);
    expect(w.dels[0]!.state).toBe("blocked");
    expect(w.meta.wroteTo("3001")).toEqual([]);
  });
  it("a currency change since authorization is refused the same way", async () => {
    const w = world({ dels: [] });
    w.meta.currency = "EUR";
    await w.tick();
    expect(w.m.state).toBe("blocked");
    expect(w.m.stateReason).toMatch(/currency/i);
  });
  it("kill switch: pauses the Komendly campaign AND delegated ones; a failed Meta write records a failed action and is retried (state not marked done)", async () => {
    const w = world({ kill: true });
    w.meta.failPost = (c) => c.path === "2001";
    const r = await w.tick();
    expect(r.errors).toBeGreaterThan(0);
    const failed = [...w.actions.values()].find((a) => a.kind === "service_paused" && a.outcome === "failed");
    expect(failed).toBeTruthy();
    expect(w.m.state).toBe("live"); // not claimed paused
    expect(w.meta.paused("3001")).toBe(true); // delegated still paused
    // Meta recovers: the next tick completes the pause
    w.meta.failPost = null;
    await w.tick();
    expect(w.m.state).toBe("paused");
    expect(w.meta.paused("2001")).toBe(true);
    expect(undelegatedTouched(w.meta)).toEqual([]);
  });
  it("team_pause job: a non-auth Graph failure leaves the state alone and records a failed MarketingAction", async () => {
    const w = world({ dels: [] });
    w.meta.failPost = () => true;
    const r = await w.pause("owner_paused");
    expect(r.paused).toBe(false);
    expect(w.m.state).toBe("live");
    expect([...w.actions.values()].find((a) => a.kind === "service_paused")?.outcome).toBe("failed");
  });
});

describe("cancel / stop behaviour of delegated campaigns", () => {
  it("cancel with the default (keepRunningOnCancel=false): paused first, then released", async () => {
    const w = world();
    await w.pause("subscription_ended");
    expect(w.meta.paused("3001")).toBe(true);
    expect(w.dels[0]).toMatchObject({ status: "revoked", state: "released" });
    expect(w.kinds()).toContain("delegation_ended");
    expect(undelegatedTouched(w.meta)).toEqual([]);
  });
  it("cancel with keepRunningOnCancel=true: left running, released", async () => {
    const w = world({ dels: [deleg({ keepRunningOnCancel: true })] });
    await w.pause("subscription_ended");
    expect(w.meta.paused("3001")).toBe(false);
    expect(w.meta.wroteTo("3001")).toEqual([]);
    expect(w.dels[0]).toMatchObject({ status: "revoked", state: "released" });
  });
  it("a safety stop (kill switch) pauses a keep-running campaign too and does NOT release it", async () => {
    const w = world({ kill: true, dels: [deleg({ keepRunningOnCancel: true })] });
    await w.tick();
    expect(w.meta.paused("3001")).toBe(true);
    expect(w.dels[0]!.status).toBe("active");
  });
  it("owner stop on the mandate (status stopped) is a cancel: pauses and releases", async () => {
    const w = world({ m: mandate({ status: "stopped" }) });
    await w.tick();
    expect(w.meta.paused("3001")).toBe(true);
    expect(w.dels[0]!.status).toBe("revoked");
  });
  it("revoke pauses before it releases; it is not released when the pause fails (retried)", async () => {
    const w = world({ dels: [deleg({ status: "revoking" })] });
    w.meta.failPost = (c) => c.path === "3001";
    await w.tick();
    expect(w.dels[0]!.status).toBe("revoking");
    expect([...w.actions.values()].some((a) => a.outcome === "failed" && a.metaObjectId === "3001")).toBe(true);
    w.meta.failPost = null;
    await w.tick();
    expect(w.meta.paused("3001")).toBe(true);
    expect(w.dels[0]).toMatchObject({ status: "revoked", state: "released" });
    const posts = w.meta.writes().filter((c) => c.path === "3001" && c.params.status === "PAUSED");
    expect(posts.length).toBeGreaterThan(0);
    expect(w.meta.activated("3001")).toBe(false);
  });
  it("revoke with keepRunningOnCancel=true releases without pausing", async () => {
    const w = world({ dels: [deleg({ status: "revoking", keepRunningOnCancel: true })] });
    await w.tick();
    expect(w.meta.paused("3001")).toBe(false);
    expect(w.dels[0]!.status).toBe("revoked");
  });
  it("a campaign deleted in Meta ends the delegation without any write", async () => {
    const w = world();
    const fetch0 = w.meta.fetch;
    w.meta.fetch = async (i, init) => {
      const u = new URL(String(i));
      if (u.pathname.endsWith("/3001") && (init?.method ?? "GET") === "GET") return new Response(JSON.stringify({ error: { message: "Unsupported get request. Object does not exist", code: 100 } }), { status: 400 });
      return fetch0(i, init);
    };
    const deps = w.deps();
    await teamOpsTick({ ...deps, fetch: w.meta.fetch });
    expect(w.meta.wroteTo("3001")).toEqual([]);
    expect(w.dels[0]).toMatchObject({ status: "revoked", state: "gone" });
  });
});

// ---------- Captain stop request on a delegated campaign (delegation_pause_requested) ----------
it('keeps the selected campaign stopped across cycles, including after a budget hold',async()=>{
  const w=world();
  w.store.stopRequested=async del=>del.metaCampaignId==='3001';
  await w.tick();
  expect(w.dels[0]!.state).toBe('owner_paused');
  expect(w.meta.campaigns.get('3001')!.status).toBe('PAUSED');
  w.dels[0]!.state='held';
  await w.tick();
  expect(w.meta.wroteTo('3001').map(c=>c.params.status)).toEqual(['PAUSED']);
  expect(w.meta.campaigns.get('2001')!.status).toBe('ACTIVE');
  expect(undelegatedTouched(w.meta)).toEqual([]);
});

// ---------- Captain hard daily maximum on a delegated campaign (src/lib/ads/team/captain-max.ts) ----------
import { dailyMaxReachedReason, type CaptainDailyMax } from "../../src/lib/ads/team/captain-max";
import { CAPTAIN_MAX_REQUIRED_REASON } from "../src/jobs/team-delegation";

describe("captain hard daily maximum: delegated campaign", () => {
  const rec = (over: Partial<CaptainDailyMax> = {}): CaptainDailyMax => ({
    v: 1, scope: "campaign", adAccountId: "act_1", metaCampaignId: "3001", dailyMaxMinor: 2000, currency: "USD", totalCapMinor: null, proposalId: "p1", setByUserId: "u1", at: NOW.toISOString(), ...over,
  });
  const mandateRec = rec({ scope: "mandate", metaCampaignId: null, dailyMaxMinor: 5000 });
  function governed(records: unknown[], o: Parameters<typeof world>[0] = {}) {
    const w = world({ m: mandate({ leadEmail: "joe@example.com" }), ...o });
    const notices: string[] = [];
    let pausedAt: Date | null = null;
    w.store.captainMaxRecords = async () => records;
    w.store.lastActionAt = async (_w, kind, obj) => (obj === "3001" && (kind === "capped" || kind === "service_paused") ? pausedAt : null);
    const run = (at: Date) => teamOpsTick({ ...w.deps(), now: () => at, notify: async (n) => { notices.push(n.reason); } });
    return { ...w, notices, run, setPausedAt: (d: Date | null) => { pausedAt = d; } };
  }

  it("clamps the daily budget to floor(max / 1.75) even when the agreed ceiling is higher", async () => {
    const w = governed([rec()]);
    await w.run(NOW);
    expect(w.meta.budgetWrites("3001")).toEqual([Math.floor(2000 / 1.75)]);
    expect(w.dels[0]!.state).toBe("running");
  });

  it("pauses at the max on today's measured spend, records it and notifies the owner once", async () => {
    const w = governed([rec()]);
    w.meta.campaigns.get("3001")!.dailyRows!.push({ day: TODAY, spend: 2100 });
    await w.run(NOW);
    expect(w.meta.paused("3001")).toBe(true);
    expect(w.dels[0]).toMatchObject({ state: "held", stateReason: dailyMaxReachedReason(2000, "USD") });
    expect([...w.actions.values()].filter((a) => a.kind === "capped" && a.metaObjectId === "3001")).toHaveLength(1);
    expect(w.notices).toHaveLength(1);
    expect(w.notices[0]).toContain("Spring promo");
    w.setPausedAt(NOW);
    await w.run(new Date(NOW.getTime() + 3_600_000)); // same account day
    expect(w.meta.activated("3001")).toBe(false);
    expect(w.notices).toHaveLength(1);
  });

  it("unknown spend holds: nothing resumes on a missing measurement", async () => {
    const w = governed([rec()], { dels: [deleg({ state: "held", stateReason: "Meta didn't report spend clearly." })] });
    w.meta.campaigns.get("3001")!.status = "PAUSED";
    w.meta.failInsights = true;
    await w.run(NOW);
    expect(w.meta.activated("3001")).toBe(false);
    w.meta.failInsights = false; // Meta answers, but no row for today and no proof it was paused before today
    await w.run(NOW);
    expect(w.meta.activated("3001")).toBe(false);
  });

  it("resumes the next account day when nothing else holds it", async () => {
    const reason = dailyMaxReachedReason(2000, "USD");
    const w = governed([rec()], { dels: [deleg({ state: "held", stateReason: reason })] });
    w.meta.campaigns.get("3001")!.status = "PAUSED";
    w.setPausedAt(new Date(NOW.getTime() - 86_400_000)); // paused at the max yesterday
    await w.run(NOW);
    expect(w.meta.activated("3001")).toBe(true);
    expect(w.dels[0]!.state).toBe("running");

    const same = governed([rec()], { dels: [deleg({ state: "held", stateReason: reason })] });
    same.meta.campaigns.get("3001")!.status = "PAUSED";
    same.setPausedAt(new Date(NOW.getTime() - 3_600_000)); // paused earlier today
    await same.run(NOW);
    expect(same.meta.activated("3001")).toBe(false);
  });

  it("Ad Department: a delegated campaign without its own Captain record is not operated", async () => {
    const m = mandate({ workspace: { ownerId: "u1", adsPlan: "ad_department", subscriptionStatus: "active", suspendedAt: null } });
    const w = governed([mandateRec], { m });
    w.meta.campaigns.get("3001")!.daily = 9000;
    await w.run(NOW);
    expect(w.meta.wroteTo("3001")).toEqual([]);
    expect(w.meta.wroteTo("3101")).toEqual([]);
    expect(w.dels[0]).toMatchObject({ state: "blocked", stateReason: CAPTAIN_MAX_REQUIRED_REASON });

    const ok = governed([mandateRec, rec()], { m: mandate({ workspace: { ...m.workspace } }) });
    await ok.run(NOW);
    expect(ok.meta.budgetWrites("3001")).toEqual([Math.floor(2000 / 1.75)]);
  });

  it("team plan without records is unchanged", async () => {
    const plain = world();
    plain.meta.campaigns.get("3001")!.daily = 5000;
    await plain.tick();
    const w = governed([]);
    w.meta.campaigns.get("3001")!.daily = 5000;
    await w.run(NOW);
    expect(w.meta.budgetWrites("3001")).toEqual(plain.meta.budgetWrites("3001"));
    expect(w.dels[0]!.state).toBe(plain.dels[0]!.state);
  });
});

// ---------- Captain no-lead mandate ("turn these ads back on" card, same shape as a sales launch): launchedAt set, campaignId null ----------
describe("captain no-lead mandate (turn on)", () => {
  const rec = (over: Partial<CaptainDailyMax> = {}): CaptainDailyMax => ({
    v: 1, scope: "campaign", adAccountId: "act_1", metaCampaignId: "3001", dailyMaxMinor: 1000, currency: "USD", totalCapMinor: null, proposalId: "p1", setByUserId: "u1", at: NOW.toISOString(), ...over,
  });
  function noLead(o: { monthlyLimitMinor?: number } = {}) {
    const m = mandate({
      state: "live", zips: [], leadFormId: null, campaignId: null, spendCapMinor: null, launchedAt: new Date("2026-11-01T00:00:00Z"), monthlyLimitMinor: o.monthlyLimitMinor ?? 30000,
      workspace: { ownerId: "u1", adsPlan: "ad_department", subscriptionStatus: "active", suspendedAt: null },
    });
    const w = world({ m });
    w.meta.campaigns.get("3001")!.objective = "OUTCOME_SALES";
    w.store.captainMaxRecords = async () => [rec()];
    return { ...w, run: (at: Date) => teamOpsTick({ ...w.deps(), now: () => at, notify: async () => undefined }) };
  }

  it("never launches a lead campaign; a sales campaign is paused when today's measured spend reaches its daily max", async () => {
    const w = noLead();
    w.meta.campaigns.get("3001")!.dailyRows!.push({ day: TODAY, spend: 1000 });
    await w.run(NOW);
    expect(w.meta.writes().filter((c) => c.path.startsWith("act_1/"))).toEqual([]); // no campaign / ad set / form created
    expect(w.meta.paused("3001")).toBe(true);
    expect(w.dels[0]).toMatchObject({ state: "held", stateReason: dailyMaxReachedReason(1000, "USD") });
  });

  it("under the max it only clamps the budget to floor(max / 1.75)", async () => {
    const w = noLead();
    await w.run(NOW);
    expect(w.meta.budgetWrites("3001")).toEqual([Math.floor(1000 / 1.75)]);
    expect(w.dels[0]!.state).toBe("running");
  });

  it("the owner's monthly maximum (mandate monthly limit) pauses the campaign once this month's delegated spend reaches it", async () => {
    const w = noLead({ monthlyLimitMinor: 4000 }); // since consent: $30 + $20 + today $25 = $75 >= $40
    w.meta.campaigns.get("3001")!.dailyRows!.push({ day: TODAY, spend: 2500 });
    await w.run(NOW);
    expect(w.meta.paused("3001")).toBe(true);
    expect(w.dels[0]!.state).toBe("capped");
  });
});
