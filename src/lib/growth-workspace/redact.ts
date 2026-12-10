// Redaction for model-facing output. An AI assistant gets counts, ids, stages and outcomes: never a lead's or contact's
// name, email, phone or message text (provider data-sharing rules + the owner's customers' privacy). Pure.
// Two layers: builders copy only allow-listed fields (workspace.ts), and redactForModel() strips anything that slipped through.

/** Keys that hold a person's details or message content. Dropped wherever they appear. */
const PII_KEY = /^(name|full_?name|first_?name|last_?name|display_?name|contact\w*|email|\w*_email|\w*email|phone|\w*_?phone\w*|mobile|message|text|subject|body|recipient|answers|address|street|city|ip|ip_?address|webhook\w*|secret\w*|token\w*|inbound\w*)$/i;

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
// 7+ digits, allowing separators ((555) 010-9999, +1 555 010 9999, 555.010.9999). Dollar-like and ISO dates are not matched.
const PHONE = /(?<![\w$.\-/])(?:\+?\d[\d\s().-]{5,}\d)(?![\w-])/g;

const looksLikePhone = (s: string) => {
  const digits = s.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return false;
  return !/^\d{4}-\d{2}-\d{2}/.test(s.trim()); // ISO date/time
};

/** Mask emails and phone numbers in free text. */
export function scrubText(s: string, known: readonly string[] = []): string {
  let out = s.replace(EMAIL, "[email removed]").replace(PHONE, (m) => (looksLikePhone(m) ? "[phone removed]" : m));
  for (const k of known) {
    const v = k.trim();
    if (v.length >= 3) out = out.split(v).join("[removed]");
  }
  return out;
}

/** Kinds whose stored summary can contain a person's name or message: the model gets a fixed sentence instead. */
const FIXED_LABELS: Record<string, string> = {
  lead_received: "A new lead arrived.",
  inquiry_received: "A new inquiry arrived.",
  inquiry_replied: "Ozzy replied to an inquiry.",
  inquiry_reply_dry_run: "Ozzy drafted a practice reply (nothing was sent).",
  reply_needs_approval: "A reply draft is waiting for the owner's approval.",
  inquiry_handoff: "An inquiry was handed to the owner.",
  reply_rejected: "The owner rejected a reply draft.",
  reply_denied: "A reply was blocked by the owner's rules.",
  outcome_recorded: "The owner recorded the outcome of an inquiry.",
  report_sent: "A results report was sent to the owner.",
};

/** A model-safe one-line label for an activity row. */
export function safeLabel(kind: string, summary: string, known: readonly string[] = []): string {
  return FIXED_LABELS[kind] ?? scrubText(summary, known).slice(0, 240);
}

export interface RedactOptions { known?: readonly string[] }

/** Deep copy with PII keys removed and emails/phones masked in every string. */
export function redactForModel<T>(value: T, opts: RedactOptions = {}): T {
  const known = opts.known ?? [];
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return scrubText(v, known);
    if (Array.isArray(v)) return v.map((x) => walk(x));
    if (v && typeof v === "object") {
      const o: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (PII_KEY.test(k)) continue;
        o[k] = walk(x);
      }
      return o;
    }
    return v;
  };
  return walk(value) as T;
}

/** Test/assert helper: every string in `value` that still contains one of `needles` (case-insensitive) or an email/phone shape. */
export function findPii(value: unknown, needles: readonly string[] = []): string[] {
  const hits: string[] = [];
  const lower = needles.map((n) => n.toLowerCase()).filter((n) => n.length >= 3);
  const walk = (v: unknown, path: string) => {
    if (typeof v === "string") {
      const l = v.toLowerCase();
      if (lower.some((n) => l.includes(n)) || /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/.test(v) || (v.match(PHONE) ?? []).some(looksLikePhone)) hits.push(`${path}: ${v.slice(0, 60)}`);
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) {
      if (PII_KEY.test(k)) hits.push(`${path}.${k} (PII key)`);
      walk(x, `${path}.${k}`);
    }
  };
  walk(value, "$");
  return hits;
}
