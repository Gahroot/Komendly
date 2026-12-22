// Captain Ozzy chat UI: pure copy and formatting helpers (no React), shared by the cards, the bar and the tests.
import type { CaptainBlock, CaptainProposal, EvidenceLevel, ProposalStatus } from "@/lib/captain/contracts";

/** How a number is known, in the owner's words. Never just a colour. */
export const EVIDENCE_LABEL: Record<EvidenceLevel, string> = {
  measured: "Measured",
  reported: "Meta reported",
  owner_reported: "You told me",
  linked_payment: "Linked payment",
  estimate: "Estimate",
  unknown: "Unknown",
};
export const EVIDENCE_HELP: Record<EvidenceLevel, string> = {
  measured: "Read from Meta, Stripe or Komendly just now",
  reported: "Meta's own attribution, not a payment Komendly has seen",
  owner_reported: "What you told Ozzy",
  linked_payment: "A payment matched to an inquiry, after refunds",
  estimate: "Ozzy's arithmetic or a planning assumption",
  unknown: "This data is missing. It is not zero.",
};
/** Softer evidence gets a dashed outline so it never reads like a measured number. */
export const SOFT_EVIDENCE: ReadonlySet<EvidenceLevel> = new Set(["estimate", "unknown"]);

export const SOURCE_LABEL: Record<"meta" | "google" | "komendly" | "stripe" | "owner" | "ozzy", string> = {
  meta: "From Meta",
  google: "From Google",
  komendly: "From Komendly",
  stripe: "From Stripe",
  owner: "From you",
  ozzy: "Worked out by Ozzy",
};

export const AD_BADGE_LABEL: Record<NonNullable<Extract<CaptainBlock, { kind: "ads" }>["items"][number]["badge"]>, string> = {
  best: "Best",
  watch: "Watch",
  cut: "Cut",
  new: "New",
  draft: "Draft",
};

export const PROPOSAL_ACTION_LABEL: Record<CaptainProposal["action"], string> = {
  launch: "Launch",
  change: "Campaign change",
  delegate: "Hand over",
  limits: "Spending limits",
  ads_pack: "New ad pack",
  pause: "Pause",
  turn_on: "Turn ads on",
  google_create: "New Google campaign",
  google_start: "Start on Google",
  google_pause: "Pause on Google",
};

/** The primary button and the second-step confirm for each card (launches, limits and turn-on move real money). */
export const PROPOSAL_CTA: Record<CaptainProposal["action"], { button: string; confirmTitle: string; confirmButton: string }> = {
  launch: { button: "Approve", confirmTitle: "Approve this launch?", confirmButton: "Yes, approve the launch" },
  limits: { button: "Approve", confirmTitle: "Set these spending limits?", confirmButton: "Yes, set these limits" },
  turn_on: { button: "Approve", confirmTitle: "Turn these ads on?", confirmButton: "Yes, turn them on" },
  change: { button: "Approve", confirmTitle: "", confirmButton: "" },
  delegate: { button: "Approve", confirmTitle: "", confirmButton: "" },
  ads_pack: { button: "Make the ads", confirmTitle: "", confirmButton: "" },
  pause: { button: "Pause now", confirmTitle: "", confirmButton: "" },
  google_create: { button: "Create it, paused", confirmTitle: "", confirmButton: "" },
  google_start: { button: "Approve", confirmTitle: "Start this Google campaign?", confirmButton: "Yes, start it" },
  google_pause: { button: "Pause now", confirmTitle: "", confirmButton: "" },
};

const NOTE_LINK_TEXT: Array<[RegExp, string]> = [[/^\/ads\/runs\//, "Open the pack"], [/^\/ads\/billing/, "Get credits"], [/^\/ads\/pricing/, "See plans"]];
/**
 * Split a result note so in-app paths ("/ads/runs/abc", "/ads/billing") become links with words, never a raw path or id.
 * "Get credits: /ads/billing" -> one link "Get credits"; "Follow along: /ads/runs/x" -> "Open the pack" (the label is not repeated).
 */
export function noteParts(note: string): Array<{ text: string; href?: string }> {
  const raw = note.split(/(\/(?:ads|dashboard|studio)\/[A-Za-z0-9_/?=&.-]*[A-Za-z0-9_/])/).filter(Boolean);
  const out: Array<{ text: string; href?: string }> = [];
  for (const t of raw) {
    if (!/^\/(ads|dashboard|studio)\//.test(t)) { out.push({ text: t }); continue; }
    const prev = out[out.length - 1];
    // "... continue. Get credits: /ads/billing": the sentence-opening label before the colon becomes the link text.
    const label = prev && !prev.href ? /(^|[.!?]\s+)([A-Z][A-Za-z ]{1,30}):\s*$/.exec(prev.text) : null;
    if (prev && label) {
      prev.text = prev.text.slice(0, label.index + label[1].length);
      if (!prev.text) out.pop();
    }
    out.push({ text: NOTE_LINK_TEXT.find(([re]) => re.test(t))?.[1] ?? label?.[2] ?? t, href: t });
  }
  return out;
}

export const PROPOSAL_STATUS: Record<ProposalStatus, { label: string; line: string; tone: "wait" | "good" | "bad" | "quiet" }> = {
  pending: { label: "Waiting for your OK", line: "Nothing changes until you approve.", tone: "wait" },
  approved: { label: "Approved, working on it", line: "Ozzy is making the change now. This card updates when it's confirmed.", tone: "wait" },
  executed: { label: "Done", line: "Done and checked.", tone: "good" },
  declined: { label: "Declined", line: "You declined this. Nothing changed.", tone: "quiet" },
  expired: { label: "Expired", line: "This expired before it was approved. Nothing changed. Ask Ozzy for a fresh one if you still want it.", tone: "quiet" },
  failed: { label: "Didn't go through", line: "Ozzy couldn't finish this.", tone: "bad" },
};

/** Launches and limits move real money: Approve opens a second, deliberate confirm. */
export function needsConfirm(action: CaptainProposal["action"]): boolean {
  return action === "launch" || action === "limits" || action === "turn_on" || action === "google_start";
}

/** "Expires in 3 h". Rounds down so it never promises more time than is left. */
export function expiresIn(iso: string, now: number): { expired: boolean; text: string } {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return { expired: false, text: "No expiry time" };
  const ms = at - now;
  if (ms <= 0) return { expired: true, text: "Expired" };
  const min = Math.floor(ms / 60_000);
  if (min < 1) return { expired: false, text: "Expires in under a minute" };
  if (min < 60) return { expired: false, text: `Expires in ${min} min` };
  const h = Math.floor(min / 60);
  if (h < 48) return { expired: false, text: `Expires in ${h} h` };
  return { expired: false, text: `Expires in ${Math.floor(h / 24)} days` };
}

/** The status to show: the live read wins; before it lands, the written status, aged by the clock. */
export function shownProposalStatus(live: ProposalStatus | null, written: ProposalStatus, expiresAt: string, now: number): ProposalStatus {
  const s = live ?? written;
  return s === "pending" && expiresIn(expiresAt, now).expired ? "expired" : s;
}

type Failure = { status: number; error: string };
/** Plain words for a failed approve/decline. */
export function decisionErrorMessage(r: Failure): string {
  if (r.status === 0) return r.error;
  if (r.status === 401) return "Your sign-in has expired. Sign in again, then come back to approve or decline.";
  if (r.status === 403) return "Only the workspace owner can approve or decline this, signed in to Komendly.";
  if (r.status === 404) return "Ozzy can't find this proposal any more. Nothing changed.";
  // The server's 409 reasons are written for the owner (expired, already decided, actions switched off, consent changed).
  if (r.status === 409) return r.error?.trim() ? r.error : "This proposal was already decided, expired or changed. Its latest status is shown.";
  if (r.status === 410) return "This proposal has expired. Nothing changed.";
  if (r.status >= 500) return "Komendly couldn't save your answer. Nothing changed. Try again in a minute.";
  return r.error;
}
/** Plain words for a failed read (state, proposal). */
export function readErrorMessage(r: Failure, what: string): string {
  if (r.status === 0) return r.error;
  if (r.status === 401) return "Your sign-in has expired. Sign in again to see this.";
  if (r.status === 403) return `Only the workspace owner can see ${what}.`;
  if (r.status === 404) return `Ozzy can't find ${what}.`;
  if (r.status >= 500) return `Komendly couldn't load ${what} just now. Try again in a minute.`;
  return r.error;
}

/** Links from blocks: same-site paths or https only (never javascript:, never protocol-relative). */
export function safeHref(href: string | undefined | null): string | null {
  if (!href) return null;
  if (href.startsWith("/") && !href.startsWith("//")) return href;
  return /^https:\/\//i.test(href) ? href : null;
}
export function isExternal(href: string): boolean {
  return /^https:\/\//i.test(href);
}

let DAY_FMT: Intl.DateTimeFormat | null = null;

/** "12 Jan 2027" from an ISO date, in the owner's locale, without shifting the day by time zone. */
export function formatDay(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  DAY_FMT ??= new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return DAY_FMT.format(d);
}

/** "2 h ago" for the away strip. */
export function ago(iso: string, now: number): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const min = Math.max(0, Math.floor((now - t) / 60_000));
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}

export const MEMORY_KIND_LABEL: Record<string, string> = {
  offer: "Offer",
  service: "Service",
  exclude: "Leave out",
  audience: "Audience",
  area: "Area",
  economics: "Numbers",
  preference: "Preference",
  correction: "Correction",
  goal: "Goal",
};
export const MEMORY_SOURCE_LABEL: Record<"owner" | "site" | "ozzy", string> = {
  owner: "You told me",
  site: "From your website",
  ozzy: "Learned from results",
};

/** What an owner can ask Captain on day one (fills the composer; never sends by itself). */
export const CAPTAIN_STARTERS = [
  { id: "month", title: "How are my ads doing this month?", prompt: "How are my ads doing this month?" },
  { id: "paying", title: "Which ads brought paying customers?", prompt: "Which ads brought paying customers?" },
  { id: "more", title: "Make 3 new ads from my best one", prompt: "Make 3 new ads from my best one" },
  { id: "plan", title: "Plan next month with $300", prompt: "Plan next month with $300" },
] as const;

const MONEY_FMTS = new Map<string, { fmt: Intl.NumberFormat; digits: number }>();
const MONEY_FMTS_MAX = 64;

/** Money from minor units + ISO currency ("$300.00", "¥3,000"). Never a float of dollars on the wire. */
export function formatMoney(minor: number, currency: string | null | undefined): string {
  if (!currency || !/^[A-Z]{3}$/.test(currency)) return `${(minor / 100).toLocaleString(undefined, { maximumFractionDigits: 2 })} in your ad account's currency`;
  try {
    let entry = MONEY_FMTS.get(currency);
    if (!entry) {
      const fmt = new Intl.NumberFormat(undefined, { style: "currency", currency });
      entry = { fmt, digits: fmt.resolvedOptions().maximumFractionDigits ?? 2 };
      if (MONEY_FMTS.size >= MONEY_FMTS_MAX) {
        const oldest = MONEY_FMTS.keys().next().value;
        if (oldest !== undefined) MONEY_FMTS.delete(oldest);
      }
      MONEY_FMTS.set(currency, entry);
    }
    return entry.fmt.format(minor / 10 ** entry.digits);
  } catch {
    return `${(minor / 100).toFixed(2)} ${currency}`;
  }
}

/** Plain words for a failed Forget. 404 means it is already gone (the caller drops it from the list). */
export function forgetErrorMessage(r: Failure): string {
  if (r.status === 0) return r.error;
  if (r.status === 401) return "Your sign-in has expired. Sign in again, then try Forget.";
  if (r.status === 403) return "Only the workspace owner can change what Ozzy remembers.";
  if (r.status === 409) return "That changed while you were looking. The list is up to date now.";
  if (r.status >= 500) return "Komendly couldn't forget that just now. Try again in a minute.";
  return r.error;
}
