// Giveaway logic (pure; numbers and dates come from ./giveaway-config). Prisma/Next glue lives in ./giveaway-server.ts,
// the draw CLI in scripts/giveaway-draw.ts. No package imports: the random source and the DB are injected.
import { hostOf } from "./lead-qualify";
import { isValidSiteUrl } from "./url-submit";
import {
  ENTRY_ANSWER_MAX, ENTRY_ANSWER_MIN, ENTRY_CLOSES_AT, ENTRY_OPENS_AT, EXCLUDED_EMAIL_DOMAINS, GIVEAWAY_KEY, isEntryOpen, isReminderDue, isRunnerUpWindow, RUNNER_UP_ENDS_AT,
} from "./giveaway-config";

export interface EntryInput { answer: string; storeUrl: string }

/** Trimmed, length-checked entry fields; a string says what is wrong (plain words, shown to the entrant). */
export function parseEntryInput(raw: unknown): EntryInput | string {
  const o = (raw && typeof raw === "object" ? raw : {}) as { answer?: unknown; storeUrl?: unknown };
  const answer = typeof o.answer === "string" ? o.answer.replace(/\s+/g, " ").trim() : "";
  const storeUrl = typeof o.storeUrl === "string" ? o.storeUrl.trim().slice(0, 300) : "";
  if (!isValidSiteUrl(storeUrl) || !hostOf(storeUrl)) return "Type your store link, e.g. yourstore.com";
  if (answer.length < ENTRY_ANSWER_MIN) return "Tell us what you most want to sell more of.";
  if (answer.length > ENTRY_ANSWER_MAX) return `Keep it under ${ENTRY_ANSWER_MAX} characters.`;
  return { answer, storeUrl };
}

/** kmd_gw cookie value: the answer + store link typed on /giveaway, carried through sign-up. */
export function serializeGiveawayCookie(e: EntryInput): string {
  return encodeURIComponent(JSON.stringify({ a: e.answer.slice(0, ENTRY_ANSWER_MAX), u: e.storeUrl.slice(0, 300) }));
}
export function parseGiveawayCookie(raw: string | null | undefined): EntryInput | null {
  if (!raw) return null;
  try {
    // Next's request cookies arrive already decoded; a raw header value is still URI-encoded.
    const text = raw.trim().startsWith("{") ? raw : decodeURIComponent(raw);
    const j = JSON.parse(text) as { a?: unknown; u?: unknown };
    const parsed = parseEntryInput({ answer: j.a, storeUrl: j.u });
    return typeof parsed === "string" ? null : parsed;
  } catch {
    return null;
  }
}

// Shared hosts where the business is the path (etsy.com/shop/x), not the host: dedupe on host + first path parts.
const SHARED_HOSTS = new Set(["etsy.com", "amazon.com", "ebay.com", "walmart.com", "facebook.com", "fb.com", "instagram.com", "tiktok.com", "linktr.ee", "x.com", "twitter.com", "pinterest.com", "youtube.com", "poshmark.com", "depop.com", "mercari.com", "sites.google.com", "google.com", "beacons.ai", "linkin.bio"]);

/** One key per business for the "one entry per business" rule: the store's domain (www dropped), path-aware on marketplaces. */
export function businessKey(storeUrl: string): string | null {
  const host = hostOf(storeUrl);
  if (!host) return null;
  if (!SHARED_HOSTS.has(host)) return host;
  try {
    const u = new URL(/^https?:\/\//i.test(storeUrl.trim()) ? storeUrl.trim() : `https://${storeUrl.trim()}`);
    const parts = u.pathname.toLowerCase().split("/").filter(Boolean).slice(0, 2);
    return parts.length ? `${host}/${parts.join("/")}` : host;
  } catch {
    return host;
  }
}

export function isExcludedEmail(email: string): boolean {
  const domain = email.trim().toLowerCase().split("@")[1] ?? "";
  return EXCLUDED_EMAIL_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`));
}

// ---- Entry (idempotent: one giveaway_entered per user) ----

export interface EntryRow { userId: string; workspaceId: string; props: { giveaway: string; answer: string; storeUrl: string; storeDomain: string | null; firstTouch: unknown; via: string } }
export interface EntryTx { findEntry(userId: string): Promise<{ id: string } | null>; createEntry(row: EntryRow): Promise<{ id: string }> }
/** `locked` runs fn holding a per-user lock (Postgres advisory lock in a transaction), so two requests can't both create. */
export interface EntryStore { locked<T>(userId: string, fn: (tx: EntryTx) => Promise<T>): Promise<T> }
export type EntryResult = { status: "created" | "already"; id: string } | { status: "closed" } | { status: "invalid"; error: string };

export async function recordGiveawayEntry(store: EntryStore, input: { userId: string; workspaceId: string; entry: unknown; firstTouch?: unknown; via: string }, now: Date): Promise<EntryResult> {
  if (!isEntryOpen(now)) return { status: "closed" };
  const parsed = parseEntryInput(input.entry);
  if (typeof parsed === "string") return { status: "invalid", error: parsed };
  return store.locked(input.userId, async (tx) => {
    const prior = await tx.findEntry(input.userId);
    if (prior) return { status: "already" as const, id: prior.id };
    const row = await tx.createEntry({
      userId: input.userId,
      workspaceId: input.workspaceId,
      props: { giveaway: GIVEAWAY_KEY, answer: parsed.answer, storeUrl: parsed.storeUrl, storeDomain: businessKey(parsed.storeUrl), firstTouch: input.firstTouch ?? null, via: input.via },
    });
    return { status: "created" as const, id: row.id };
  });
}

// ---- Draw ----

export interface DrawCandidate {
  entryId: string;
  userId: string;
  workspaceId: string | null;
  email: string;
  storeUrl: string;
  enteredAt: Date;
  /** Workspace suspended for abuse, or an actioned AbuseFlag (fraud). */
  fraud: boolean;
  /** Already drawn before (an alternate draw never picks them again). */
  previousWinner: boolean;
}
export type ExcludeReason = "outside_entry_period" | "internal_account" | "fraud" | "previous_winner" | "duplicate_person" | "duplicate_business" | "no_store";

/** Eligible entries (earliest entry per person, workspace and business wins), plus every exclusion and why. */
export function drawPool(cands: DrawCandidate[]): { eligible: DrawCandidate[]; excluded: Array<{ c: DrawCandidate; reason: ExcludeReason }> } {
  const sorted = [...cands].sort((a, b) => a.enteredAt.getTime() - b.enteredAt.getTime() || a.entryId.localeCompare(b.entryId));
  const eligible: DrawCandidate[] = [];
  const excluded: Array<{ c: DrawCandidate; reason: ExcludeReason }> = [];
  const users = new Set<string>(), workspaces = new Set<string>(), businesses = new Set<string>();
  for (const c of sorted) {
    const key = businessKey(c.storeUrl);
    const reason: ExcludeReason | null =
      c.enteredAt < ENTRY_OPENS_AT || c.enteredAt > ENTRY_CLOSES_AT ? "outside_entry_period"
      : isExcludedEmail(c.email) ? "internal_account"
      : c.fraud ? "fraud"
      : c.previousWinner ? "previous_winner"
      : !key ? "no_store"
      : users.has(c.userId) || (c.workspaceId !== null && workspaces.has(c.workspaceId)) ? "duplicate_person"
      : businesses.has(key) ? "duplicate_business"
      : null;
    if (reason) { excluded.push({ c, reason }); continue; }
    users.add(c.userId);
    if (c.workspaceId) workspaces.add(c.workspaceId);
    businesses.add(key!);
    eligible.push(c);
  }
  return { eligible, excluded };
}

/** Uniform pick. `randomInt(max)` must return an integer in [0, max) (the CLI passes node:crypto randomInt). */
export function pickWinner<T>(pool: readonly T[], randomInt: (max: number) => number): { winner: T; index: number } | null {
  if (!pool.length) return null;
  const index = randomInt(pool.length);
  if (!Number.isInteger(index) || index < 0 || index >= pool.length) throw new Error(`random source returned ${index} for a pool of ${pool.length}`);
  return { winner: pool[index]!, index };
}

// ---- Runner-up offer ($97 first month) ----

/** Until when a workspace may buy the runner-up offer: entered, not the drawn winner, inside the window. Else null. */
export function runnerUpOfferUntil(o: { entered: boolean; drawnWinner: boolean }, now: Date): Date | null {
  return o.entered && !o.drawnWinner && isRunnerUpWindow(now) ? RUNNER_UP_ENDS_AT : null;
}

// ---- Emails: who gets which one ----

export type GiveawayEmailKind = "entry" | "winner" | "result" | "reminder";
export interface EmailRecipient { userId: string; email: string; paid: boolean; unsubscribed: boolean; suspended: boolean; sent: ReadonlySet<GiveawayEmailKind> }

/**
 * The post-draw sends due now. winner: each drawn winner once (prize notice, sent even if they unsubscribed from tips);
 * result: every other entrant once, after a winner exists; reminder: entrants who got the result email in an earlier
 * run and haven't bought a plan, in the last 24 hours. Suspended and unsubscribed entrants get no result/reminder.
 */
export function postDrawEmails(o: { now: Date; winnerUserIds: ReadonlySet<string>; recipients: EmailRecipient[] }): Array<{ userId: string; email: string; kind: GiveawayEmailKind }> {
  if (!isRunnerUpWindow(o.now) || o.winnerUserIds.size === 0) return [];
  const out: Array<{ userId: string; email: string; kind: GiveawayEmailKind }> = [];
  for (const r of o.recipients) {
    if (o.winnerUserIds.has(r.userId)) {
      if (!r.sent.has("winner")) out.push({ userId: r.userId, email: r.email, kind: "winner" });
      continue;
    }
    if (r.unsubscribed || r.suspended) continue;
    if (!r.sent.has("result")) out.push({ userId: r.userId, email: r.email, kind: "result" });
    else if (isReminderDue(o.now) && !r.paid && !r.sent.has("reminder")) out.push({ userId: r.userId, email: r.email, kind: "reminder" });
  }
  return out;
}
