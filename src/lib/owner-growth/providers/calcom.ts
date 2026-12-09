// Cal.com adapter (bookings). Pure TS (Node crypto only).
// Webhooks: https://cal.com/help/webhooks — header X-Cal-Signature-256 = hex(HMAC-SHA256(secret, raw body)); version
// 2021-10-20. Booking triggers nest the booking in `payload`; MEETING_STARTED/MEETING_ENDED are flat (booking fields at
// the top level). BOOKING_NO_SHOW_UPDATED carries { bookingUid, attendees: [{ email, noShow }] }; AFTER_GUESTS_CAL_VIDEO_NO_SHOW
// carries { bookingUid, attendees }. API v2 (https://cal.com/docs/api-reference/v2/introduction): Bearer key, cal_live_ = live,
// cal_ = test; POST /v2/webhooks { active, subscriberUrl, triggers, secret } registers the webhook for the owner.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { iso, type NormalizedEvent, type ProviderAdapter, type ProviderStage, type StageUpdate } from "./contract";

export const CALCOM_API = "https://api.cal.com/v2";
export const CALCOM_TRIGGERS = ["BOOKING_CREATED", "BOOKING_RESCHEDULED", "BOOKING_CANCELLED", "BOOKING_REJECTED", "MEETING_ENDED", "BOOKING_NO_SHOW_UPDATED", "AFTER_GUESTS_CAL_VIDEO_NO_SHOW"] as const;
/** A webhook source with no booking for this long is flagged stale on the coverage card (check the webhook in Cal.com). */
export const CALCOM_STALE_MS = 45 * 86_400_000;

export function newWebhookSecret(): string {
  return randomBytes(32).toString("hex");
}

export function verifyCalSignature(rawBody: string, header: string | null, secret: string): boolean {
  if (!header || !secret || header === "no-secret-provided") return false;
  const want = Buffer.from(createHmac("sha256", secret).update(rawBody, "utf8").digest("hex"));
  const got = Buffer.from(header.trim().toLowerCase());
  return want.length === got.length && timingSafeEqual(want, got);
}

export type CalKeyCheck = { ok: true; mode: "live" | "test"; label: string } | { ok: false; error: string };
export function checkCalKeyShape(raw: unknown): CalKeyCheck {
  const key = typeof raw === "string" ? raw.trim() : "";
  const m = /^cal_(live_)?[A-Za-z0-9]{16,200}$/.exec(key);
  if (!m) return { ok: false, error: "Paste a Cal.com API key (Settings → Security → API keys). It starts with cal_live_." };
  return { ok: true, mode: m[1] ? "live" : "test", label: `${m[1] ? "cal_live_" : "cal_"}…${key.slice(-4)}` };
}

interface CalAttendee { email?: string | null; name?: string | null; noShow?: boolean | null; phoneNumber?: string | null }
export interface CalBooking {
  trigger: string;
  uid: string;
  rescheduleUid: string | null;
  title: string | null;
  startTime: number | null;
  endTime: number | null;
  status: string | null;
  organizerEmail: string | null;
  attendees: CalAttendee[];
  notes: string | null;
  phone: string | null;
  createdAt: number | null;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const time = (v: unknown) => { const t = typeof v === "string" ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : null; };
const respValue = (r: unknown, k: string) => { const x = (r as Record<string, { value?: unknown }> | null)?.[k]?.value; return typeof x === "string" ? x : null; };

/** Parse a delivery (nested or flat). null = not JSON or not a booking event. PING is returned as trigger "PING" with uid "". */
export function parseCalWebhook(raw: string): CalBooking | null {
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  const trigger = str(j?.triggerEvent);
  if (!trigger) return null;
  const flat = trigger === "MEETING_ENDED" || trigger === "MEETING_STARTED";
  const p = (flat ? j : (j.payload ?? {})) as Record<string, unknown>;
  const uid = str(p.uid) ?? str(p.bookingUid) ?? "";
  if (trigger === "PING") return { trigger, uid: "", rescheduleUid: null, title: null, startTime: null, endTime: null, status: null, organizerEmail: null, attendees: [], notes: null, phone: null, createdAt: time(j.createdAt) };
  if (!uid) return null;
  const organizer = (p.organizer ?? p.user ?? {}) as { email?: unknown };
  const attendees = (Array.isArray(p.attendees) ? p.attendees : []).filter((a): a is CalAttendee => Boolean(a && typeof a === "object"));
  return {
    trigger, uid, rescheduleUid: str(p.rescheduleUid) ?? str(p.fromReschedule), title: str(p.title), startTime: time(p.startTime), endTime: time(p.endTime),
    status: str(p.status), organizerEmail: str(organizer.email)?.toLowerCase() ?? str(p.hostEmail)?.toLowerCase() ?? str(p.userPrimaryEmail)?.toLowerCase() ?? null,
    attendees, notes: str(p.additionalNotes) ?? respValue(p.responses, "notes"), phone: respValue(p.responses, "attendeePhoneNumber") ?? str(attendees[0]?.phoneNumber),
    createdAt: time(j.createdAt) ?? time(p.updatedAt),
  };
}

const STAGE_FOR: Record<string, ProviderStage> = { BOOKING_CREATED: "booked", BOOKING_RESCHEDULED: "booked", BOOKING_CANCELLED: "cancelled", BOOKING_REJECTED: "cancelled", MEETING_ENDED: "held", AFTER_GUESTS_CAL_VIDEO_NO_SHOW: "no_show" };

/** Booking -> one stage update for the person who booked (first attendee that isn't the organizer). */
export function calBookingToStage(b: CalBooking, mode: "live" | "test", now: number): StageUpdate | null {
  const who = b.attendees.find((a) => a.email && a.email.toLowerCase() !== b.organizerEmail) ?? null;
  const email = who?.email?.trim().toLowerCase() || null;
  if (!email) return null;
  let stage: ProviderStage | undefined = STAGE_FOR[b.trigger];
  if (b.trigger === "BOOKING_NO_SHOW_UPDATED") stage = who?.noShow ? "no_show" : "held";
  if (b.trigger === "MEETING_ENDED" && who?.noShow) stage = "no_show";
  if (!stage) return null;
  // Event time: when it happened at Cal.com (meeting end for MEETING_ENDED), never in the future.
  const at = b.trigger === "MEETING_ENDED" ? (b.endTime ?? b.createdAt) : (b.createdAt ?? b.endTime);
  const occurredAt = at && at <= now ? at : now;
  return {
    provider: "calcom", kind: "booking", objectId: b.rescheduleUid ?? b.uid, eventKey: `${b.trigger}:${b.uid}:${stage}:${b.startTime ?? ""}`, stage, mode,
    contactEmail: email, contactName: who?.name?.trim().slice(0, 200) || null, contactPhone: b.phone?.slice(0, 50) ?? null, title: b.title?.slice(0, 300) ?? null,
    startsAt: b.startTime, valueMinor: null, currency: null, occurredAt, note: b.notes?.slice(0, 500) ?? null,
  };
}

export const calcomAdapter: ProviderAdapter = {
  id: "calcom", label: "Cal.com", capabilities: ["booking", "lead"], authKinds: ["api_key", "webhook_secret"], delivery: "webhook",
  gives: "booked, cancelled and held consults",
  normalize: {
    webhook: (raw, ctx) => {
      const b = typeof raw === "string" ? parseCalWebhook(raw) : null;
      const u = b ? calBookingToStage(b, ctx.mode ?? "live", ctx.now) : null;
      return u ? [{ type: "stage", update: u } satisfies NormalizedEvent] : [];
    },
  },
  coverage: (s, now) => {
    if (!s.status || s.status === "disconnected") return { state: "not_connected", lastEventAt: null, note: "Not connected." };
    if (s.status === "error") return { state: "error", lastEventAt: iso(s.lastEventAt), note: s.lastError ?? "Cal.com stopped accepting our key. Reconnect it." };
    if (!s.lastEventAt && !s.lastOkAt) return { state: "connected", lastEventAt: null, note: "Waiting for the first booking (Cal.com's Ping test works too)." };
    if (s.lastEventAt && now - s.lastEventAt > CALCOM_STALE_MS) return { state: "stale", lastEventAt: iso(s.lastEventAt), note: "No booking in over 6 weeks. Check the webhook in Cal.com → Settings → Developer → Webhooks." };
    return { state: "connected", lastEventAt: iso(s.lastEventAt), note: `${s.mode === "test" ? "Test-mode key: bookings are labelled test. " : ""}Bookings arrive in real time.` };
  },
};
