// Captain + Google Ads: read what Komendly's Google campaigns are doing, and prepare cards for a new search campaign (always created
// PAUSED), starting one, or pausing one. Nothing here writes to Google; src/lib/captain/server.ts does, after the owner's click.
import { cleanText, displayWidth, keywordText, pathText, searchCopyErrors, dedupe } from "../../../src/lib/ads/google/core/text";
import { numbersGrounded, pickBestGeo } from "../../../src/lib/ads/google/core/draft";
import { formatCustomerId, type GeoPick } from "../../../src/lib/ads/google/core/types";
import type { GoogleLive } from "../../../src/lib/ads/google/core/live";
import {
  CAPTAIN_GOOGLE_FLAG, CAPTAIN_GOOGLE_MAX_EVENT, GOOGLE_CAVEAT, GOOGLE_DAILY_FLEX, combinedLimitProblem, googleBudgetPlan, googleCommitted, googleCreateArgsSchema,
} from "../../../src/lib/captain/google-plan";
import { APP_PAGES, siteDomain, type CaptainBlock, type CaptainToolArgs, type OwnerLimits } from "../../../src/lib/captain/contracts";
import { CAPTAIN_DAILY_MAX_EVENT, foldCaptainMaxima } from "../../../src/lib/ads/team/captain-max";
import { canSelfManage } from "../../../src/lib/ads/billing-config";
import { isPaidWorkspace } from "../../../src/lib/ads/billing-gates";
import type { GoogleCampaignRow, GoogleConnected } from "./store";
import { blockList, loadMemory, loadOwnerLimits, requireActions, ToolRefusal, writeProposal, type ToolEnv, type ToolOutput } from "./tools";
import { clip, count, money } from "./format";

const setup = (env: ToolEnv, text: string): CaptainBlock => ({ kind: "notice", id: env.nextBlockId(), tone: "warning", text: clip(text, 400), action: { label: APP_PAGES.google_ads.label, href: APP_PAGES.google_ads.href } });
const accountName = (g: GoogleConnected) => `${g.accountName ? `"${clip(g.accountName, 60)}" ` : ""}(${formatCustomerId(g.customerId)})`;
const STATE: Record<string, string> = { enabled: "On", paused: "Paused", removed: "Removed", unknown: "Unknown" };
const POLICY: Record<string, string> = { approved: "approved", under_review: "in review", disapproved: "not approved", limited: "approved with limits", unknown: "review unknown" };

/** Why Google isn't usable right now, or the connection. */
async function google(env: ToolEnv): Promise<{ g: GoogleConnected } | { problem: string }> {
  const { store, ws } = env;
  const flags = await Promise.all([store.flag("google_publish"), store.flag(`google_publish:${ws.id}`), ws.parentWorkspaceId ? store.flag(`google_publish:${ws.parentWorkspaceId}`) : null]);
  if (!flags.includes(true)) return { problem: "Google Ads isn't switched on in Komendly yet." };
  if (!isPaidWorkspace(ws)) return { problem: "Running ads on Google is part of the paid plans." };
  const g = await store.google(ws.id);
  if (!g.connected) return { problem: g.reason };
  return { g };
}

async function liveOf(g: GoogleConnected, rows: readonly GoogleCampaignRow[], signal?: AbortSignal): Promise<Map<string, GoogleLive> | null> {
  const mine = rows.flatMap((r) => (r.campaignResource && r.customerId === g.customerId ? [r.campaignResource] : []));
  return g.live(mine, signal).catch(() => null);
}

export async function googleStatus(env: ToolEnv): Promise<ToolOutput> {
  const c = await google(env);
  if ("problem" in c) {
    const blocks = [setup(env, c.problem)];
    return { text: `Google Ads: ${c.problem}` + blockList(blocks), blocks };
  }
  const { g } = c;
  const rows = await env.store.googleCampaigns(env.ws.id);
  const [ready, live, googleChatOn] = await Promise.all([
    g.readiness().catch(() => null),
    liveOf(g, rows, env.signal),
    env.store.flag(CAPTAIN_GOOGLE_FLAG),
  ]);
  const blocks: CaptainBlock[] = [];
  const lines = [`Google Ads account ${accountName(g)}, billed in ${g.currency ?? "an unknown currency"}. ${ready ? (ready.canPublish ? "Ready for campaigns." : `NOT ready: ${ready.blockers.join(" ")}`) : "Readiness couldn't be checked just now."}`];
  if (ready && !ready.canPublish) blocks.push(setup(env, ready.blockers[0] ?? "Your Google Ads account isn't ready yet."));
  if (googleChatOn !== true) lines.push("Google campaigns from chat are switched off: only link to the Google page (app_link google_ads).");
  const shown = rows.filter((r) => r.status === "published" && r.campaignResource).slice(0, 20);
  if (!shown.length) lines.push("Komendly has not created a Google campaign for this owner. Campaigns they made themselves in Google Ads are not visible here (unknown, not zero).");
  const cur = g.currency ?? "USD";
  const view = shown.map((r) => {
    const l = r.customerId === g.customerId ? live?.get(r.campaignResource!) : undefined;
    return {
      r, name: clip(l?.name || r.campaignName || "Google campaign", 110), state: l ? STATE[l.serving]! : "Unknown",
      budget: l?.dailyBudgetMinor != null ? `${money(l.dailyBudgetMinor, cur)}/day` : "Unknown",
      today: l?.spentTodayMinor != null ? money(l.spentTodayMinor, cur) : "Unknown",
    };
  });
  if (view.length) {
    blocks.push({
      kind: "table", id: env.nextBlockId(), title: "Your Google campaigns", source: "google",
      columns: [{ key: "name", label: "Campaign", align: "left" }, { key: "state", label: "Status", align: "left" }, { key: "budget", label: "Budget", align: "right" }, { key: "today", label: "Spent today", align: "right" }],
      rows: view.map((v) => ({ name: v.name, state: v.state, budget: v.budget, today: v.today })),
      note: live ? "Read from Google just now. Only campaigns made in Komendly are listed." : "Google didn't answer just now, so these are unknown (not zero).",
    });
    for (const v of view) {
      const m = v.r.metrics;
      lines.push(`- publishId ${v.r.id} "${v.name}" (${v.r.kind}): ${v.state}, ${POLICY[v.r.policy] ?? v.r.policy}, budget ${v.budget}, spent today ${v.today} (measured from Google)${m ? `; since ${m.since}: ${money(Math.round(m.cost * 100), m.currency)} spent, ${count(m.impressions)} views, ${count(m.clicks)} clicks, ${m.conversions} conversions as Google counts them (not verified sales)` : "; results not read yet (unknown)"}${v.r.policyIssues.length ? `; Google's issues: ${clip(v.r.policyIssues.join("; "), 200)}` : ""}`);
    }
  }
  const failed = rows.find((r) => r.status === "failed");
  if (failed) lines.push(`Last failed creation: ${clip(failed.error ?? "unknown reason", 200)}.`);
  return { text: lines.join("\n") + blockList(blocks), blocks };
}

interface GoogleCtx { g: GoogleConnected; currency: string; limits: OwnerLimits | null }
async function base(env: ToolEnv, spends: boolean): Promise<GoogleCtx> {
  await requireActions(env);
  const c = await google(env);
  if ("problem" in c) throw new ToolRefusal(`${c.problem} Use app_link google_ads so the owner can sort it out.`);
  const { g } = c;
  if (!g.currency) throw new ToolRefusal("Google didn't say which currency this account bills in, so nothing can be budgeted safely. Try again in a minute.");
  const [limits, flagOn] = await Promise.all([
    loadOwnerLimits(env),
    spends ? env.store.flag(CAPTAIN_GOOGLE_FLAG) : Promise.resolve(true),
  ]);
  if (!spends) return { g, currency: g.currency, limits };
  if (flagOn !== true) throw new ToolRefusal("Google campaigns from chat are switched off right now. Use app_link google_ads: the owner can publish a search campaign from any ad pack.");
  if (!canSelfManage(env.ws)) throw new ToolRefusal("Running campaigns with Ozzy needs an active Ozzy Ad Department, Agency or Growth Autopilot plan.");
  if (!limits) throw new ToolRefusal("No spending limits are approved yet. Propose limits first (propose_limits).");
  if (limits.currency !== g.currency) throw new ToolRefusal(`The approved limits are in ${limits.currency} but the Google Ads account bills in ${g.currency}, so I can't keep them together safely.`);
  const ready = await g.readiness();
  if (!ready.canPublish) throw new ToolRefusal(`The Google Ads account isn't ready: ${ready.blockers.join(" ") || "Google didn't confirm it can run ads."} Use app_link google_ads.`);
  return { g, currency: g.currency, limits };
}

type FitsData = {
  gm: Awaited<ReturnType<ToolEnv["store"]["events"]>>;
  mm: Awaited<ReturnType<ToolEnv["store"]["events"]>>;
  mandate: Awaited<ReturnType<ToolEnv["store"]["mandate"]>>;
  meta: Awaited<ReturnType<ToolEnv["store"]["meta"]>>;
};

function loadFitsData(env: ToolEnv): Promise<FitsData> {
  return Promise.all([
    env.store.events(env.ws.id, [CAPTAIN_GOOGLE_MAX_EVENT], { take: 200 }),
    env.store.events(env.ws.id, [CAPTAIN_DAILY_MAX_EVENT], { take: 200 }),
    env.store.mandate(env.ws.id),
    env.store.meta(env.ws.id, env.now),
  ]).then(([gm, mm, mandate, meta]) => ({ gm, mm, mandate, meta }));
}

function checkFits(env: ToolEnv, c: GoogleCtx, rows: readonly GoogleCampaignRow[], dailyMaxMinor: number, data: FitsData, except?: string): void {
  const { gm, mm, mandate, meta } = data;
  const committed = googleCommitted(gm.map((r) => r.props), rows, c.currency, env.now, except);
  if (committed.mixed) throw new ToolRefusal("Another Google campaign runs in a different currency, so I can't add this up safely.");
  const account = mandate?.adAccountId ?? (meta.connected ? meta.adAccountId : null);
  const max = account ? foldCaptainMaxima(mm.map((r) => r.props), account, c.currency) : null;
  const metaDaily = max ? (max.mandate?.dailyMaxMinor ?? 0) + [...max.campaigns.values()].reduce((s, r) => s + r.dailyMaxMinor, 0) : 0;
  const problem = combinedLimitProblem({ limits: c.limits!, currency: c.currency, googleDailyMinor: committed.dailyMinor + dailyMaxMinor, metaDailyMinor: metaDaily, metaMonthlyLimitMinor: mandate?.monthlyLimitMinor ?? null });
  if (problem) throw new ToolRefusal(`${problem} Suggest a lower daily maximum, or new limits (propose_limits).`);
}

/** The daily maximum has to fit the owner's limits together with everything Ozzy already runs (the web checks again on approve). */
async function fits(env: ToolEnv, c: GoogleCtx, rows: readonly GoogleCampaignRow[], dailyMaxMinor: number, except?: string): Promise<void> {
  checkFits(env, c, rows, dailyMaxMinor, await loadFitsData(env), except);
}

const COUNTRY: Record<string, string> = { us: "United States", usa: "United States", "u.s.": "United States", america: "United States", uk: "United Kingdom" };

export async function proposeGoogleSearch(env: ToolEnv, args: CaptainToolArgs<"propose_google_search">): Promise<ToolOutput> {
  const c = await base(env, true);
  const { store, ws } = env;
  const plan = googleBudgetPlan(args.dailyMaxMinor, c.currency);
  if (!plan.ok) throw new ToolRefusal(plan.reason!);
  const [rows, own, memory, brief, said, host, fitsData] = await Promise.all([
    store.googleCampaigns(ws.id), store.brand(ws.id), loadMemory(env), store.growthBrief(ws.id), store.recentMessages(env.session.id, new Date(env.now.getTime() + 60_000), 20), store.googleHostRun(ws.id), loadFitsData(env),
  ]);
  checkFits(env, c, rows, args.dailyMaxMinor, fitsData);
  if (!own?.domain) throw new ToolRefusal("I don't know the owner's website yet. Ask for it (and save it with remember kind website).");
  if (!host) throw new ToolRefusal(`Make at least one ad pack for ${own.domain} first (make_ads or propose_ads_pack): the Google campaign is kept with it.`);
  const url = args.landingUrl ?? (own.url && siteDomain(own.url) === own.domain ? own.url : `https://${own.domain}`);
  const host_ = siteDomain(url);
  if (!/^https:\/\//i.test(url) || !host_ || (host_ !== own.domain && !host_.endsWith(`.${own.domain}`))) {
    throw new ToolRefusal(`The web page has to be an https page on the owner's own site (${own.domain}). If the owner really uses another site, save it first with remember kind website.`);
  }

  // The words: exactly what Google accepts, and no number the owner or their site didn't give us.
  const line = (s: string, d = false) => cleanText(s, { allowExclamation: d });
  const headlines = dedupe(args.headlines.map((h) => line(h).replace(/[.]+$/, "")));
  const descriptions = dedupe(args.descriptions.map((d) => line(d, true)));
  const path1 = args.path1 ? pathText(args.path1) : "", path2 = path1 && args.path2 ? pathText(args.path2) : "";
  const errs = searchCopyErrors({ headlines, descriptions, path1, path2 });
  const long = [...headlines.filter((h) => displayWidth(h) > 30), ...descriptions.filter((d) => displayWidth(d) > 90)];
  if (errs.length) throw new ToolRefusal(`Fix the ad text and call again: ${errs.join(" ")}${long.length ? ` Too long: ${long.map((x) => `"${x}" (${displayWidth(x)})`).join(", ")}.` : ""}`);
  const source = [own.name, own.url, own.mainOffer, own.audience, ...(own.facts ?? []), ...memory.map((m) => m.value), brief ? JSON.stringify(brief.brief) : "", ...said.filter((m) => m.role === "user").map((m) => m.content)].filter(Boolean).join(" \n ");
  const invented = [...headlines, ...descriptions].filter((x) => !numbersGrounded(x, source));
  if (invented.length) throw new ToolRefusal(`These lines have a number or price that isn't in the owner's site, facts or messages: ${invented.map((x) => `"${x}"`).join(", ")}. Rewrite them without it.`);
  const seen = new Set<string>();
  const keywords = args.keywords.flatMap((k) => {
    const text = keywordText(k.text);
    if (!text || seen.has(text)) return [];
    seen.add(text);
    return [{ text, match: k.match }];
  });
  if (!keywords.length) throw new ToolRefusal("Give at least one search phrase people would type into Google.");

  const queries = args.areas.map((area) => COUNTRY[area.trim().toLowerCase()] ?? area);
  const uniqueQueries = [...new Set(queries)];
  const geoResults = new Map(await Promise.all(uniqueQueries.map(async (q) => [q, await c.g.geo(q)] as const)));
  const geo: GeoPick[] = [];
  for (let i = 0; i < args.areas.length; i++) {
    const area = args.areas[i]!;
    const q = queries[i]!;
    const best = pickBestGeo(q, geoResults.get(q) ?? []);
    if (!best) throw new ToolRefusal(`Google doesn't know the place "${clip(area, 60)}". Use a city with its state, a county, a state or a country (one per area).`);
    const id = best.pick.kind === "location" ? best.pick.id : "";
    if (!geo.some((x) => x.kind === "location" && x.id === id)) geo.push(best.pick);
  }
  const places = geo.map((x) => (x.kind === "location" ? x.name.split(",").slice(0, 3).join(", ") : x.label));
  const budget = money(plan.dailyBudgetMinor, c.currency), max = money(args.dailyMaxMinor, c.currency), month = money(plan.worstMonthMinor, c.currency);
  const site = siteDomain(url)!;
  const stored = googleCreateArgsSchema.parse({
    runId: host.runId, ...(host.adId ? { adId: host.adId } : {}), customerId: c.g.customerId, finalUrl: url, headlines, descriptions, path1, path2, keywords, geo, dailyMaxMinor: args.dailyMaxMinor, dailyBudgetMinor: plan.dailyBudgetMinor,
  });
  const consentText = [
    `I approve creating one Google Search campaign for ${site} in my Google Ads account ${accountName(c.g)}, shown in ${clip(places.join("; "), 300)}, with the ${headlines.length} headlines, ${descriptions.length} descriptions and ${keywords.length} search phrases in this chat.`,
    `Its daily budget is ${budget}. It is created PAUSED and spends nothing until I approve starting it separately.`,
    GOOGLE_CAVEAT,
  ].join(" ");
  const out = await writeProposal(env, { currency: c.currency, adAccountId: null }, {
    action: "google_create", title: `Create a Google Search campaign for ${site}`, summary: args.why, consentText, args: stored,
    checks: { customerId: c.g.customerId, currency: c.currency, dailyBudgetMinor: plan.dailyBudgetMinor, worstDayMinor: plan.worstDayMinor, worstMonthMinor: plan.worstMonthMinor },
    details: [
      { label: "Google Ads account", value: accountName(c.g) }, { label: "Web page", value: url }, { label: "Where", value: places.join("; ") },
      { label: "Daily budget", value: budget }, { label: "Most in one day", value: max }, { label: "Most in a month", value: month },
      { label: "Starts", value: "Paused, until you start it" },
    ],
  });
  const copy: CaptainBlock = {
    kind: "table", id: env.nextBlockId(), title: "What the Google ad says", source: "ozzy",
    columns: [{ key: "part", label: "Part", align: "left" }, { key: "text", label: "Text", align: "left" }],
    rows: [
      ...headlines.map((h, i) => ({ part: `Headline ${i + 1}`, text: h })), ...descriptions.map((d, i) => ({ part: `Description ${i + 1}`, text: d })),
      ...keywords.map((k) => ({ part: k.match === "EXACT" ? "Exact search" : "Search phrase", text: k.text })),
    ],
    note: "Google mixes these headlines and descriptions. Say what to change and I'll redo the card.",
  };
  return { text: `${out.text}\nAlso attach ${copy.id} (the full ad text) before the card.`, blocks: [copy, ...out.blocks] };
}

export async function proposeGoogleState(env: ToolEnv, args: CaptainToolArgs<"propose_google_state">): Promise<ToolOutput> {
  const start = args.change === "start";
  const c = await base(env, start);
  const rows = await env.store.googleCampaigns(env.ws.id);
  const row = rows.find((r) => r.id === args.publishId);
  if (!row?.campaignResource || row.status !== "published") throw new ToolRefusal("That isn't a Google campaign Komendly created. Use a publishId from google_status.");
  if (row.customerId !== c.g.customerId) throw new ToolRefusal("That campaign is in a different Google Ads account than the one connected now.");
  const live = (await c.g.live([row.campaignResource], env.signal)).get(row.campaignResource);
  if (!live || live.serving === "removed") throw new ToolRefusal("Google says that campaign no longer exists.");
  const name = clip(live.name || row.campaignName || "Google campaign", 90);
  const spec = { currency: c.currency, adAccountId: null };
  if (!start) {
    if (live.serving === "paused") return { text: `"${name}" is already paused on Google (read just now). No card needed.`, blocks: [] };
    return writeProposal(env, spec, {
      action: "google_pause", title: `Pause "${name}" on Google`, summary: args.why, args: { publishId: row.id }, checks: { customerId: row.customerId },
      consentText: `I approve pausing the Google campaign "${name}" in my Google Ads account ${accountName(c.g)}. It stops showing until I start it again.`,
      details: [{ label: "Campaign", value: name }, { label: "Google Ads account", value: accountName(c.g) }, ...(live.dailyBudgetMinor !== null ? [{ label: "Daily budget now", value: money(live.dailyBudgetMinor, c.currency) }] : [])],
    });
  }
  if (live.serving === "enabled") return { text: `"${name}" is already on at Google (read just now). No card needed.`, blocks: [] };
  if (row.policy === "disapproved") throw new ToolRefusal(`Google didn't approve this ad${row.policyIssues.length ? ` (${clip(row.policyIssues.join("; "), 160)})` : ""}. Make a new version with propose_google_search.`);
  if (live.sharedBudget || !live.dailyBudgetMinor) throw new ToolRefusal("That campaign's budget on Google isn't a plain daily budget of its own, so I can't keep it inside the owner's limits. It has to be started in Google Ads.");
  const worst = live.dailyBudgetMinor * GOOGLE_DAILY_FLEX;
  const dailyMaxMinor = args.dailyMaxMinor ?? worst;
  if (dailyMaxMinor < worst) throw new ToolRefusal(`Its budget on Google is ${money(live.dailyBudgetMinor, c.currency)} a day, and Google can spend double on a busy day (${money(worst, c.currency)}). That is over ${money(dailyMaxMinor, c.currency)}.`);
  await fits(env, c, rows, worst, row.id);
  return writeProposal(env, spec, {
    action: "google_start", title: `Start "${name}" on Google, at most ${money(worst, c.currency)} a day`, summary: args.why, args: { publishId: row.id, dailyMaxMinor: worst },
    checks: { customerId: row.customerId, dailyBudgetMinor: live.dailyBudgetMinor },
    consentText: [
      `I approve starting the Google campaign "${name}" in my Google Ads account ${accountName(c.g)}. Google charges that account.`,
      `Its daily budget is ${money(live.dailyBudgetMinor, c.currency)}, so Google can spend up to ${money(worst, c.currency)} in one day. It keeps running until I pause it.`,
      GOOGLE_CAVEAT,
    ].join(" "),
    details: [
      { label: "Campaign", value: name }, { label: "Google Ads account", value: accountName(c.g) }, { label: "Daily budget", value: money(live.dailyBudgetMinor, c.currency) },
      { label: "Most in one day", value: money(worst, c.currency) }, { label: "Google's review", value: POLICY[row.policy] ?? "unknown" },
    ],
  });
}
