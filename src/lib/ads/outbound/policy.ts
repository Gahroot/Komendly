// Cold outbound ("I made you a free ad"): pure rules shared by Kly (sender, finder, IMAP) and the web
// (admin, claim/unsubscribe routes). No DB, no I/O, no clock reads: callers pass `now`.
import { z } from "zod";

// ---------------------------------------------------------------------------
// Statuses

export const LEAD_STATUSES = ["found", "ad_made", "queued", "sent", "opened", "clicked", "replied", "signed_up", "paid", "bounced", "unsubscribed", "complained", "failed"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
/** No more email to a lead in one of these. */
export const STOP_STATUSES: readonly LeadStatus[] = ["replied", "signed_up", "paid", "bounced", "unsubscribed", "complained", "failed"];

export function isStopped(status: string): boolean {
  return (STOP_STATUSES as readonly string[]).includes(status);
}

// ---------------------------------------------------------------------------
// Mailboxes: the Gmail boxes come from env (OUTBOUND_MAILBOXES); rented ones (Maildoso, SMTP) live in OutboundMailbox
// with an encrypted password (kly/src/mailboxes.ts).

export const MailboxEnvSchema = z.object({
  address: z.string().trim().toLowerCase().email(),
  name: z.string().trim().min(1).max(60),
  user: z.string().trim().min(1).optional(),
  appPassword: z.string().min(8),
  smtpHost: z.string().default("smtp.gmail.com"),
  smtpPort: z.number().int().default(465),
  imapHost: z.string().default("imap.gmail.com"),
  imapPort: z.number().int().default(993),
  dailyCap: z.number().int().min(1).max(200).optional(),
});
export type MailboxEnv = z.infer<typeof MailboxEnvSchema> & { user: string };

export type ParsedMailboxes = { ok: true; mailboxes: MailboxEnv[] } | { ok: false; error: string };

/** OUTBOUND_MAILBOXES='[{"address":"nolan@getkomendly.com","name":"Nolan Grout","appPassword":"xxxx xxxx xxxx xxxx"}]' */
export function parseMailboxes(raw: string | undefined): ParsedMailboxes {
  if (!raw?.trim()) return { ok: true, mailboxes: [] };
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, error: "OUTBOUND_MAILBOXES is not valid JSON" };
  }
  const parsed = z.array(MailboxEnvSchema).safeParse(json);
  if (!parsed.success) return { ok: false, error: `OUTBOUND_MAILBOXES: ${parsed.error.issues[0]?.message ?? "invalid"}` };
  return { ok: true, mailboxes: parsed.data.map((m) => ({ ...m, user: m.user ?? m.address })) };
}

// ---------------------------------------------------------------------------
// Pacing / warm-up

export const DEFAULT_DAILY_CAP = 40;
export const WARMUP_FLAT_DAYS = 1;
export const WARMUP_START_PER_DAY = 10;
export const WARMUP_STEP_PER_DAY = 15; // 10 -> 25 -> 40: a 3-day ramp (user: DNS is set, keep warm-up short)
export const MIN_GAP_MS = 3 * 60_000;
export const MAX_GAP_MS = 9 * 60_000;
export const FOLLOW_UP_AFTER_MS = 4 * 86_400_000;
export const MAX_STEPS = 2;

/** The sending day is the US Eastern calendar day (business hours are US): every quota resets at ET midnight. */
export const SEND_DAY_TZ = "America/New_York";

const SEND_DAY_FORMAT = new Intl.DateTimeFormat("en-US", { timeZone: SEND_DAY_TZ, hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23" });
const HOUR_FORMAT_CACHE = new Map<string, Intl.DateTimeFormat>();
const HOUR_FORMAT_CACHE_MAX = 128;

function hourFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = HOUR_FORMAT_CACHE.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" });
    if (HOUR_FORMAT_CACHE.size >= HOUR_FORMAT_CACHE_MAX) {
      const oldest = HOUR_FORMAT_CACHE.keys().next().value;
      if (oldest !== undefined) HOUR_FORMAT_CACHE.delete(oldest);
    }
    HOUR_FORMAT_CACHE.set(timeZone, f);
  }
  return f;
}

/** The instant of the most recent ET midnight at or before `now` (off by <= 1h only on DST-change days). */
export function sendDayStart(now: Date): Date {
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (const x of SEND_DAY_FORMAT.formatToParts(now)) {
    if (x.type === "hour") hour = Number(x.value);
    else if (x.type === "minute") minute = Number(x.value);
    else if (x.type === "second") second = Number(x.value);
  }
  return new Date(now.getTime() - ((hour * 60 + minute) * 60 + second) * 1000 - now.getMilliseconds());
}

/** 1-based warm-up day in ET calendar days (day 2 starts at the first ET midnight after the start). */
export function warmupDay(warmupStartedAt: Date, now: Date): number {
  return Math.max(1, Math.round((sendDayStart(now).getTime() - sendDayStart(warmupStartedAt).getTime()) / 86_400_000) + 1);
}

/** Today's send limit: 10 on day 1 of warm-up, then +5/day up to the cap (40 by day 7). */
export function warmupLimit(warmupStartedAt: Date, now: Date, cap: number = DEFAULT_DAILY_CAP): number {
  const day = warmupDay(warmupStartedAt, now);
  const ramp = day <= WARMUP_FLAT_DAYS ? WARMUP_START_PER_DAY : WARMUP_START_PER_DAY + WARMUP_STEP_PER_DAY * (day - WARMUP_FLAT_DAYS);
  return Math.max(0, Math.min(cap, ramp));
}

/** Random gap between two sends from the same mailbox; `rand` in [0,1). */
export function sendGapMs(rand: number): number {
  const r = Math.min(Math.max(rand, 0), 0.999999);
  return Math.round(MIN_GAP_MS + r * (MAX_GAP_MS - MIN_GAP_MS));
}

/** 9:00-16:59 in the lead's time zone, every day of the week (Nolan 26 Nov: small-business owners check email 7 days). */
export function inBusinessHours(now: Date, timeZone: string): boolean {
  const hour = Number(hourFormatter(timeZone).formatToParts(now).find((p) => p.type === "hour")?.value ?? "0");
  return hour >= 9 && hour < 17;
}

export const MAILBOX_PROVIDERS = ["gmail", "maildoso", "smtp"] as const;
export type MailboxProvider = (typeof MAILBOX_PROVIDERS)[number];
/** Maildoso: 15 cold emails/day per mailbox, after ~14 days of Maildoso's own warm-up. */
export const MAILDOSO_DAILY_CAP = 15;
export const VENDOR_WARMUP_DAYS = 14;
/** Default cold emails/day across all mailboxes of one sending domain (Maildoso sells ~3 mailboxes per domain). */
export const DEFAULT_DOMAIN_DAILY_CAP = 45;

/** Kly's own 10 -> 25 -> 40 ramp applies to mailboxes nobody warmed for us (Gmail, plain SMTP); vendor-warmed ones skip it. */
export function rampApplies(provider: string | null | undefined): boolean {
  return provider !== "maildoso";
}

// Kly peer warm-up gate (kly/src/warmup.ts): rented mailboxes need >= 14 days of our own warm-up with a clean
// 7-day spam placement before cold sending, then ramp 5 -> 10 -> 15/day over their first sending days.
export const WARMUP_MIN_DAYS = 14;
export const WARMUP_READY_SPAM_RATE = 0.1;
export const WARMUP_PAUSE_SPAM_RATE = 0.25;
/** Placements (inbox + spam) needed before a spam rate counts. */
export const WARMUP_MIN_PLACEMENT_SAMPLE = 20;
/** Cold limit on sending day 1, 2, ... (then the mailbox cap). */
export const COLD_RAMP = [5, 10] as const;
export const WARMUP_PAUSE_PREFIX = "auto: warm-up spam placement";

export interface WarmupGate {
  /** First warm-up send (null = never warmed). */
  since: Date | null;
  /** 7-day spam / (inbox + spam), null below WARMUP_MIN_PLACEMENT_SAMPLE. */
  spamRate: number | null;
  /** First cold send (drives COLD_RAMP). */
  coldStartedAt: Date | null;
  minDays?: number;
  maxSpamRate?: number;
}

/** Spam placement rate over judged placements; null below the minimum sample. */
export function spamPlacementRate(inbox: number, spam: number, minSample = WARMUP_MIN_PLACEMENT_SAMPLE): number | null {
  const n = inbox + spam;
  return n >= Math.max(1, minSample) ? spam / n : null;
}

/** Days of warm-up so far (ET calendar days, day 1 = the first warm-up day; 0 = never warmed). */
export function warmupDays(since: Date | null, now: Date): number {
  return since ? warmupDay(since, now) : 0;
}

/** May this mailbox send cold yet? Needs `minDays` of warm-up and a measured spam rate under the threshold. */
export function warmupReadiness(g: WarmupGate, now: Date): { ready: boolean; reason: string | null; days: number } {
  const days = warmupDays(g.since, now);
  const min = g.minDays ?? WARMUP_MIN_DAYS;
  const max = g.maxSpamRate ?? WARMUP_READY_SPAM_RATE;
  // Day N means N-1 full days done: ready from day min+1.
  if (days <= min) return { ready: false, reason: days ? `warm-up day ${days} of ${min}` : "not warmed up yet", days };
  if (g.spamRate === null) return { ready: false, reason: "no warm-up placement data yet", days };
  if (g.spamRate >= max) return { ready: false, reason: `warm-up spam placement ${(g.spamRate * 100).toFixed(0)}% (needs < ${(max * 100).toFixed(0)}%)`, days };
  return { ready: true, reason: null, days };
}

/** Cold limit after warm-up readiness: 5 on the first sending day, 10 on the second, then the cap. */
export function coldRampLimit(coldStartedAt: Date | null, now: Date, cap: number): number {
  const day = coldStartedAt ? warmupDay(coldStartedAt, now) : 1;
  return Math.max(0, Math.min(cap, COLD_RAMP[day - 1] ?? cap));
}

export interface MailboxLimitInput {
  provider?: string | null;
  dailyCap: number;
  warmupStartedAt: Date;
  readyAt?: Date | null;
  /** Kly warm-up gate; absent/null = the mailbox is not in Kly's warm-up (vendor readyAt only). */
  warmup?: WarmupGate | null;
}

/** Today's cold-send limit of one mailbox: 0 before readyAt (or before warm-up readiness), the ramp (Gmail/SMTP), the
 * 5 -> 10 -> cap cold ramp (Kly-warmed) or the flat cap (vendor-warmed). */
export function mailboxDayLimit(m: MailboxLimitInput, now: Date): number {
  if (m.readyAt && now.getTime() < m.readyAt.getTime()) return 0;
  if (m.warmup) return warmupReadiness(m.warmup, now).ready ? coldRampLimit(m.warmup.coldStartedAt, now, m.dailyCap) : 0;
  return rampApplies(m.provider) ? warmupLimit(m.warmupStartedAt, now, m.dailyCap) : Math.max(0, m.dailyCap);
}

export interface MailboxPace {
  paused: boolean;
  warmup?: WarmupGate | null;
  dailyCap: number;
  warmupStartedAt: Date;
  provider?: string | null;
  readyAt?: Date | null;
  lastSentAt: Date | null;
  sentToday: number;
  /** Gap chosen after the last send (ms). */
  gapMs: number;
}

export type PaceDecision = { ok: true } | { ok: false; reason: "paused" | "not_ready" | "daily_limit" | "gap" };

export function canSendNow(m: MailboxPace, now: Date): PaceDecision {
  if (m.paused) return { ok: false, reason: "paused" };
  if (m.readyAt && now.getTime() < m.readyAt.getTime()) return { ok: false, reason: "not_ready" };
  if (m.warmup && !warmupReadiness(m.warmup, now).ready) return { ok: false, reason: "not_ready" };
  if (m.sentToday >= mailboxDayLimit(m, now)) return { ok: false, reason: "daily_limit" };
  if (m.lastSentAt && now.getTime() - m.lastSentAt.getTime() < m.gapMs) return { ok: false, reason: "gap" };
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Health / auto-pause

export const HEALTH_WINDOW = 100;
/** Hard rule (autopilot plan): pause sending above 2% bounces. */
export const MAX_BOUNCE_RATE = 0.02;
/** A bounce rate needs a real sample: one dead address in the first few sends is noise, not a bad list. */
export const MIN_BOUNCE_SAMPLE = 50;
export const MIN_BOUNCES = 2;
/** A burst still pauses fast: this many bounces within the last BURST_WINDOW sends. */
export const BURST_BOUNCES = 3;
export const BURST_WINDOW = 10;

/** Most recent first. Any complaint; a bounce burst; or (>= 50 sends, >= 2 bounces) bounce rate > 2% -> reason; else null.
 * Websites often list dead addresses (we can't verify a mailbox before sending), so a few bounces are expected. */
/** Auto-pauses lift themselves after a cool-down so nobody has to babysit them; admin pauses never auto-lift. */
export const BOUNCE_COOLDOWN_MS = 24 * 3600_000;
export const COMPLAINT_COOLDOWN_MS = 72 * 3600_000;
export function autoResumeDue(pausedReason: string | null, pausedAt: Date | null, now: Date): boolean {
  if (!pausedReason?.startsWith("auto:") || !pausedAt) return false;
  const cool = pausedReason.includes("complaint") ? COMPLAINT_COOLDOWN_MS : BOUNCE_COOLDOWN_MS;
  return now.getTime() - pausedAt.getTime() >= cool;
}

export function autoPauseReason(recent: ReadonlyArray<{ bounced: boolean; complained: boolean }>): string | null {
  const w = recent.slice(0, HEALTH_WINDOW);
  if (w.length === 0) return null;
  const complaints = w.filter((s) => s.complained).length;
  if (complaints > 0) return `spam complaint (${complaints} in last ${w.length})`;
  const burst = w.slice(0, BURST_WINDOW).filter((s) => s.bounced).length;
  if (burst >= BURST_BOUNCES) return `${burst} bounces in the last ${Math.min(BURST_WINDOW, w.length)} sends`;
  const bounces = w.filter((s) => s.bounced).length;
  const rate = bounces / w.length;
  return w.length >= MIN_BOUNCE_SAMPLE && bounces >= MIN_BOUNCES && rate > MAX_BOUNCE_RATE ? `bounce rate ${(rate * 100).toFixed(1)}% over last ${w.length} sends` : null;
}

// ---------------------------------------------------------------------------
// Sequence

export interface LeadSeq {
  status: string;
  step: number;
  lastSentAt: Date | null;
  clickedAt: Date | null;
  repliedAt: Date | null;
}

/** Which step to send next, or null: first email once the ad is made; one follow-up 4 days later if no reply/click; then stop. */
export function nextStep(l: LeadSeq, now: Date, followUpMs: number = FOLLOW_UP_AFTER_MS): 1 | 2 | null {
  if (isStopped(l.status) || l.repliedAt) return null;
  if (l.step === 0) return l.status === "ad_made" || l.status === "queued" ? 1 : null;
  if (l.step === 1) {
    if (l.clickedAt || l.status === "clicked") return null;
    if (!l.lastSentAt || now.getTime() - l.lastSentAt.getTime() < followUpMs) return null;
    return 2;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Domains, suppression, emails

const MULTI = new Set(["co.uk", "org.uk", "com.au", "net.au", "co.nz", "com.br", "co.za", "com.mx", "co.jp", "co.in"]);

export function registrableDomain(hostname: string): string {
  const host = hostname.toLowerCase().trim().replace(/\.$/, "").replace(/^www\./, "");
  const parts = host.split(".");
  return parts.slice(-(MULTI.has(parts.slice(-2).join(".")) ? 3 : 2)).join(".");
}

export function domainOfUrl(url: string): string | null {
  try {
    return registrableDomain(new URL(url).hostname);
  } catch {
    return null;
  }
}

export function emailDomain(email: string): string {
  return registrableDomain(email.split("@")[1] ?? "");
}

/** Suppressed when the address itself or its registrable domain is on the list. */
export function isSuppressed(email: string, suppressed: ReadonlySet<string>): boolean {
  const e = email.trim().toLowerCase();
  return suppressed.has(e) || suppressed.has(emailDomain(e));
}

export const WEBMAIL = new Set(["gmail.com", "googlemail.com", "yahoo.com", "hotmail.com", "outlook.com", "live.com", "aol.com", "icloud.com", "me.com", "msn.com", "proton.me", "protonmail.com", "comcast.net", "att.net", "ymail.com"]);

const ROLE = ["info", "contact", "office", "hello", "sales", "service", "estimates", "estimate", "admin", "team", "support", "help", "inquiries", "inquiry", "quotes", "quote", "roofing", "mail", "booking", "bookings", "customerservice", "frontdesk"];
const NEVER = /^(noreply|no-reply|donotreply|do-not-reply|postmaster|abuse|webmaster|hostmaster|privacy|legal|careers|jobs|hr|billing|accounting|ap|ar|invoices|press|media|marketing|unsubscribe|bounce|example|test|email|name|user|you|your|yourname|someone)$/;
const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,24}/gi;

/**
 * Public business addresses on the business's OWN site: mailto links and plain text in the page HTML, kept only when
 * the address is on the site's own registrable domain (never guessed, never third-party / webmail / no-reply / file names).
 * Role addresses first (info@, office@...), then others; de-duplicated.
 */
export function extractOwnEmails(html: string, siteDomain: string): string[] {
  const own = registrableDomain(siteDomain);
  const decoded = html.replace(/&#64;|&#x40;|%40/gi, "@").replace(/&#46;|&#x2e;/gi, ".");
  const found = new Set<string>();
  for (const m of decoded.matchAll(EMAIL_RE)) {
    const e = m[0].toLowerCase().replace(/^mailto:/, "").replace(/\.+$/, "");
    const [local = "", dom = ""] = e.split("@");
    if (!local || !dom || /\.(png|jpe?g|gif|webp|svg|css|js)$/.test(dom)) continue;
    if (registrableDomain(dom) !== own || WEBMAIL.has(dom)) continue;
    if (NEVER.test(local) || /^[0-9a-f]{16,}$/.test(local)) continue;
    found.add(e);
  }
  const rank = (e: string) => {
    const i = ROLE.indexOf(e.split("@")[0] ?? "");
    return i === -1 ? ROLE.length : i;
  };
  return [...found].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** Contact-ish links on the same site worth fetching for an email (contact, about, footer pages). */
export function contactLinks(html: string, base: string, max = 3): string[] {
  const own = domainOfUrl(base);
  const out: string[] = [];
  for (const m of html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = m[1] ?? "";
    const text = (m[2] ?? "").replace(/<[^>]+>/g, " ").toLowerCase();
    if (!/contact|about|get.?in.?touch|reach|quote|estimate/.test(`${href.toLowerCase()} ${text}`)) continue;
    let u: URL;
    try {
      u = new URL(href, base);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(u.protocol) || registrableDomain(u.hostname) !== own) continue;
    u.hash = "";
    const s = u.toString();
    if (!out.includes(s) && s !== base) out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Time zones (US): state first, longitude fallback.

const TZ_BY_STATE: Record<string, string> = {
  CA: "America/Los_Angeles", WA: "America/Los_Angeles", OR: "America/Los_Angeles", NV: "America/Los_Angeles",
  AZ: "America/Phoenix", CO: "America/Denver", UT: "America/Denver", NM: "America/Denver", MT: "America/Denver", WY: "America/Denver", ID: "America/Boise",
  TX: "America/Chicago", OK: "America/Chicago", KS: "America/Chicago", NE: "America/Chicago", MN: "America/Chicago", IA: "America/Chicago", MO: "America/Chicago",
  AR: "America/Chicago", LA: "America/Chicago", MS: "America/Chicago", AL: "America/Chicago", TN: "America/Chicago", WI: "America/Chicago", IL: "America/Chicago",
  ND: "America/Chicago", SD: "America/Chicago", HI: "Pacific/Honolulu", AK: "America/Anchorage",
};

export function timezoneFor(state: string | null | undefined, lon: number | null | undefined): string {
  const s = state?.trim().toUpperCase();
  if (s && TZ_BY_STATE[s]) return TZ_BY_STATE[s];
  if (s && s.length === 2) return "America/New_York";
  if (typeof lon === "number") {
    if (lon < -114.5) return "America/Los_Angeles";
    if (lon < -102) return "America/Denver";
    if (lon < -87) return "America/Chicago";
  }
  return "America/New_York";
}
