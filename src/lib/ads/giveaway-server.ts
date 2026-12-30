// Giveaway, server side: entries (AdsEvent giveaway_entered, one per user), the entrant's status, the public winner
// line and the emails (AdsFeatureFlag giveaway_emails, default OFF, in EMERGENCY_FLAGS). Pure logic: ./giveaway.ts.
import type { AdsWorkspace, User } from "@prisma/client";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { FIRST_TOUCH_COOKIE, LAST_TOUCH_COOKIE, parseFirstTouch, withLastTouchUtm } from "@/lib/analytics/first-touch";
import { appBaseUrl, sendAdsMail } from "./mailer";
import { isPaidWorkspace } from "./billing-gates";
import { DEFAULT_POSTAL_ADDRESS } from "./outbound/copy";
import { renderLifecycleHtml, renderLifecycleText, unsubscribeHeaders } from "./lifecycle/template";
import { signEmailToken } from "./lifecycle/tokens";
import { DRAW_AT, GIVEAWAY_COOKIE, GIVEAWAY_EMAILS_FLAG, GIVEAWAY_EVENTS, GIVEAWAY_KEY, isRunnerUpWindow } from "./giveaway-config";
import { parseGiveawayCookie, postDrawEmails, recordGiveawayEntry, type EntryResult, type EntryStore, type GiveawayEmailKind } from "./giveaway";
import { giveawayEmail } from "./giveaway-emails";

const MAX_SENDS_PER_RUN = 300;

export const giveawayEntryStore: EntryStore = {
  locked: (userId, fn) =>
    prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`giveaway_entry:${userId}`}))`;
      return fn({
        findEntry: (u) => tx.adsEvent.findFirst({ where: { name: GIVEAWAY_EVENTS.entered, userId: u }, select: { id: true } }),
        createEntry: (row) => tx.adsEvent.create({ data: { name: GIVEAWAY_EVENTS.entered, userId: row.userId, workspaceId: row.workspaceId, props: row.props as object }, select: { id: true } }),
      });
    }),
};

/** Records the entry (idempotent per user) and, when it is new, the confirmation email (flag-gated, never throws). */
export async function enterGiveaway(o: { user: Pick<User, "id" | "email">; workspace: Pick<AdsWorkspace, "id">; entry: unknown; firstTouch: unknown; via: string }, now: Date = new Date()): Promise<EntryResult> {
  const result = await recordGiveawayEntry(giveawayEntryStore, { userId: o.user.id, workspaceId: o.workspace.id, entry: o.entry, firstTouch: o.firstTouch, via: o.via }, now);
  if (result.status === "created") await sendGiveawayEmail("entry", o.user).catch((e) => console.warn("[giveaway] entry email failed", e instanceof Error ? e.message : e));
  return result;
}

/** First/last touch from the request cookies, as sign-up stores it. */
export function firstTouchFrom(get: (name: string) => string | undefined): unknown {
  return withLastTouchUtm(parseFirstTouch(get(FIRST_TOUCH_COOKIE)), parseFirstTouch(get(LAST_TOUCH_COOKIE)));
}

/**
 * Sign-up / sign-in after the /giveaway form (kmd_gw cookie): records the entry, then clears the cookie. Never throws,
 * so a giveaway problem can't break signing in.
 */
export async function claimGiveawayEntryFromCookie(user: Pick<User, "id" | "email">, workspace: Pick<AdsWorkspace, "id">, get: (name: string) => string | undefined, via: "signup" | "login"): Promise<EntryResult | null> {
  try {
    const entry = parseGiveawayCookie(get(GIVEAWAY_COOKIE));
    if (!entry) return null;
    const result = await enterGiveaway({ user, workspace, entry, firstTouch: firstTouchFrom(get), via });
    (await cookies()).delete(GIVEAWAY_COOKIE);
    return result;
  } catch (e) {
    console.warn("[giveaway] entry from cookie failed", e instanceof Error ? e.message : e);
    return null;
  }
}

export interface GiveawayStatus { entered: boolean; enteredAt: Date | null; drawnWinner: boolean }

export async function giveawayStatus(userId: string, workspaceId: string | null): Promise<GiveawayStatus> {
  const [entry, won] = await Promise.all([
    prisma.adsEvent.findFirst({ where: { name: GIVEAWAY_EVENTS.entered, userId }, select: { createdAt: true } }),
    workspaceId ? prisma.adsEvent.findFirst({ where: { name: GIVEAWAY_EVENTS.winner, workspaceId }, select: { id: true } }) : Promise.resolve(null),
  ]);
  return { entered: Boolean(entry), enteredAt: entry?.createdAt ?? null, drawnWinner: Boolean(won) };
}

/** After the draw: whether a winner was drawn, and their business name only if they agreed (set by --grant --public-name). */
export async function giveawayWinnerPublic(): Promise<{ drawn: boolean; publicName: string | null }> {
  const [winner, granted] = await Promise.all([
    prisma.adsEvent.findFirst({ where: { name: GIVEAWAY_EVENTS.winner }, orderBy: { createdAt: "desc" }, select: { id: true } }),
    prisma.adsEvent.findFirst({ where: { name: GIVEAWAY_EVENTS.granted }, orderBy: { createdAt: "desc" }, select: { props: true } }),
  ]);
  const name = (granted?.props as { publicName?: unknown } | null)?.publicName;
  return { drawn: Boolean(winner), publicName: typeof name === "string" && name.trim() ? name.trim().slice(0, 80) : null };
}

export async function giveawayEmailsEnabled(): Promise<boolean> {
  return Boolean((await prisma.adsFeatureFlag.findUnique({ where: { key: GIVEAWAY_EMAILS_FLAG }, select: { enabled: true } }).catch(() => null))?.enabled);
}

/**
 * Opt-outs: the outbound suppression list (bounce, complaint, unsubscribe, manual; "existing_user" only keeps customers
 * out of cold email, so it doesn't count here) for every kind, and the ads email unsubscribe for all but the prize notice.
 */
async function isSuppressed(user: Pick<User, "id" | "email">, kind: GiveawayEmailKind): Promise<boolean> {
  const email = user.email.trim().toLowerCase();
  const domain = email.split("@")[1] ?? "";
  const [suppressed, unsubscribed] = await Promise.all([
    prisma.outboundSuppression.findFirst({ where: { value: { in: [email, domain] }, reason: { not: "existing_user" } }, select: { id: true } }),
    kind === "winner" ? Promise.resolve(null) : prisma.adsEvent.findFirst({ where: { name: "email_unsubscribed", userId: user.id }, select: { id: true } }),
  ]);
  return Boolean(suppressed || unsubscribed);
}

const sentWhere = (userId: string, kind: GiveawayEmailKind) => ({ name: GIVEAWAY_EVENTS.emailSent, userId, props: { path: ["kind"], equals: kind } });

async function findManyChunked<T>(ids: string[], size: number, fn: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
  if (ids.length === 0) return [];
  if (ids.length <= size) return fn(ids);
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += size) out.push(...(await fn(ids.slice(i, i + size))));
  return out;
}

/** One giveaway email, claimed atomically (AdsEvent giveaway_email_sent) before sending; the claim is dropped if the send fails. */
export async function sendGiveawayEmail(kind: GiveawayEmailKind, user: Pick<User, "id" | "email">, o: { drawnAt?: Date; skipFlagCheck?: boolean; precheckedSuppressed?: boolean } = {}): Promise<"sent" | "off" | "no_secret" | "already" | "suppressed"> {
  if (!o.skipFlagCheck && !(await giveawayEmailsEnabled())) return "off";
  const secret = process.env.LIFECYCLE_EMAIL_SECRET;
  if (!secret) return "no_secret";
  if (await prisma.adsEvent.findFirst({ where: sentWhere(user.id, kind), select: { id: true } })) return "already";
  if (o.precheckedSuppressed ?? (await isSuppressed(user, kind))) return "suppressed";
  const claimId = `giveaway_email:${GIVEAWAY_KEY}:${user.id}:${kind}`;
  let claim: { id: string };
  try {
    claim = await prisma.adsEvent.create({ data: { id: claimId, name: GIVEAWAY_EVENTS.emailSent, userId: user.id, props: { giveaway: GIVEAWAY_KEY, kind } } });
  } catch (e) {
    if ((e as { code?: string })?.code === "P2002") return "already";
    throw e;
  }
  const appUrl = appBaseUrl("https://www.komendly.com");
  const unsubscribeUrl = `${appUrl}/api/ads/email-unsubscribe?t=${signEmailToken({ p: "unsub", u: user.id }, secret)}`;
  const input = giveawayEmail(kind, { appUrl, unsubscribeUrl, postalAddress: process.env.OUTBOUND_POSTAL_ADDRESS || DEFAULT_POSTAL_ADDRESS, drawnAt: o.drawnAt });
  try {
    await sendAdsMail({ to: user.email, subject: input.subject, text: renderLifecycleText(input), html: renderLifecycleHtml(input), headers: unsubscribeHeaders(unsubscribeUrl) });
    return "sent";
  } catch (e) {
    await prisma.adsEvent.delete({ where: { id: claim.id } }).catch(() => undefined);
    throw e;
  }
}

export type GiveawayEmailRun = { status: "idle" | "off" | "no_secret" | "no_winner" | "done"; sent?: number; failed?: number };

/** Hourly cron (/api/cron/giveaway): winner + everyone-else emails after the draw, one reminder 24h before the offer ends. */
export async function runGiveawayEmails(now: Date = new Date()): Promise<GiveawayEmailRun> {
  if (!isRunnerUpWindow(now)) return { status: "idle" };
  if (!(await giveawayEmailsEnabled())) return { status: "off" };
  if (!process.env.LIFECYCLE_EMAIL_SECRET) return { status: "no_secret" };
  const winners = await prisma.adsEvent.findMany({ where: { name: GIVEAWAY_EVENTS.winner }, select: { userId: true, createdAt: true } });
  if (!winners.length) return { status: "no_winner" };
  const entries = await prisma.adsEvent.findMany({ where: { name: GIVEAWAY_EVENTS.entered }, orderBy: { createdAt: "asc" }, select: { userId: true, workspaceId: true }, take: 50_000 });
  const userIds = [...new Set(entries.flatMap((e) => (e.userId ? [e.userId] : [])))];
  const wsIds = [...new Set(entries.flatMap((e) => (e.workspaceId ? [e.workspaceId] : [])))];
  const [users, workspaces, unsubs, sent] = await Promise.all([
    findManyChunked(userIds, 5000, (chunk) => prisma.user.findMany({ where: { id: { in: chunk } }, select: { id: true, email: true } })),
    findManyChunked(wsIds, 5000, (chunk) => prisma.adsWorkspace.findMany({ where: { id: { in: chunk } }, select: { id: true, adsPlan: true, subscriptionStatus: true, suspendedAt: true } })),
    findManyChunked(userIds, 5000, (chunk) => prisma.adsEvent.findMany({ where: { name: "email_unsubscribed", userId: { in: chunk } }, select: { userId: true } })),
    findManyChunked(userIds, 5000, (chunk) => prisma.adsEvent.findMany({ where: { name: GIVEAWAY_EVENTS.emailSent, userId: { in: chunk } }, select: { userId: true, props: true } })),
  ]);
  const wsOf = new Map(entries.map((e) => [e.userId, e.workspaceId]));
  const wsById = new Map(workspaces.map((w) => [w.id, w]));
  const unsubscribed = new Set(unsubs.map((u) => u.userId));
  const sentBy = new Map<string, Set<GiveawayEmailKind>>();
  for (const s of sent) {
    if (!s.userId) continue;
    let set = sentBy.get(s.userId);
    if (!set) {
      set = new Set<GiveawayEmailKind>();
      sentBy.set(s.userId, set);
    }
    set.add((s.props as { kind?: GiveawayEmailKind } | null)?.kind ?? "entry");
  }
  const recipients = users.map((u) => {
    const ws = wsById.get(wsOf.get(u.id) ?? "");
    return { userId: u.id, email: u.email, paid: ws ? isPaidWorkspace(ws) : false, unsubscribed: unsubscribed.has(u.id), suspended: Boolean(ws?.suspendedAt), sent: sentBy.get(u.id) ?? new Set<GiveawayEmailKind>() };
  });
  const drawnAt = new Map(winners.map((w) => [w.userId ?? "", w.createdAt]));
  const due = postDrawEmails({ now, winnerUserIds: new Set(winners.flatMap((w) => (w.userId ? [w.userId] : []))), recipients }).slice(0, MAX_SENDS_PER_RUN);
  const lookupValues = [...new Set(due.flatMap((d) => {
    const email = d.email.trim().toLowerCase();
    const domain = email.split("@")[1] ?? "";
    return domain ? [email, domain] : [email];
  }))];
  const suppressedRows = lookupValues.length
    ? await prisma.outboundSuppression.findMany({ where: { value: { in: lookupValues }, reason: { not: "existing_user" } }, select: { value: true } })
    : [];
  const suppressedSet = new Set(suppressedRows.map((r) => r.value));
  let sentCount = 0, failed = 0;
  for (const d of due) {
    try {
      const email = d.email.trim().toLowerCase();
      const domain = email.split("@")[1] ?? "";
      const precheckedSuppressed = suppressedSet.has(email) || (domain !== "" && suppressedSet.has(domain)) || (d.kind !== "winner" && unsubscribed.has(d.userId));
      const r = await sendGiveawayEmail(d.kind, { id: d.userId, email: d.email }, { drawnAt: drawnAt.get(d.userId) ?? DRAW_AT, skipFlagCheck: true, precheckedSuppressed });
      if (r === "sent") sentCount++;
    } catch (e) {
      failed++;
      console.warn("[giveaway] send failed", d.kind, d.userId, e instanceof Error ? e.message : e);
    }
  }
  return { status: "done", sent: sentCount, failed };
}
