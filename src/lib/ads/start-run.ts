// Pure /ads/start resolution & storage-lifecycle rules: explicit ?url= always overrides stale localStorage,
// 401/verification keep or carry the target cleanly, and non-recoverable/abandoned starts clear storage. Browser-safe.
import type { PendingRun } from "./run-client";
import { selfServeBlock } from "./start-blocks";

export type ParamSource = { get(name: string): string | null };

export interface PendingResolution {
  pending: PendingRun | null;
  source: "query" | "storage" | "none";
}

function normalizePending(raw: { url?: string | null; goal?: string | null } | null | undefined): PendingRun | null {
  const url = raw?.url?.trim() ?? "";
  if (!url) return null;
  const goal = raw?.goal?.trim();
  return goal ? { url, goal } : { url };
}

/** Build the canonical /ads/start URL preserving both website and goal (never dropping them across auth/verify hops). */
export function adsStartHref(pending: PendingRun): string {
  const norm = normalizePending(pending);
  if (!norm) return "/ads/start";
  const qs = new URLSearchParams({ url: norm.url });
  if (norm.goal) qs.set("goal", norm.goal);
  return `/ads/start?${qs.toString()}`;
}

/** Parse ?url= and optional ?goal= from query params, ignoring empty/whitespace values. */
export function readQueryPendingRun(params: ParamSource): PendingRun | null {
  return normalizePending({ url: params.get("url"), goal: params.get("goal") });
}

/**
 * Pick which website /ads/start should run: explicit ?url= in the link ALWAYS wins over stale localStorage so
 * direct links (Shopify follow-ups, gift links, email links, /verify-email) are never hijacked by an older site.
 */
export function resolvePendingRun(params: ParamSource, stored: PendingRun | null): PendingResolution {
  const fromQuery = readQueryPendingRun(params);
  if (fromQuery) return { pending: fromQuery, source: "query" };
  const fromStorage = normalizePending(stored);
  if (fromStorage) return { pending: fromStorage, source: "storage" };
  return { pending: null, source: "none" };
}

export function samePendingRun(a: PendingRun | null | undefined, b: PendingRun | null | undefined): boolean {
  const na = normalizePending(a);
  const nb = normalizePending(b);
  if (!na || !nb) return !na && !nb;
  return na.url === nb.url && (na.goal ?? "") === (nb.goal ?? "");
}

/**
 * Keep komendly_ads_pending in localStorage only when the start can legitimately resume here (auth, email
 * verification, or transient 5xx/network retry). Clear it immediately on deterministic 4xx/billing blocks
 * so unrelated visits (/verify-email, "Add a client") are never poisoned.
 */
export function pendingStorageAction(err: { status?: number; code?: string; data?: Record<string, unknown> } | null): "keep" | "clear" {
  if (!err) return "clear";
  if (err.status === 401 || err.status === 0 || (err.status ?? 0) >= 500 || err.code === "email_unverified") return "keep";
  if (selfServeBlock({ code: err.code ?? "", data: err.data }) !== null) return "keep";
  return "clear";
}

/** Where a 401 from /api/ads/runs on /ads/start redirects: keeps the exact site + goal in ?next=. */
export function loginRedirectHref(pending: PendingRun): string {
  return `/ads/login?next=${encodeURIComponent(adsStartHref(pending))}`;
}
