// One reminder for someone who asked for the 7-day free week, opened Stripe's card page and left. The checkout-recovery
// sequence skips these checkouts (its words say "$97 today"), so 27 Dec 2026 the first yes to the free week got no follow-up.
// Once per workspace, only while the free week is still open to them; the link opens the free week with no sign-in.
import { prisma } from "@/lib/prisma";
import { RECOVERY_SYSTEM } from "@/lib/growth/checkout-recovery";
import { systemEnabled, withSystemUtm } from "@/lib/growth/systems";
import { shopifyBillingFor } from "@/lib/shopify/billing-mode";
import { isTestEmail } from "./lifecycle/select";
import { renderLifecycleHtml, renderLifecycleText, unsubscribeHeaders } from "./lifecycle/template";
import { signEmailToken } from "./lifecycle/tokens";
import { appBaseUrl, sendAdsMail } from "./mailer";
import { saveLinkPath } from "./save-link-server";
import { WEEK_TRIAL_BUTTON, WEEK_TRIAL_CAP, WEEK_TRIAL_FIRST, WEEK_TRIAL_FLAG, WEEK_TRIAL_REMIND_DAYS, WEEK_TRIAL_THEN } from "./week-trial";
import { getWeekTrialState } from "./week-trial-server";

const H = 3_600_000;
const AFTER_MS = H; // still filling in the card before this
const UNTIL_MS = 72 * H;
const QUIET_MS = 6 * H; // never right behind another email
export const WEEK_NUDGE_STEP = "week_trial";
const STOP = ["purchased", "paid_converted", "week_trial_started", "email_unsubscribed", "email_replied"];
const MAILS = ["email_sent", "rl_email_sent", "recovery_email_sent", "winback_email_sent"];

export function weekNudgeCopy(): { subject: string; preheader: string; paragraphs: string[] } {
  return {
    subject: "Your 7 free days with Ozzy",
    preheader: "You pay nothing today. Cancel before day 8 and you never pay.",
    paragraphs: [
      "Hi there,",
      "You asked for 7 free days with Ozzy, but the last step wasn't finished, so they haven't started yet. You can still start them with the button below.",
      `You pay $0 today. On day 8 your card is charged ${WEEK_TRIAL_FIRST} for your first month, then ${WEEK_TRIAL_THEN} every month until you cancel. Cancel before day 8 and you pay nothing. We'll email you ${WEEK_TRIAL_REMIND_DAYS} days before any charge.`,
      "Did something go wrong, or do you have a question? Just reply to this email.",
    ],
  };
}

/** Hourly cron. A failed send gives its claim back and is tried again next hour. */
export async function sendWeekTrialNudges(now = new Date()): Promise<{ sent: number; failed: number }> {
  const out = { sent: 0, failed: 0 };
  const secret = process.env.LIFECYCLE_EMAIL_SECRET ?? "";
  if (!secret || !(await systemEnabled(prisma, RECOVERY_SYSTEM))) return out;
  // Pre-check global free-week gate once instead of repeating per candidate workspace.
  const [flag, startedCount] = await Promise.all([
    prisma.adsFeatureFlag.findUnique({ where: { key: WEEK_TRIAL_FLAG }, select: { enabled: true } }),
    typeof prisma.adsEvent.count === "function" ? prisma.adsEvent.count({ where: { name: "week_trial_started" } }) : Promise.resolve(0),
  ]);
  if (flag?.enabled === false || startedCount >= WEEK_TRIAL_CAP) return out;
  const starts = await prisma.adsEvent.findMany({
    where: { name: "checkout_started", props: { path: ["kind"], equals: "week_trial" }, createdAt: { gte: new Date(now.getTime() - UNTIL_MS), lte: new Date(now.getTime() - AFTER_MS) } },
    orderBy: { createdAt: "desc" },
    select: { id: true, workspaceId: true },
  });
  const quietSince = new Date(now.getTime() - QUIET_MS);
  const seen = new Set<string>();
  for (const s of starts) {
    if (!s.workspaceId || seen.has(s.workspaceId)) continue;
    seen.add(s.workspaceId);
    const claimId = `week_nudge:${s.workspaceId}`;
    try {
      const ws = await prisma.adsWorkspace.findUnique({ where: { id: s.workspaceId }, select: { id: true, ownerId: true, suspendedAt: true, stripeSubscriptionId: true } });
      if (!ws || ws.suspendedAt || !(await getWeekTrialState(ws, now)).open) continue;
      const mine = await prisma.adsEvent.findMany({
        where: {
          AND: [
            { OR: [{ userId: ws.ownerId }, { workspaceId: ws.id }] },
            { OR: [{ name: { in: STOP } }, { id: claimId }, { name: { in: MAILS }, createdAt: { gte: quietSince } }] },
          ],
        },
        select: { id: true, name: true, createdAt: true },
      });
      // Unsubscribed, replied, paid or already reminded: no email. Another email just went out: next hour.
      if (mine.some((e) => STOP.includes(e.name) || e.id === claimId || (MAILS.includes(e.name) && now.getTime() - e.createdAt.getTime() < QUIET_MS))) continue;
      const [user, run] = await Promise.all([
        prisma.user.findUnique({ where: { id: ws.ownerId }, select: { email: true } }),
        prisma.adRun.findFirst({ where: { workspaceId: ws.id, isTrial: true, completedAt: { not: null } }, orderBy: { createdAt: "desc" }, select: { id: true } }),
      ]);
      const path = run ? saveLinkPath(run.id, now) : null;
      if (!user?.email || !path || isTestEmail(user.email) || (await shopifyBillingFor({ userId: ws.ownerId }))) continue;
      const base = appBaseUrl("https://www.komendly.com");
      const copy = weekNudgeCopy();
      const unsubscribeUrl = `${base}/api/ads/email-unsubscribe?t=${signEmailToken({ p: "unsub", u: ws.ownerId }, secret)}`;
      const href = `${withSystemUtm(`${base}${path}?offer=week`, RECOVERY_SYSTEM, { campaign: WEEK_NUDGE_STEP, medium: "email" })}#run-them`;
      const input = { appUrl: base, ...copy, cta: { label: WEEK_TRIAL_BUTTON, href }, unsubscribeUrl };
      // Claim first (fixed id = once ever), so two overlapping runs can't both send.
      await prisma.adsEvent.create({ data: { id: claimId, name: "recovery_email_sent", workspaceId: ws.id, userId: ws.ownerId, props: { system: RECOVERY_SYSTEM, billing: "ads", step: WEEK_NUDGE_STEP, checkoutKey: s.id, item: "offer:week_trial", subject: copy.subject, source: "fixed" } } });
      try {
        await sendAdsMail({ to: user.email, subject: copy.subject, text: renderLifecycleText(input), html: renderLifecycleHtml(input), headers: unsubscribeHeaders(unsubscribeUrl) });
        out.sent++;
      } catch (e) {
        await prisma.adsEvent.delete({ where: { id: claimId } }).catch(() => undefined);
        throw e;
      }
    } catch (e) {
      if ((e as { code?: string })?.code === "P2002") continue;
      out.failed++;
      console.error("[week-trial] nudge failed", s.workspaceId, e instanceof Error ? e.message : e);
    }
  }
  return out;
}
