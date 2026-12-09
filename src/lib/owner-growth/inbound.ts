// Owner growth service: normalize whatever a site form, Zapier-style webhook or email forward posts into one
// opportunity shape. Pure TS + zod. Everything in the payload is DATA from a stranger, never instructions.
import { inboundSchema, type Consent, type NormalizedOpportunity } from "./contracts";

const FIELD_ALIASES: Record<string, keyof Pick<NormalizedOpportunity, "contactName" | "contactEmail" | "contactPhone" | "zip" | "service" | "message">> = {
  name: "contactName", full_name: "contactName", fullname: "contactName", your_name: "contactName", first_name: "contactName",
  email: "contactEmail", email_address: "contactEmail", your_email: "contactEmail", from: "contactEmail",
  phone: "contactPhone", phone_number: "contactPhone", tel: "contactPhone", mobile: "contactPhone",
  zip: "zip", zipcode: "zip", zip_code: "zip", postal_code: "zip", postcode: "zip",
  service: "service", service_type: "service", interest: "service",
  message: "message", comments: "message", details: "message", body: "message", text: "message", "body-plain": "message", "stripped-text": "message", inquiry: "message",
};

/** Never stored: control keys we read separately, and sender meta we don't need (Elementor sends visitor IP + user agent). */
const DROP_KEYS = ["id", "test", "consent", "source", "occurredat", "submitted_at", "date", "time", "remote_ip", "user_agent", "powered_by", "credit"];
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

/** Flatten a form/JSON body into lowercase-key strings (first value wins, nested objects ignored). */
export function flattenBody(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim().toLowerCase().replace(/[\s-]+/g, "_").slice(0, 100);
    if (!key || key in out) continue;
    if (typeof v === "string") out[key] = v.slice(0, 5000);
    else if (typeof v === "number" || typeof v === "boolean") out[key] = String(v);
  }
  return out;
}

/** Stable id when the sender gives none: same submission posted twice = same opportunity. */
export function contentKey(parts: Array<string | null>, hash: (s: string) => string): string {
  return `h_${hash(parts.map((p) => (p ?? "").trim().toLowerCase()).join("\u0001")).slice(0, 32)}`;
}

export type NormalizeResult = { ok: true; value: NormalizedOpportunity } | { ok: false; error: string };

/**
 * Accepts the documented JSON contract ({ name, email, phone, zip, service, message, id?, occurredAt?, test?, consent?,
 * fields? }) and common form/email-forward field names. `hash` is injected (sha256 hex in the server).
 */
export function normalizeInbound(raw: unknown, o: { now: number; hash: (s: string) => string; defaultSource?: NormalizedOpportunity["source"] }): NormalizeResult {
  const flat = flattenBody(raw);
  const mapped: Record<string, string> = {};
  for (const [k, v] of Object.entries(flat)) {
    const target = FIELD_ALIASES[k];
    if (target && !(target in mapped) && v.trim()) mapped[target] = v.trim();
  }
  // Email forwards: "Jane Doe <jane@x.com>"
  if (mapped.contactEmail && !EMAIL_RE.test(mapped.contactEmail)) delete mapped.contactEmail;
  if (mapped.contactEmail) mapped.contactEmail = mapped.contactEmail.match(EMAIL_RE)![0];
  if (!mapped.contactEmail && mapped.message) {
    const m = mapped.message.match(EMAIL_RE);
    if (m) mapped.contactEmail = m[0];
  }
  const obj = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const parsed = inboundSchema.safeParse({
    id: typeof obj.id === "string" ? obj.id : flat.submission_id ?? flat.message_id ?? undefined,
    name: mapped.contactName, email: mapped.contactEmail, phone: mapped.contactPhone, zip: mapped.zip, service: mapped.service, message: mapped.message,
    occurredAt: typeof obj.occurredAt === "number" || typeof obj.occurredAt === "string" ? obj.occurredAt : flat.submitted_at ?? flat.date ?? undefined,
    test: typeof obj.test === "boolean" ? obj.test : flat.test as "true" | "false" | "1" | "0" | undefined,
    consent: typeof obj.consent === "string" ? obj.consent : undefined,
    source: typeof obj.source === "string" ? obj.source : undefined,
    fields: obj.fields && typeof obj.fields === "object" ? flattenBody(obj.fields) : undefined,
  });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "invalid payload" };
  const p = parsed.data;
  if (!p.email && !p.phone) return { ok: false, error: "an email or phone is required" };
  if (!p.message && !p.service) return { ok: false, error: "a message or service is required" };

  let occurredAt = o.now;
  if (p.occurredAt !== undefined) {
    const t = typeof p.occurredAt === "number" ? (p.occurredAt < 1e12 ? p.occurredAt * 1000 : p.occurredAt) : Date.parse(p.occurredAt);
    // Future or unparseable source times are not trusted; receipt time is kept separately anyway.
    if (Number.isFinite(t) && t > 0 && t <= o.now + 60_000) occurredAt = Math.min(t, o.now);
  }
  const zip = p.zip?.match(/\d{5}/)?.[0] ?? null;
  const details: Record<string, string> = { ...(p.fields ?? {}) };
  for (const [k, v] of Object.entries(flat)) if (!FIELD_ALIASES[k] && !DROP_KEYS.includes(k) && Object.keys(details).length < 40) details[k] = v.slice(0, 2000);
  const consent: Consent = p.consent ?? "inquiry";
  const test = p.test === true || p.test === "true" || p.test === "1";
  const sourceObjectId = p.id?.trim() ? `s_${p.id.trim().slice(0, 180)}` : contentKey([p.email ?? null, p.phone ?? null, p.message ?? null, p.service ?? null], o.hash);
  return {
    ok: true,
    value: {
      source: p.source ?? o.defaultSource ?? "webhook", sourceObjectId, mode: test ? "test" : "live", consent,
      contactName: p.name ?? null, contactEmail: p.email?.toLowerCase() ?? null, contactPhone: p.phone ?? null, zip, service: p.service ?? null,
      message: p.message ?? null, details, occurredAt,
    },
  };
}
