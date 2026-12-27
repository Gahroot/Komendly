// DB loader for the admin funnel by source; all maths lives in funnel.ts.
import { loadInternalIds } from "@/lib/internal-accounts";
import { prisma } from "@/lib/prisma";
import { parseFirstTouch, serializeFirstTouch, type FirstTouch } from "@/lib/analytics/first-touch";
import { acquisitionByChannel, campaignEconomics, cohortsByWeek, funnelBySource, funnelTotal, isBotVisit, isFunnelTestEmail, realVisits, revenuePayments, studioFunnel, sumRevenueCents, type GroupBy, type SignupRow, type StudioWorkspaceFacts, adEconomics } from "./funnel";
import { isTestEmail } from "./signups";
import { PRICING_FUNNEL_EVENTS, pricingDropoff } from "./pricing-funnel";
import { loadMetaAdSpend, loadMetaCampaignSpend } from "./meta-insights";

const DAY_MS = 24 * 3600 * 1000;
const ACTIVE = new Set(["active", "past_due", "trialing"]);

function touchOf(props: unknown): FirstTouch | null {
  const p = (props ?? {}) as { firstTouch?: unknown; meta?: { firstTouch?: unknown } };
  const t = p.firstTouch ?? p.meta?.firstTouch;
  return t && typeof t === "object" ? parseFirstTouch(serializeFirstTouch(t as FirstTouch)) : null;
}

/** Range is [from, to) by sign-up / landing time; downstream steps count whenever they happened (up to now). */
export async function loadSourceFunnel(from: Date, to: Date, by: GroupBy, now: Date = new Date(), campaign?: string) {
  const internal = await loadInternalIds();
  const internalAnon = new Set(internal.anonIds);
  const ours = (props: unknown) => internalAnon.has(String((props as { anonId?: unknown } | null)?.anonId ?? ""));
  const [landedAll, engagedAll, signedUp] = await Promise.all([
    prisma.adsEvent.findMany({ where: { name: "visit_landed", createdAt: { gte: from, lt: to } }, select: { props: true, createdAt: true } }),
    prisma.adsEvent.findMany({ where: { name: "visit_engaged", createdAt: { gte: from, lt: new Date(to.getTime() + DAY_MS) } }, select: { props: true, createdAt: true } }),
    prisma.adsEvent.findMany({ where: { name: "signed_up", createdAt: { gte: from, lt: to }, workspaceId: { not: null, notIn: internal.workspaceIds } }, select: { workspaceId: true, props: true, createdAt: true } }),
  ]);
  // Our own browsers (internal accounts' sign-up anonIds) are not visitors.
  const engagedEvents = engagedAll.filter((e) => !ours(e.props));
  const ids = [...new Set(signedUp.map((s) => s.workspaceId).filter((x): x is string => !!x))];
  const [workspaces, trials, payments, ads] = await Promise.all([
    prisma.adsWorkspace.findMany({ where: { id: { in: ids } }, select: { id: true, subscriptionStatus: true, canceledAt: true, stripeSubscriptionId: true } }),
    prisma.adRun.groupBy({ by: ["workspaceId"], where: { workspaceId: { in: ids }, isTrial: true, status: { in: ["completed", "partial"] } }, _count: true }),
    prisma.adsEvent.findMany({ where: { workspaceId: { in: ids }, name: { in: ["purchased", "renewed", "paid_converted"] } }, orderBy: { createdAt: "asc" }, select: { workspaceId: true, name: true, props: true, createdAt: true } }),
    prisma.ad.findMany({ where: { workspaceId: { in: ids } }, select: { workspaceId: true, costMicros: true, createdAt: true } }),
  ]);
  const ws = new Map(workspaces.map((w) => [w.id, w]));
  const trialDone = new Set(trials.map((t) => t.workspaceId));
  const paymentsByWs = new Map<string, typeof payments>();
  for (const p of payments) {
    if (!p.workspaceId) continue;
    let list = paymentsByWs.get(p.workspaceId);
    if (!list) {
      list = [];
      paymentsByWs.set(p.workspaceId, list);
    }
    list.push(p);
  }
  const adsByWs = new Map<string, typeof ads>();
  for (const a of ads) {
    let list = adsByWs.get(a.workspaceId);
    if (!list) {
      list = [];
      adsByWs.set(a.workspaceId, list);
    }
    list.push(a);
  }
  const rows: SignupRow[] = signedUp.flatMap((s) => {
    const id = s.workspaceId;
    if (!id) return [];
    const w = ws.get(id);
    const pays = paymentsByWs.get(id) ?? [];
    const wsAds = adsByWs.get(id) ?? [];
    const money = revenuePayments(pays);
    const day30 = s.createdAt.getTime() + 30 * DAY_MS;
    return [{
      workspaceId: id,
      touch: touchOf(s.props),
      signedUpAt: s.createdAt,
      trialFinished: trialDone.has(id),
      firstPaidAt: pays[0]?.createdAt ?? null,
      subscribed: pays.some((p) => p.name === "paid_converted" || (p.props as { mode?: unknown } | null)?.mode === "subscription"),
      canceledAt: w?.canceledAt ?? null,
      currentlyActive: !!w?.stripeSubscriptionId && ACTIVE.has(w.subscriptionStatus),
      revenueCents: sumRevenueCents(money),
      revenue30dCents: sumRevenueCents(money.filter((p) => p.createdAt.getTime() <= day30)),
      cost30dMicros: wsAds.filter((a) => a.createdAt.getTime() <= day30).reduce((t, a) => t + Number(a.costMicros), 0),
    }];
  });
  // Landed = real visitors (realVisits: no bots, no internal browsers/networks, one per ad click per day); engaged = same anonId sent the engagement beacon that UTC day.
  const anonDay = (props: unknown, at: Date) => `${String((props as { anonId?: unknown } | null)?.anonId ?? "")}|${at.toISOString().slice(0, 10)}`;
  const engaged = new Set(engagedEvents.filter((e) => !isBotVisit(e.props)).map((e) => anonDay(e.props, e.createdAt)));
  const real = realVisits(landedAll, internalAnon);
  const visits = real.visits.map((l) => ({ touch: touchOf(l.props), engaged: engaged.has(anonDay(l.props, l.createdAt)) }));
  const botVisits = real.bots;
  const funnel = funnelBySource(visits, rows, by, now);
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const spend = await loadMetaCampaignSpend(day(from), day(new Date(to.getTime() - 1)));
  // Only our (prefix-matched) campaigns: drop sign-up-only rows from other campaign ids/names that aren't ours.
  const ourIds = new Set(spend.campaigns.map((c) => c.campaignId));
  const campaigns = campaignEconomics(spend.campaigns, rows, now).filter((c) => spend.status !== "ok" || ourIds.has(c.campaignId) || !/^\d+$/.test(c.campaignId));
  // Ad table: requested campaign, else the top-spend campaign.
  const adCampaignId = campaign && /^\d+$/.test(campaign) ? campaign : spend.campaigns.slice().sort((a, b) => b.spendCents - a.spendCents)[0]?.campaignId;
  const adSpend = adCampaignId ? await loadMetaAdSpend(adCampaignId, day(from), day(new Date(to.getTime() - 1))) : { ads: [], status: spend.status, error: spend.error };
  return {
    from: from.toISOString(),
    to: to.toISOString(),
    by,
    funnel,
    total: funnelTotal(funnel),
    cohorts: cohortsByWeek(rows, now),
    campaigns,
    adCampaignId,
    ads: adEconomics(adSpend.ads, rows, adCampaignId ?? ""),
    adStatus: adSpend.status,
    adError: adSpend.error,
    botVisits,
    spendStatus: spend.status,
    spendError: spend.error,
  };
}

export async function loadAcquisitionFunnel(from: Date, to: Date) {
  const internal = await loadInternalIds();
  const names = ["signed_up", "trial_started", "purchased", "paid_converted"];
  const select = { name: true, props: true, workspaceId: true, createdAt: true } as const;
  const customer = { workspaceId: { not: null, notIn: internal.workspaceIds }, OR: [{ userId: null }, { userId: { notIn: internal.userIds } }] };
  const [visits, events] = await Promise.all([
    prisma.adsEvent.findMany({ where: { name: "visit_landed", createdAt: { gte: from, lt: to } }, orderBy: { createdAt: "asc" }, select: { props: true, createdAt: true } }),
    prisma.adsEvent.findMany({ where: { ...customer, name: { in: names }, createdAt: { gte: from, lt: to } }, select }),
  ]);
  const workspaces = [...new Set(events.flatMap((event) => event.workspaceId ? [event.workspaceId] : []))];
  const history = workspaces.length ? await prisma.adsEvent.findMany({
    where: { workspaceId: { in: workspaces }, createdAt: { lt: to }, AND: [
      { OR: customer.OR },
      { OR: [
        { name: "signed_up" },
        { name: { in: ["purchased", "paid_converted"] }, createdAt: { lt: from } },
      ] },
    ] },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select,
  }) : [];
  const touches = new Map<string, FirstTouch | null>();
  for (const event of history) if (event.name === "signed_up" && event.workspaceId && !touches.has(event.workspaceId)) touches.set(event.workspaceId, touchOf(event.props));
  const paidHistory = history.filter((event) => event.name !== "signed_up");
  return acquisitionByChannel(
    realVisits(visits, new Set(internal.anonIds)).visits.map((visit) => ({ touch: touchOf(visit.props) })),
    [...paidHistory, ...events].flatMap((event) => event.workspaceId ? [{ ...event, workspaceId: event.workspaceId }] : []),
    touches, from, to,
  );
}

/** Parse ?from=YYYY-MM-DD&to=YYYY-MM-DD&by=... (to inclusive); defaults to the last 30 days by campaign. */
export function parseFunnelQuery(q: { from?: string; to?: string; by?: string }, now: Date = new Date()): { from: Date; to: Date; by: GroupBy } {
  const valid = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? new Date(`${s}T00:00:00Z`) : null);
  const to = valid(q.to) ? new Date((valid(q.to) as Date).getTime() + DAY_MS) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + DAY_MS);
  const from = valid(q.from) ?? new Date(to.getTime() - 30 * DAY_MS);
  const by: GroupBy = q.by === "channel" || q.by === "source" || q.by === "content" ? q.by : "campaign";
  return { from, to, by };
}

const STUDIO_CHECKOUT_EVENTS = ["studio_checkout_started", "checkout_started"];

/** Studio funnel for workspaces that signed up in the last `days` days (test/e2e emails excluded); steps count up to now. */
export async function loadStudioFunnel(days: number, now: Date = new Date()) {
  const from = new Date(now.getTime() - days * DAY_MS);
  const [signedUp, internal] = await Promise.all([
    prisma.adsEvent.findMany({ where: { name: "signed_up", createdAt: { gte: from, lt: now }, workspaceId: { not: null } }, select: { workspaceId: true, userId: true } }),
    loadInternalIds(),
  ]);
  const userIds = [...new Set(signedUp.map((s) => s.userId).filter((x): x is string => !!x))];
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true } }) : [];
  const test = new Set(users.filter((u) => isFunnelTestEmail(u.email) || isTestEmail(u.email)).map((u) => u.id));
  for (const id of internal.userIds) test.add(id);
  const realSignups = signedUp.filter((s) => !s.userId || !test.has(s.userId));
  const ids = [...new Set(realSignups.map((s) => s.workspaceId).filter((x): x is string => !!x))].sort();
  const events = ids.length
    ? await prisma.adsEvent.findMany({
        where: { workspaceId: { in: ids }, name: { in: ["studio_session_started", "studio_message_sent", "studio_first_render", "studio_paywall_shown", "studio_offer_viewed", ...STUDIO_CHECKOUT_EVENTS, "purchased", "paid_converted"] } },
        orderBy: { createdAt: "asc" },
        select: { workspaceId: true, name: true, props: true, createdAt: true },
      })
    : [];
  const facts = new Map<string, StudioWorkspaceFacts>(ids.map((id) => [id, { workspaceId: id, sessionAt: null, messageAt: null, firstRenderAt: null, paywallAt: null, checkoutAt: null, paymentsAt: [] }]));
  for (const e of events) {
    const f = e.workspaceId ? facts.get(e.workspaceId) : undefined;
    if (!f) continue;
    const studioCheckout = e.name === "studio_checkout_started" || (e.name === "checkout_started" && (e.props as { app?: unknown } | null)?.app === "studio");
    if (e.name === "studio_session_started") f.sessionAt ??= e.createdAt;
    else if (e.name === "studio_message_sent") f.messageAt ??= e.createdAt;
    else if (e.name === "studio_first_render") f.firstRenderAt ??= e.createdAt;
    else if (e.name === "studio_paywall_shown" || e.name === "studio_offer_viewed") f.paywallAt ??= e.createdAt;
    else if (studioCheckout) f.checkoutAt ??= e.createdAt;
    else if (e.name === "purchased" || e.name === "paid_converted") (f.paymentsAt as Date[]).push(e.createdAt);
  }
  return { days, from: from.toISOString(), excludedTest: signedUp.length - realSignups.length, steps: studioFunnel([...facts.values()]) };
}

/** Pricing & offer drop-off for [from, to): pricing views/clicks + existing offer, checkout and payment events; internal accounts excluded. */
export async function loadPricingDropoff(from: Date, to: Date) {
  const [internal, events] = await Promise.all([
    loadInternalIds(),
    prisma.adsEvent.findMany({
      where: { name: { in: [...PRICING_FUNNEL_EVENTS] }, createdAt: { gte: from, lt: to } },
      select: { name: true, userId: true, workspaceId: true, props: true, createdAt: true },
    }),
  ]);
  const wsIds = [...new Set(events.map((e) => e.workspaceId).filter((x): x is string => !!x))];
  const userIds = [...new Set(events.map((e) => e.userId).filter((x): x is string => !!x))];
  const workspaces = wsIds.length || userIds.length
    ? await prisma.adsWorkspace.findMany({ where: { OR: [{ id: { in: wsIds } }, { ownerId: { in: userIds } }] }, select: { id: true, ownerId: true, trialUsedAt: true } })
    : [];
  const ownerOf = new Map(workspaces.map((w) => [w.id, w.ownerId]));
  const freePackUsers = new Set(workspaces.filter((w) => w.trialUsedAt).map((w) => w.ownerId));
  return pricingDropoff({ events, ownerOf, freePackUsers, internal });
}
