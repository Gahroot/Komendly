// Plain copy for a run's stored error. The engine stores `${job.type}: ${msg}` (runner.ts) or internal notes
// ("reaped: ...", "no ad passed QC"); customers never see those words, HTTP codes or stack details. Pure.

export type RunErrorKind = "site" | "no_ads" | "stopped" | "other";
export interface RunErrorView { kind: RunErrorKind; message: string }

const JOB_PREFIX = /^\s*(extract|plan|render_static|render_motion|qc|bonus|brandkit)\s*:\s*/i;

export const RUN_ERROR_COPY = {
  unreachable: "We couldn't open this website. It may be offline, or it may block visitors like us.",
  unreadable: "We opened this website but couldn't read enough on it to make ads.",
  noOffer: "We couldn't tell what this business sells from that page.",
  notPublic: "That address isn't a public website.",
  site: "We couldn't read this website.",
  noAds: "None of the ads passed our quality check, so we left them out.",
  stopped: "Your ads stopped before they finished. We refunded any credits we held for them.",
  other: "Something went wrong on our side. We refunded any credits we held for it.",
} as const;

export const SITE_RETRY_HINT = "Tip: try a page that shows what you sell, like yoursite.com/services.";

/** Map a stored AdRun.error to a kind and customer copy. Never returns the raw text. */
export function describeRunError(raw: string | null | undefined): RunErrorView {
  const text = (raw ?? "").trim();
  if (!text) return { kind: "other", message: RUN_ERROR_COPY.other };
  const extract = /^\s*extract\s*:/i.test(text);
  const msg = text.replace(JOB_PREFIX, "");
  if (/^reaped\b/i.test(msg)) return { kind: "stopped", message: RUN_ERROR_COPY.stopped };
  if (/no ad passed qc/i.test(msg)) return { kind: "no_ads", message: RUN_ERROR_COPY.noAds };
  if (/couldn't read what this business sells/i.test(msg)) return { kind: "site", message: RUN_ERROR_COPY.noOffer };
  if (/isn't a public website|can't be used/i.test(msg)) return { kind: "site", message: RUN_ERROR_COPY.notPublic };
  if (/no readable content/i.test(msg)) return { kind: "site", message: RUN_ERROR_COPY.unreadable };
  if (/couldn't open this website|HTTP \d{3}|ENOTFOUND|ECONNREFUSED|ECONNRESET|ERR_|timed? ?out|timeout/i.test(msg)) return { kind: "site", message: RUN_ERROR_COPY.unreachable };
  if (extract) return { kind: "site", message: RUN_ERROR_COPY.site };
  return { kind: "other", message: RUN_ERROR_COPY.other };
}
