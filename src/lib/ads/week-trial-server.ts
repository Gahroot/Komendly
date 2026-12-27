// Server side of the 7-day free week: who may take it, the once-per-workspace claim, and the two emails it owes
// (the terms when it starts, and a reminder before the first charge). Rules and words: week-trial.ts.
import type Stripe from "stripe";
import { prisma } from "@/lib/prisma";
import { renderEmailLayout } from "@/lib/email/layout";
import { getAdsStripe } from "./billing-stripe";
import { trackAdsEvent } from "./events";
import { getLaunchOfferState } from "./launch-offer";
import { appBaseUrl, sendAdsMail } from "./mailer";
import { isWeekTrialMeta, WEEK_TRIAL_CAP, WEEK_TRIAL_DAYS, WEEK_TRIAL_FLAG, WEEK_TRIAL_REMIND_DAYS, weekTrialEnds, weekTrialReminderMail, weekTrialStartedMail, type WeekTrialMail } from "./week-trial";

const DAY = 86_400_000;

/**
 * open: this workspace may start a free week now ($97 window still open, never subscribed, never had one, test not full, not switched off).
 * declined: they already said no to the $97, so the free week is the ask (before that, the $97 always comes first).
 */
export async function getWeekTrialState(ws: { id: string; stripeSubscriptionId: string | null }, now = new Date(), opts?: { offerOpen?: boolean }): Promise<{ open: boolean; declined: boolean }> {
  const shut = { open: false, declined: false };
  if (ws.stripeSubscriptionId) return shut;
  const offerOpen = opts?.offerOpen ?? (await getLaunchOfferState(ws.id, now)).open;
  if (!offerOpen) return shut;
  const [flag, used, started, declined] = await Promise.all([
    prisma.adsFeatureFlag.findUnique({ where: { key: WEEK_TRIAL_FLAG }, select: { enabled: true } }),
    prisma.adsEvent.findFirst({ where: { workspaceId: ws.id, name: { in: ["week_trial_started", "paid_converted"] } }, select: { id: true } }),
    prisma.adsEvent.count({ where: { name: "week_trial_started" } }),
    prisma.adsEvent.findFirst({ where: { workspaceId: ws.id, name: "offer_dismissed", props: { path: ["state"], equals: "run_them" } }, select: { id: true } }),
  ]);
  if (flag?.enabled === false || used || started >= WEEK_TRIAL_CAP) return shut;
  return { open: true, declined: Boolean(declined) };
}

async function mail(userId: string, m: WeekTrialMail): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, name: true } });
  if (!user?.email) throw new Error("no recipient");
  const base = appBaseUrl("https://www.komendly.com");
  const url = `${base}/ads/billing`;
  const paragraphs = [`Hi${user.name ? ` ${user.name}` : " there"},`, ...m.paragraphs];
  await sendAdsMail({
    to: user.email,
    subject: m.subject,
    text: `${paragraphs.join("\n\n")}\n\nYour billing page: ${url}`,
    html: renderEmailLayout({ appUrl: base, preheader: m.paragraphs[0]!, heading: m.heading, paragraphs, button: { label: "Open my billing page", href: url }, note: "You get this because you started a free week on Komendly." }),
  });
}

/** Checkout finished (webhook and success page both call this): claim the free week once, then send its terms. Never blocks billing. */
export async function recordWeekTrialStart(ws: { id: string; ownerId: string }, s: Pick<Stripe.Checkout.Session, "id" | "metadata" | "created" | "subscription">): Promise<void> {
  if (!isWeekTrialMeta(s.metadata)) return;
  const id = `week_trial:${ws.id}`;
  const ends = weekTrialEnds(new Date());
  try {
    // The fixed id makes the claim atomic: the webhook and the success page can run at the same moment.
    await prisma.adsEvent.create({ data: { id, name: "week_trial_started", workspaceId: ws.id, userId: ws.ownerId, props: { checkoutSessionId: s.id, subscriptionId: typeof s.subscription === "string" ? s.subscription : s.subscription?.id ?? null, endsAt: ends.toISOString() } } });
  } catch (e) {
    if ((e as { code?: string })?.code === "P2002") return;
    throw e;
  }
  await mail(ws.ownerId, weekTrialStartedMail(ends)).catch((e) => console.error("[week-trial] start email failed", ws.id, e instanceof Error ? e.message : e));
}

/** Hourly cron: one reminder about WEEK_TRIAL_REMIND_DAYS before the first charge. Skips anyone who already cancelled. A failed send is tried again next hour. */
export async function sendWeekTrialReminders(now = new Date(), stripe: Stripe | null = getAdsStripe()): Promise<{ sent: number; failed: number }> {
  const out = { sent: 0, failed: 0 };
  if (!stripe) return out;
  const rows = await prisma.adsEvent.findMany({ where: { name: "week_trial_started", createdAt: { gte: new Date(now.getTime() - WEEK_TRIAL_DAYS * DAY), lte: new Date(now.getTime() - (WEEK_TRIAL_DAYS - WEEK_TRIAL_REMIND_DAYS) * DAY) } }, select: { workspaceId: true, userId: true, props: true } });
  const wsIds = [...new Set(rows.flatMap((r) => (r.workspaceId ? [r.workspaceId] : [])))];
  if (!wsIds.length) return out;
  const remindedRows = typeof prisma.adsEvent.findMany === "function"
    ? await prisma.adsEvent.findMany({ where: { name: "week_trial_reminded", workspaceId: { in: wsIds } }, select: { workspaceId: true } })
    : [];
  const reminded = new Set(remindedRows.map((x) => x.workspaceId).filter((x): x is string => Boolean(x)));
  for (const r of rows) {
    const sub = (r.props as { subscriptionId?: unknown } | null)?.subscriptionId;
    if (!r.workspaceId || !r.userId || typeof sub !== "string") continue;
    try {
      if (reminded.has(r.workspaceId)) continue;
      if (typeof prisma.adsEvent.findMany !== "function" && (await prisma.adsEvent.findFirst({ where: { name: "week_trial_reminded", workspaceId: r.workspaceId }, select: { id: true } }))) continue;
      const live = await stripe.subscriptions.retrieve(sub);
      if (live.status !== "trialing" || !live.trial_end || live.cancel_at_period_end || live.cancel_at) continue;
      await mail(r.userId, weekTrialReminderMail(new Date(live.trial_end * 1000)));
      await trackAdsEvent("week_trial_reminded", { workspaceId: r.workspaceId, userId: r.userId, props: { subscriptionId: sub } });
      reminded.add(r.workspaceId);
      out.sent++;
    } catch (e) {
      out.failed++;
      console.error("[week-trial] reminder failed", r.workspaceId, e instanceof Error ? e.message : e);
    }
  }
  return out;
}
