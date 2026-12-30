// IMAP poll of each outbound mailbox (~5 min): DSN bounces -> suppress + mark bounced; ARF complaints -> suppress +
// mark complained; human replies -> replies.ts (intent, auto-answer or founder alert, suppression). Only messages after the stored UID are read; nothing is deleted or moved.
import { createHash } from "node:crypto";
import { ImapFlow } from "imapflow";
import { autoPauseMailbox, MAILBOX_FAIL_LIMIT, mapPool } from "./mailboxes";
import { errMsg, log } from "./log";
import { guardImap } from "./imap-guard";
import { classifyInbound, type InboundClass } from "../../src/lib/ads/outbound/inbound";
import type { MailboxEnv } from "../../src/lib/ads/outbound/policy";
import { handleReply, recordInboundReply, suppress, type ReplyDeps } from "./replies";
import { bumpDaily } from "./settings";
import type { Db } from "./db";
import { isWarmupMessageId, warmupSecretOf } from "./warmup";

export type { AlertFn } from "./replies";

export interface InboundDeps extends Omit<ReplyDeps, "mailbox"> {
  now?: () => Date;
  /** Peer warm-up Message-ID secret (warmup.ts); default from env. Warm-up mail is never treated as a reply. */
  warmupSecret?: string;
}

export function messageIdOf(raw: string): string | null {
  const head = raw.slice(0, Math.max(0, raw.search(/\r?\n\r?\n/)) || raw.length);
  return head.match(/^Message-ID:\s*(<[^>\s]+>)/im)?.[1] ?? null;
}

/** Apply one classified inbound message. Returns what it did (for logs/tests). */
export async function applyInbound(d: InboundDeps, mailbox: MailboxEnv | null, mailboxId: string, c: InboundClass, inboundMessageId: string | null = null): Promise<string> {
  const { db } = d;
  const now = d.now?.() ?? new Date();
  const record = (leadId: string | null, workspaceId: string | null) => recordInboundReply(db, c, { mailbox: mailbox?.address ?? null, leadId, workspaceId, inboundMessageId, now });
  if (c.kind === "auto_reply") {
    // Automated (autoresponder, helpdesk ticket, challenge): kept in the web inbox with auto=true when it answers one of
    // our emails, never touches the lead (no repliedAt, the sequence continues, nothing is counted as a reply).
    const send = c.refs.length ? await db.outboundSend.findFirst({ where: { messageId: { in: c.refs } }, include: { lead: true } }) : null;
    const known = send?.lead ?? (c.fromAddress ? await db.outboundLead.findFirst({ where: { email: c.fromAddress } }) : null);
    if (known) await record(known.id, known.workspaceId ?? null);
    return c.kind;
  }
  if (c.kind === "other") {
    // Not threaded and no "Re:": kept in the web inbox only when it comes from a known lead (the rest is mostly spam).
    const known = c.fromAddress ? await db.outboundLead.findFirst({ where: { email: c.fromAddress } }) : null;
    if (known) await record(known.id, known.workspaceId ?? null);
    return c.kind;
  }
  const send = c.refs.length ? await db.outboundSend.findFirst({ where: { messageId: { in: c.refs } }, include: { lead: true } }) : null;
  const leadEmail = c.kind === "bounce" ? c.failedRecipient : c.fromAddress;
  const lead = send?.lead ?? (leadEmail ? await db.outboundLead.findFirst({ where: { email: leadEmail } }) : null);
  // Every human reply goes to the web inbox (AdsEvent email_replied) before anything else, matched or not.
  if (c.kind === "reply" || c.kind === "unsubscribe") await record(lead?.id ?? null, lead?.workspaceId ?? null);
  if (!lead) return `${c.kind}: no matching lead`;
  const sendId = send?.id ?? (await db.outboundSend.findFirst({ where: { leadId: lead.id, kind: "sequence" }, orderBy: { sentAt: "desc" }, select: { id: true } }))?.id;
  if (c.kind === "bounce") {
    await suppress(db, lead.email, "email", "bounce");
    const newlyBounced = sendId
      ? (await db.outboundSend.updateMany({ where: { id: sendId, bounced: false }, data: { bounced: true } })).count > 0
      : true;
    await db.outboundLead.update({ where: { id: lead.id }, data: { status: "bounced" } });
    if (newlyBounced) {
      await db.outboundMailbox.update({ where: { id: mailboxId }, data: { bouncedTotal: { increment: 1 } } });
      await bumpDaily(db, now, { bounces: 1 });
    }
    return "bounce";
  }
  if (c.kind === "complaint") {
    await suppress(db, lead.domain, "domain", "complaint");
    const newlyComplained = sendId
      ? (await db.outboundSend.updateMany({ where: { id: sendId, complained: false }, data: { complained: true } })).count > 0
      : true;
    await db.outboundLead.update({ where: { id: lead.id }, data: { status: "complained" } });
    if (newlyComplained) {
      await db.outboundMailbox.update({ where: { id: mailboxId }, data: { complainedTotal: { increment: 1 } } });
      await bumpDaily(db, now, { complaints: 1 });
    }
    return "complaint";
  }
  return handleReply({ ...d, mailbox }, { lead, sendId, mailboxId, c, inboundMessageId });
}

/**
 * What to read on this poll. Only a mailbox that was never polled (no lastPolledAt) starts from "now" and skips its
 * history. imapLastUid 0 alone is NOT "never polled": an empty new mailbox stays at 0, and treating every poll of it as
 * a first run silently skipped the first message it ever received (opt-outs and bounces went unread, Dec 2026).
 */
export function pollPlan(row: { imapLastUid: number; lastPolledAt: Date | null }, uidNext: number | null): { fetchFrom: number | null; baseline: number } {
  const last = Math.max(0, uidNext === null ? row.imapLastUid : uidNext - 1);
  if (row.imapLastUid === 0 && !row.lastPolledAt) return { fetchFrom: null, baseline: last };
  if (uidNext !== null && uidNext - 1 <= row.imapLastUid) return { fetchFrom: null, baseline: row.imapLastUid };
  return { fetchFrom: row.imapLastUid + 1, baseline: row.imapLastUid };
}

/** Poll one mailbox for new messages since imapLastUid. */
export async function pollMailbox(d: InboundDeps, m: MailboxEnv): Promise<{ seen: number; actions: string[] }> {
  const { db } = d;
  const row = await db.outboundMailbox.findUnique({ where: { address: m.address } });
  if (!row) return { seen: 0, actions: [] };
  const client = guardImap(new ImapFlow({ host: m.imapHost, port: m.imapPort, secure: m.imapPort === 993, auth: { user: m.user, pass: m.appPassword }, logger: false, connectionTimeout: 20_000, greetingTimeout: 20_000, socketTimeout: 120_000 }), m.address);
  const actions: string[] = [];
  let maxUid = row.imapLastUid;
  let seen = 0;
  let connected = false;
  const fetched: Array<{ uid: number; raw: string }> = [];
  try {
    await client.connect();
    connected = true;
    const lock = await client.getMailboxLock("INBOX");
    try {
      const status = await client.status("INBOX", { uidNext: true });
      const plan = pollPlan(row, status ? (status.uidNext ?? null) : null);
      maxUid = plan.baseline;
      if (plan.fetchFrom !== null) {
        for await (const msg of client.fetch(`${plan.fetchFrom}:*`, { uid: true, source: { maxLength: 262_144 } }, { uid: true })) {
          if (msg.uid <= row.imapLastUid) continue;
          maxUid = Math.max(maxUid, msg.uid);
          seen++;
          fetched.push({ uid: msg.uid, raw: msg.source?.toString("utf8") ?? "" });
          if (fetched.length >= 100) break;
        }
      }
    } finally {
      lock.release();
    }
  } finally {
    if (connected) {
      let t: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        client.logout().catch(() => client.close()),
        new Promise<void>((res) => { t = setTimeout(() => { client.close(); res(); }, 5_000); t.unref?.(); }),
      ]).finally(() => { if (t) clearTimeout(t); });
    } else client.close();
  }
  fetched.sort((a, b) => a.uid - b.uid);
  const warmupSecret = d.warmupSecret ?? warmupSecretOf();
  for (const { uid, raw } of fetched) {
    const mid = messageIdOf(raw);
    if (isWarmupMessageId(mid, warmupSecret)) {
      actions.push("warmup");
    } else {
      actions.push(await applyInbound(d, m, row.id, classifyInbound(raw.slice(0, 200_000)), mid));
    }
    await db.outboundMailbox.update({ where: { id: row.id }, data: { imapLastUid: uid } });
  }
  await db.outboundMailbox.update({ where: { id: row.id }, data: { imapLastUid: maxUid, lastPolledAt: new Date() } });
  return { seen, actions };
}

// ---------------------------------------------------------------------------
// Staggered polling for hundreds of mailboxes

export const IMAP_BASE_MS = 10 * 60_000;
export const IMAP_JITTER_MS = 5 * 60_000;
export const IMAP_PER_TICK = 30;
export const IMAP_CONCURRENCY = 6;
const POLL_INTERVAL_CACHE = new Map<string, number>();
const POLL_INTERVAL_CACHE_MAX = 2_000;

/** Each mailbox's own poll interval: 10-15 min, fixed per address, so polls spread out instead of firing together. */
export function pollIntervalMs(address: string): number {
  let cached = POLL_INTERVAL_CACHE.get(address);
  if (cached === undefined) {
    cached = IMAP_BASE_MS + (createHash("sha256").update(address).digest().readUInt32BE(0) / 2 ** 32) * IMAP_JITTER_MS;
    if (POLL_INTERVAL_CACHE.size >= POLL_INTERVAL_CACHE_MAX) {
      const oldest = POLL_INTERVAL_CACHE.keys().next().value;
      if (oldest !== undefined) POLL_INTERVAL_CACHE.delete(oldest);
    }
    POLL_INTERVAL_CACHE.set(address, cached);
  }
  return cached;
}

/** Mailboxes due for a poll, most overdue first, at most `max`. Never polled = due now. */
export function duePolls<T extends { address: string; lastPolledAt: Date | null }>(boxes: readonly T[], now: Date, max = IMAP_PER_TICK): T[] {
  return boxes
    .map((b) => ({ b, due: (b.lastPolledAt?.getTime() ?? 0) + pollIntervalMs(b.address) }))
    .filter((x) => x.due <= now.getTime())
    .sort((a, z) => a.due - z.due || a.b.address.localeCompare(z.b.address))
    .slice(0, max)
    .map((x) => x.b);
}

type PollBox = MailboxEnv & { id: string; row: { lastPolledAt: Date | null; paused?: boolean; pausedReason?: string | null } };
const IMAP_PAUSE = "imap poll failed";

/**
 * Poll the due mailboxes with a concurrency pool; a failing mailbox is stamped too so it waits its interval before a
 * retry. `fails` counts consecutive failures per mailbox: at MAILBOX_FAIL_LIMIT the box is auto-paused (pause decision
 * with the error text -> founder alert), and a box paused for this resumes on its next good poll.
 */
export async function pollDue(d: InboundDeps, boxes: ReadonlyArray<PollBox>, now: Date, fails: Map<string, number> = new Map()): Promise<Array<{ mailbox: string; seen: number; error?: string }>> {
  const due = duePolls(boxes.map((b) => ({ ...b, lastPolledAt: b.row.lastPolledAt })), now);
  const res = await mapPool(due, IMAP_CONCURRENCY, (m) => pollMailbox(d, m));
  const out: Array<{ mailbox: string; seen: number; error?: string }> = [];
  for (let i = 0; i < due.length; i++) {
    const m = due[i] as (typeof due)[number];
    const r = res[i];
    if (r instanceof Error) {
      await d.db.outboundMailbox.update({ where: { id: m.id }, data: { lastPolledAt: now } }).catch(() => undefined);
      const error = r.message.slice(0, 200);
      const n = (fails.get(m.id) ?? 0) + 1;
      fails.set(m.id, n);
      out.push({ mailbox: m.address, seen: 0, error: `${error} (${n} in a row)` });
      if (n >= MAILBOX_FAIL_LIMIT && !m.row.paused) {
        await autoPauseMailbox(d.db, m, `${IMAP_PAUSE} ${n} times in a row, so its replies, bounces and complaints are not read (${error})`).catch((e: unknown) => log("warn", "kly imap auto-pause failed", { mailbox: m.address, error: errMsg(e) }));
      }
      continue;
    }
    fails.delete(m.id);
    if (m.row.paused && m.row.pausedReason?.startsWith(`auto: ${IMAP_PAUSE}`)) {
      await d.db.outboundMailbox.update({ where: { id: m.id }, data: { paused: false, pausedReason: null } });
      await d.db.klyDecision.create({ data: { kind: "resume", summary: `Resumed ${m.address}: its IMAP poll works again.`, data: { mailbox: m.address } } });
      m.row.paused = false;
      m.row.pausedReason = null;
    }
    if (r) out.push({ mailbox: m.address, seen: r.seen });
  }
  return out;
}
