// proof_checkin_d7 / proof_checkin_d14: "How did your ads do?" to people who really used their free ads (owner OK 2 Dec 2026).
// It is a question, not a testimonial ask: one tap on four honest answers. Only the "I had calls or leads" answer is
// invited to tell the story for our own site; every other answer gets private help and is never asked for praise.
// Everyone who completes the follow-up form gets the same thank-you (credits) whatever they say, and the email says so.
// Pure + no package imports (the engine imports it). Rules: no promised leads, sales or results; no fake proof; fixed
// plain text from Nolan (never the AI copywriter). Public review sites (Google, Trustpilot) are NOT used: those ban
// selective asking, so this system only collects for our own pages.
import type { LifecycleCandidate } from "./select";

export const PROOF_CHECKIN_KINDS = ["proof_checkin_d7", "proof_checkin_d14"] as const;
export type ProofCheckinKind = (typeof PROOF_CHECKIN_KINDS)[number];
export function isProofCheckinKind(kind: string): kind is ProofCheckinKind {
  return (PROOF_CHECKIN_KINDS as readonly string[]).includes(kind);
}

/** AdsFeatureFlag key. Off = nothing is sent (also in EMERGENCY_FLAGS). */
export const PROOF_CHECKIN_FLAG = "proof_checkin";

const H = 3_600_000;
const D = 24 * H;

export const PROOF_CHECKIN = {
  /** First send: Mon 7 Dec 2026 14:00 UTC (after Wave 1's fresh_m1 on 2 Dec and Cyber Week's last-day email on 4 Dec). */
  start: new Date("2026-12-07T14:00:00.000Z"),
  /** Each person's first send is spread over this many hours after the start. */
  spreadHours: 24,
  /** Days after the first download before the first check-in (time to post and see something). */
  afterDownloadDays: 7,
  /** The reminder: this many days after the first check-in, only if there was no answer. */
  reminderAfterDays: 7,
  /** Each email may go within this many days of its earliest time. */
  openDays: 3,
  /** Real use: downloaded this many ads, or downloaded on this many different days. */
  minDownloads: 3,
  minDownloadDays: 2,
  /** Fewer ready free ads than this = a thin pack: never ask. */
  minReadyAds: 6,
  /** Stricter than the shared 24h cap: no other mail to this person in the last 48h (owner rule). */
  minGapMs: 2 * D,
  /** Auto-brake: at least this many sent, and 2+ unsubscribes = at least this share of them, stops new sends. */
  brakeMinSent: 8,
  brakeMinUnsubs: 2,
  brakeShare: 0.08,
} as const;

/** Deterministic 0..n-1 from a string (FNV-1a), the same spread as select.ts (kept local: select.ts imports this file). */
function slot(id: string, n: number): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193) >>> 0;
  return h % n;
}

/** Anything that says this person had a rough time, so we never ask them for praise. */
export function hadRoughTime(c: Pick<LifecycleCandidate, "failedTrialRunId" | "trialBlocked" | "readyAdCount" | "roughSignal">): boolean {
  return Boolean(c.failedTrialRunId) || Boolean(c.trialBlocked) || c.readyAdCount < PROOF_CHECKIN.minReadyAds || Boolean(c.roughSignal);
}

/** Who may get the check-in. Paid, test, unsubscribed and replied people are already excluded by select.ts suppressedFor. */
export function proofCheckinAudience(c: LifecycleCandidate): boolean {
  if (!c.adsSignup || c.paid || c.unlockBoughtAt) return false;
  if (!c.firstDownloadAt) return false;
  if (hadRoughTime(c)) return false;
  if (c.proofAnswered) return false;
  const real = (c.downloadCount ?? 0) >= PROOF_CHECKIN.minDownloads || (c.downloadDays ?? 0) >= PROOF_CHECKIN.minDownloadDays;
  return real;
}

/** The send windows: the check-in, then (only if the check-in went out and nobody answered) one reminder. */
export function proofCheckinWindows(c: LifecycleCandidate): Array<{ kind: ProofCheckinKind; from: Date; until: Date }> {
  if (!proofCheckinAudience(c) || !c.firstDownloadAt) return [];
  const first = new Date(Math.max(c.firstDownloadAt.getTime() + PROOF_CHECKIN.afterDownloadDays * D, PROOF_CHECKIN.start.getTime() + slot(c.userId, PROOF_CHECKIN.spreadHours) * H));
  const out: Array<{ kind: ProofCheckinKind; from: Date; until: Date }> = [{ kind: "proof_checkin_d7", from: first, until: new Date(first.getTime() + PROOF_CHECKIN.openDays * D) }];
  const sent = c.sent.find((s) => s.kind === "proof_checkin_d7");
  if (sent) {
    const from = new Date(sent.at.getTime() + PROOF_CHECKIN.reminderAfterDays * D);
    out.push({ kind: "proof_checkin_d14", from, until: new Date(from.getTime() + PROOF_CHECKIN.openDays * D) });
  }
  return out;
}

/** Pure brake: true = stop sending the check-in. `sends` and `unsubs` are the people (and times) from the last weeks. */
export function proofBrake(sends: ReadonlyArray<{ userId: string; at: Date }>, unsubs: ReadonlyArray<{ userId: string; at: Date }>): boolean {
  const sentTo = new Map<string, Date>();
  for (const s of sends) {
    const prev = sentTo.get(s.userId);
    if (!prev || s.at < prev) sentTo.set(s.userId, s.at);
  }
  if (sentTo.size < PROOF_CHECKIN.brakeMinSent) return false;
  const gone = new Set(unsubs.filter((u) => { const at = sentTo.get(u.userId); return at !== undefined && u.at >= at; }).map((u) => u.userId));
  return gone.size >= PROOF_CHECKIN.brakeMinUnsubs && gone.size / sentTo.size >= PROOF_CHECKIN.brakeShare;
}

export interface ProofCheckinEmailInput {
  kind: ProofCheckinKind;
  firstName: string | null;
  brandName: string | null;
  /** Signed one-tap link (the page shows the four answers; opening it records nothing). */
  answerUrl: string;
  unsubscribeUrl: string;
}

export function proofCheckinEmail(i: ProofCheckinEmailInput): { subject: string; text: string } {
  const hi = `Hi ${i.firstName?.trim() || "there"},`;
  const brand = i.brandName?.trim() || null;
  const sign = ["", "Nolan", "", "--", `Don't want these emails? Unsubscribe: ${i.unsubscribeUrl}`];
  const thanks = "If you want to say more, there's a short form after the tap. Write a few lines or send a short phone video, and I'll add 20 free credits to your account as a thank-you. You get them whatever you say, good or bad.";
  if (i.kind === "proof_checkin_d14") {
    return {
      subject: "Did your ads do anything?",
      text: [hi, "", `A week ago I asked how your ads${brand ? ` for ${brand}` : ""} did. If you haven't had a minute, one tap is all it takes:`, i.answerUrl, "", "Any honest answer helps me, even \"they weren't right\".", "", thanks, ...sign].join("\n"),
    };
  }
  return {
    subject: `How did your ads do${i.firstName?.trim() ? `, ${i.firstName.trim()}` : ""}?`,
    text: [hi, "", `You downloaded your free ads${brand ? ` for ${brand}` : ""} about a week ago. I'd like to know how they did.`, "", "One tap, no typing:", i.answerUrl, "", "Did you post them? Did they bring any calls or leads? Or were they not right for your business? Any honest answer helps me.", "", thanks, ...sign].join("\n"),
  };
}
