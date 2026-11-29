// Founder alert bookkeeping that survives restarts: one EngineHeartbeat row ("kly:alerts", kind "cursor") holds how far
// the pause-decision alerts got (alertedUntil) and when each deduped notice was last emailed. Everything here marks an
// alert done only AFTER the send succeeded, so a failed send is retried on the next tick.
import type { Prisma } from "@prisma/client";
import type { Db } from "./db";
import { errMsg, log } from "./log";
import type { AlertFn } from "./replies";

export const NOTICE_HEARTBEAT_ID = "kly:alerts";
export const NOTICE_EVERY_MS = 24 * 3_600_000;

export interface NoticeMeta {
  /** Pause/budget KlyDecision rows up to this ISO time were emailed. */
  alertedUntil?: string;
  /** Notice key -> ISO time it was last emailed. */
  sent?: Record<string, string>;
}

export async function readNotices(db: Db): Promise<NoticeMeta> {
  try {
    const row = await db.engineHeartbeat.findUnique({ where: { id: NOTICE_HEARTBEAT_ID } });
    const m = row?.meta;
    return m && typeof m === "object" && !Array.isArray(m) ? (m as NoticeMeta) : {};
  } catch {
    return {};
  }
}

export async function writeNotices(db: Db, patch: NoticeMeta): Promise<void> {
  try {
    const cur = await readNotices(db);
    const meta = { ...cur, ...patch, sent: { ...cur.sent, ...patch.sent } } as Prisma.InputJsonValue;
    await db.engineHeartbeat.upsert({ where: { id: NOTICE_HEARTBEAT_ID }, create: { id: NOTICE_HEARTBEAT_ID, kind: "cursor", ok: true, message: "founder alert cursor", meta }, update: { meta } });
  } catch (e) {
    log("warn", "kly alert cursor not saved", { error: errMsg(e) });
  }
}

/** Pure: may notice `key` be emailed again (never sent, or last sent at least `everyMs` ago)? */
export function noticeDue(meta: NoticeMeta, key: string, now: Date, everyMs = NOTICE_EVERY_MS): boolean {
  const at = meta.sent?.[key];
  return !at || now.getTime() - new Date(at).getTime() >= everyMs;
}

/**
 * Email the founder once per `everyMs` per key. Returns true when sent. A failed send is logged and NOT marked, so the
 * next tick tries again.
 */
export async function founderNotice(db: Db, alert: AlertFn, key: string, subject: string, text: string, now: Date, everyMs = NOTICE_EVERY_MS): Promise<boolean> {
  if (!noticeDue(await readNotices(db), key, now, everyMs)) return false;
  try {
    await alert(subject, text);
  } catch (e) {
    log("warn", "kly founder alert failed (retried next tick)", { key, error: errMsg(e) });
    return false;
  }
  await writeNotices(db, { sent: { [key]: now.toISOString() } });
  return true;
}

const ADMIN = "https://www.komendly.com/admin/ads/outbound";

/** Pure: the plain next step for one pause/budget decision summary (what Nolan does, or that Kly lifts it itself). */
export function pauseNextStep(summary: string): string {
  const domain = summary.match(/^Paused every mailbox on ([^:\s]+):/)?.[1];
  const mailbox = summary.match(/^Paused (?:mailbox|cold sending from) ([^:\s]+):/)?.[1];
  const listed = summary.match(/listed on ([^.]+)/)?.[1];
  if (domain && listed) {
    return /spamhaus/i.test(listed)
      ? `Request delisting at https://check.spamhaus.org/ for ${domain}; Kly keeps it paused until clean.`
      : `Request delisting from ${listed} for ${domain}; Kly keeps it paused until every list is clean.`;
  }
  if (domain && /broken DNS/i.test(summary)) return `Fix the DNS records named above for ${domain} at its DNS host (Maildoso domain settings); Kly resumes it by itself once the next check is clean.`;
  if (domain && /landed in spam/i.test(summary)) return `Kly does not lift this one: check ${domain}'s DNS and recent copy, then un-pause the domain at ${ADMIN}.`;
  if (mailbox && /smtp login failed/i.test(summary)) return `Check ${mailbox} in Maildoso (active, password not reset). Kly re-syncs Maildoso passwords every 6 h (or run: cd kly && set -a; . ../.env.local; set +a; npx tsx scripts/maildoso-sync.ts); it retries the mailbox after the cool-down, or un-pause it at ${ADMIN}. Its unsent leads went to other mailboxes.`;
  if (mailbox && /imap/i.test(summary)) return `Replies, bounces and complaints to ${mailbox} are not being read. Check the mailbox in Maildoso (active, password, IMAP host/port). Kly resumes it by itself when a poll succeeds.`;
  if (mailbox && /warm-up emails landed in spam/i.test(summary)) return `Nothing to do now: warm-up keeps running and Kly resumes ${mailbox} when its spam placement drops.`;
  if (mailbox && /complaint/i.test(summary)) return `Kly resumes ${mailbox} after the complaint cool-down. Any complaint also stops all cold sending (see the governor alert for how to resume).`;
  if (mailbox && /bounce/i.test(summary)) return `Kly resumes ${mailbox} after the bounce cool-down. If it keeps happening, check the lead source and the email checker (kly/src/verify.ts).`;
  if (/monthly budget reached/i.test(summary)) return `New gifts and discovery wait for next month, or raise the monthly budget at ${ADMIN}. Sending continues.`;
  if (/Codex weekly usage/i.test(summary)) return "Lifts by itself when Codex weekly usage resets. Sending continues.";
  if (/^Switched warm-up off/i.test(summary)) return `Fix delivery (see above), then turn warm-up back on at ${ADMIN}.`;
  return `Details: ${ADMIN}`;
}
