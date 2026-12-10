// The lead inbox: people who filled in a lead form on the owner's ad. Pure and client-safe.
// The status of a lead is an AdsEvent row (newest wins), so no schema change. Few statuses, plain words.
export const LEAD_STATUS_EVENT = "ozzy_lead_status";
export const LEAD_STATUSES = ["new", "called", "booked", "not_interested"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export const LEAD_STATUS_LABEL: Record<LeadStatus, string> = { new: "New", called: "Called", booked: "Booked", not_interested: "Not interested" };

export const isLeadStatus = (v: unknown): v is LeadStatus => typeof v === "string" && (LEAD_STATUSES as readonly string[]).includes(v);

export interface LeadView {
  id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  zip: string | null;
  answers: Array<{ label: string; text: string }>;
  receivedAt: string;
  status: LeadStatus;
  /** "From your ad “Spring sale”" or null when we can't tell. */
  source: string | null;
}

/** "tel:+15551234567": digits and a leading plus only. Null when nothing dialable is left. */
export function telHref(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const d = phone.replace(/[^\d+]/g, "").replace(/(?!^)\+/g, "");
  return d.replace(/\D/g, "").length >= 7 ? `tel:${d}` : null;
}

export function smsHref(phone: string | null | undefined): string | null {
  const t = telHref(phone);
  return t ? `sms:${t.slice(4)}` : null;
}

export const mailHref = (email: string | null | undefined): string | null => (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? `mailto:${email}` : null);

/** Answers come from the webhook as [{label, text}]; anything else is dropped. */
export function parseAnswers(v: unknown): Array<{ label: string; text: string }> {
  if (!Array.isArray(v)) return [];
  return v.flatMap((x) => {
    const a = x as { label?: unknown; text?: unknown };
    return typeof a?.label === "string" && typeof a?.text === "string" && a.text.trim() ? [{ label: a.label.trim().slice(0, 120), text: a.text.trim().slice(0, 300) }] : [];
  });
}

/** The newest status per lead (events oldest or newest first: sorted here). A lead with no row is "new". */
export function latestStatuses(events: Array<{ createdAt: Date | string; props: unknown }>): Map<string, LeadStatus> {
  const out = new Map<string, LeadStatus>();
  const sorted = [...events].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  for (const e of sorted) {
    const p = e.props as { leadId?: unknown; status?: unknown } | null;
    if (typeof p?.leadId === "string" && isLeadStatus(p.status)) out.set(p.leadId, p.status);
  }
  return out;
}

export const newCount = (leads: Array<Pick<LeadView, "status">>): number => leads.filter((l) => l.status === "new").length;

export const LEADS_EMPTY = "When someone fills in the contact form on one of your ads, they show up here. Ads that send people to your website don't make leads here: look under Sales for those.";
