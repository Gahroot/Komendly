// Proactive success touches (pure): WHICH useful email a subscriber should get now, triggered by their state, and
// every gate that stops it. One useful thing per email; at most 2 a week; never within 48h of ANY other email we sent
// them (lifecycle, weekly drop, founder/care notes, ops replies); none before the founder's quiet date; opt-outs win.
import type { Niche } from "./niche";

export type TouchKind = "renewal_recap" | "weekly_ready" | "start_here" | "niche_help" | "quiet_checkin";
export const TOUCH_KINDS: readonly TouchKind[] = ["renewal_recap", "weekly_ready", "start_here", "niche_help", "quiet_checkin"];
export const TOUCH_CAPS = { cooldownMs: 48 * 3_600_000, maxPerWeek: 2, weekMs: 7 * 86_400_000, quietCheckinGapDays: 14, repliedPauseMs: 3 * 86_400_000 } as const;
const DAY = 86_400_000;

export interface TouchState {
  now: Date;
  paidAt: Date | null;
  renewsAt: Date | null;
  readySincePaid: number;
  keptSincePaid: number;
  verifiedService?: boolean;
  lastActiveAt: Date | null;
  /** Latest finished weekly drop. */
  weekly: { runId: string; finishedAt: Date; ready: number; promised: number; emailed: boolean } | null;
  niche: Niche;
  unsubscribed: boolean;
  testUser: boolean;
  /** Their latest email to us (the ops agent owns that conversation for a few days). */
  repliedAt: Date | null;
  /** Every email we sent them (any system), newest first. */
  mails: { at: Date; kind: string }[];
  /** Success touches already sent: dedupe keys + times. */
  touches: { key: string; kind: TouchKind; at: Date }[];
  quietUntil: Date;
}

export interface TouchCandidate { kind: TouchKind; key: string; reason: string }
export interface TouchDecision { touch: TouchCandidate | null; candidates: TouchCandidate[]; blockedBy: string[]; nextAllowedAt: Date | null }

export function touchCandidates(s: TouchState): TouchCandidate[] {
  const t = s.now.getTime();
  const out: TouchCandidate[] = [];
  const sent = new Set(s.touches.map((x) => x.key));
  const add = (c: TouchCandidate) => { if (!sent.has(c.key)) out.push(c); };
  const sincePaid = s.paidAt ? (t - s.paidAt.getTime()) / DAY : null;
  if (s.renewsAt) {
    const left = (s.renewsAt.getTime() - t) / DAY;
    if (left >= 4 && left <= 7) add({ kind: "renewal_recap", key: `renewal:${s.renewsAt.toISOString().slice(0, 10)}`, reason: `Renews in ${Math.ceil(left)} days: recap of what this month delivered + ask what would make it more useful.` });
  }
  if (s.weekly && !s.weekly.emailed && s.weekly.ready > 0 && t - s.weekly.finishedAt.getTime() <= 3 * DAY) {
    add({ kind: "weekly_ready", key: `weekly:${s.weekly.runId}`, reason: `Weekly drop finished with ${s.weekly.ready} of ${s.weekly.promised} ads and no "ready" email went out.` });
  }
  if (!s.verifiedService && sincePaid !== null && sincePaid >= 1 && s.keptSincePaid === 0 && s.readySincePaid >= 3) {
    add({ kind: "start_here", key: `start:${s.paidAt?.toISOString().slice(0, 10)}`, reason: `${s.readySincePaid} ads ready since paying, none downloaded yet: point to the 3 best to start with.` });
  }
  if (s.niche && sincePaid !== null && sincePaid >= 2) add({ kind: "niche_help", key: `niche:${s.niche}`, reason: `Regulated niche (${s.niche}): wording that keeps ads within Meta's personal-attributes rule.` });
  const quiet = s.lastActiveAt ? (t - s.lastActiveAt.getTime()) / DAY : null;
  const lastCheckin = Math.max(0, ...s.touches.filter((x) => x.kind === "quiet_checkin").map((x) => x.at.getTime()));
  if (!s.verifiedService && quiet !== null && quiet >= 7 && t - lastCheckin >= TOUCH_CAPS.quietCheckinGapDays * DAY) {
    add({ kind: "quiet_checkin", key: `quiet:${s.now.toISOString().slice(0, 10)}`, reason: `No activity for ${Math.floor(quiet)} days: short check-in.` });
  }
  return out;
}

export function decideTouch(s: TouchState): TouchDecision {
  const candidates = touchCandidates(s);
  const t = s.now.getTime();
  const blockedBy: string[] = [];
  let next = 0;
  if (s.unsubscribed) blockedBy.push("unsubscribed");
  if (s.testUser) blockedBy.push("test_user");
  if (s.repliedAt && t - s.repliedAt.getTime() < TOUCH_CAPS.repliedPauseMs) { blockedBy.push("replied_recently (ops agent owns the conversation)"); next = Math.max(next, s.repliedAt.getTime() + TOUCH_CAPS.repliedPauseMs); }
  if (t < s.quietUntil.getTime()) { blockedBy.push(`quiet_period until ${s.quietUntil.toISOString()}`); next = Math.max(next, s.quietUntil.getTime()); }
  const lastMail = Math.max(0, ...s.mails.map((m) => m.at.getTime()));
  if (lastMail && t - lastMail < TOUCH_CAPS.cooldownMs) { blockedBy.push(`cooldown_48h (last email ${new Date(lastMail).toISOString()})`); next = Math.max(next, lastMail + TOUCH_CAPS.cooldownMs); }
  const week = s.touches.filter((x) => t - x.at.getTime() < TOUCH_CAPS.weekMs).sort((a, b) => a.at.getTime() - b.at.getTime());
  if (week.length >= TOUCH_CAPS.maxPerWeek) { blockedBy.push("max_2_per_week"); next = Math.max(next, (week[0]?.at.getTime() ?? t) + TOUCH_CAPS.weekMs); }
  if (!candidates.length) return { touch: null, candidates, blockedBy, nextAllowedAt: null };
  return { touch: blockedBy.length ? null : candidates[0] ?? null, candidates, blockedBy, nextAllowedAt: blockedBy.length ? new Date(next || t) : null };
}
