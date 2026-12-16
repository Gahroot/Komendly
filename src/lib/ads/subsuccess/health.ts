// Subscriber health score (pure): 100 = thriving. Built only from real signals; every point lost has a plain reason
// so the admin sees WHY a subscriber may churn. Bands: healthy >= 75, watch 50-74, at_risk < 50.
export interface HealthSignals {
  now: Date;
  paidAt: Date | null;
  renewsAt: Date | null;
  /** Next charge is higher than what they paid (e.g. $97 first month -> $197). */
  priceStepAtRenewal: boolean;
  lastActiveAt: Date | null;
  logins30d: number;
  /** Recent provider payment linked by explicit reference to an inquiry Ozzy served before payment. Not incremental lift. */
  verifiedService?: boolean;
  /** Ads ready since they paid (packs + weekly drops). */
  readySincePaid: number;
  /** Downloads/approvals/copies since they paid. */
  keptSincePaid: number;
  kept14d: number;
  coachUses30d: number;
  studioUses30d: number;
  bonusViews30d: number;
  emailClicks30d: number;
  replies30d: number;
  billingViews7d: number;
  cancelIntent30d: number;
  paymentFailed30d: number;
  pastDue: boolean;
  unsubscribed: boolean;
  /** Promised ads still missing across this month's packs/drops. */
  deliveryShort: number;
}

export type HealthBand = "healthy" | "watch" | "at_risk";
export interface HealthReason { code: string; points: number; text: string }
export interface Health { score: number; band: HealthBand; reasons: HealthReason[]; positives: string[] }

const DAY = 86_400_000;
const days = (a: Date, b: Date) => (a.getTime() - b.getTime()) / DAY;

export function healthScore(s: HealthSignals): Health {
  const reasons: HealthReason[] = [];
  const positives: string[] = [];
  const lose = (code: string, points: number, text: string) => reasons.push({ code, points, text });
  const sincePaid = s.paidAt ? days(s.now, s.paidAt) : null;

  if (s.cancelIntent30d > 0) lose("cancel_intent", 35, "Opened the cancel flow in the last 30 days.");
  if (s.pastDue || s.paymentFailed30d > 0) lose("payment_failed", 30, s.pastDue ? "Subscription is past due (payment failed)." : "A payment failed in the last 30 days.");
  if (s.verifiedService) positives.push("A recent provider payment references an inquiry Ozzy served before payment.");
  if (!s.verifiedService && sincePaid !== null && sincePaid >= 1 && s.keptSincePaid === 0) {
    lose("nothing_kept", sincePaid >= 7 ? 25 : 15, `Has not downloaded, approved or copied any ad since paying ${Math.floor(sincePaid)} day(s) ago (${s.readySincePaid} ready).`);
  }
  const quiet = s.verifiedService ? null : s.lastActiveAt ? days(s.now, s.lastActiveAt) : sincePaid;
  if (quiet !== null && quiet >= 14) lose("quiet_14d", 25, `No activity for ${Math.floor(quiet)} days.`);
  else if (quiet !== null && quiet >= 7) lose("quiet_7d", 15, `No activity for ${Math.floor(quiet)} days.`);
  else if (quiet !== null && quiet >= 3) lose("quiet_3d", 5, `No activity for ${Math.floor(quiet)} days.`);
  if (s.billingViews7d > 0) lose("billing_views", 10, `Looked at billing/pricing ${s.billingViews7d} time(s) in the last 7 days.`);
  if (s.deliveryShort > 0) lose("delivery_short", Math.min(20, 10 * s.deliveryShort), `${s.deliveryShort} promised ad(s) missing from this month's packs/drops.`);
  const toRenewal = s.renewsAt ? days(s.renewsAt, s.now) : null;
  if (toRenewal !== null && toRenewal >= 0 && toRenewal <= 7 && s.priceStepAtRenewal) lose("renewal_price_step", 10, `Renews in ${Math.ceil(toRenewal)} day(s) at a higher price than the first month.`);
  else if (!s.verifiedService && toRenewal !== null && toRenewal >= 0 && toRenewal <= 7 && s.keptSincePaid === 0) lose("renewal_unused", 10, `Renews in ${Math.ceil(toRenewal)} day(s) and has not used the ads yet.`);
  if (!s.verifiedService && sincePaid !== null && sincePaid >= 3 && s.coachUses30d + s.studioUses30d + s.bonusViews30d === 0) lose("no_extras", 5, "Has not tried Ad Coach, Studio or the bonuses yet.");
  if (s.unsubscribed) lose("unsubscribed", 5, "Unsubscribed from our emails (we can't reach out by email).");

  let bonus = 0;
  if (s.kept14d > 0) { bonus += 5; positives.push(`Kept ${s.kept14d} ad(s) in the last 14 days.`); }
  if (s.replies30d > 0) { bonus += 5; positives.push(`Replied to us ${s.replies30d} time(s).`); }
  if (s.logins30d >= 3) { bonus += 3; positives.push(`Logged in ${s.logins30d} times in 30 days.`); }
  if (s.coachUses30d + s.studioUses30d > 0) { bonus += 3; positives.push("Uses Ad Coach or Studio."); }
  if (s.emailClicks30d > 0) positives.push(`Clicked ${s.emailClicks30d} of our emails in 30 days.`);

  // Logins, clicks and replies never substitute for service after a full week.
  if (!s.verifiedService && sincePaid !== null && sincePaid >= 7 && !s.kept14d) {
    const points = 100 - reasons.reduce((n, r) => n + r.points, 0) + bonus;
    lose("no_recent_value", Math.max(0, points - 74), "No ad kept in 14 days or recent payment linked to a served inquiry. Review service delivery.");
  }
  const score = Math.max(0, Math.min(100, 100 - reasons.reduce((n, r) => n + r.points, 0) + bonus));
  reasons.sort((a, b) => b.points - a.points);
  return { score, band: score >= 75 ? "healthy" : score >= 50 ? "watch" : "at_risk", reasons, positives };
}
