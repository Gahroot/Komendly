// Paid-asset delivery rules (pure, client-safe): which ads need their files re-created, how S3 errors are classified, and
// the retry helper the ZIP export and asset routes use. A payer must never meet a dead "no assets" state: ads whose files
// are gone are re-rendered by the engine from their saved copy (same reason/priority as engine/src/jobs/cleanup.ts
// restorePaidAssets, so both paths look identical in the queue and the run view).

/** AdJob payload.reason for a re-render of an ad whose files were deleted. Matched in queries: don't reword. */
export const RESTORE_REASON = "assets_expired_restore";
/** engine priorityFor(false, 20): paid work, ahead of trials. */
export const RESTORE_PRIORITY = 120;

const PREVIEW = "preview";

export interface RestoreCandidate {
  id: string;
  status: string;
  visualBrief: unknown;
  assets: ReadonlyArray<{ ratio: string }>;
}

function bonusOf(visualBrief: unknown): { story: boolean; source: string | null } {
  const b = visualBrief && typeof visualBrief === "object" ? (visualBrief as { locked?: unknown; bonusKind?: unknown; bonusOf?: unknown }) : {};
  return { story: b.locked === true && b.bonusKind === "story", source: typeof b.bonusOf === "string" ? b.bonusOf : null };
}

/** True when a "ready" ad has no deliverable file left (only a preview poster, or nothing at all). */
export function hasNoFiles(ad: Pick<RestoreCandidate, "status" | "assets">): boolean {
  return ad.status === "ready" && !ad.assets.some((a) => a.ratio !== PREVIEW);
}

/**
 * Ready ads with no files (or listed in `missing`, e.g. an S3 object that 404'd). Bonus stories are framed from another ad's
 * image, so they wait until that ad has files again (same rule as the engine).
 */
export function adsNeedingRestore(ads: readonly RestoreCandidate[], missing: ReadonlySet<string> = new Set()): string[] {
  const byId = new Map(ads.map((a) => [a.id, a]));
  const gone = (a: RestoreCandidate) => a.status === "ready" && (hasNoFiles(a) || missing.has(a.id));
  return ads
    .filter(gone)
    .filter((a) => {
      const { story, source } = bonusOf(a.visualBrief);
      if (!story) return true;
      const src = source ? byId.get(source) : undefined;
      return Boolean(src && !gone(src) && src.assets.some((x) => x.ratio !== PREVIEW));
    })
    .map((a) => a.id);
}

type S3ishError = { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };

/** The object does not exist (deleted / never written): retrying won't help, re-rendering will. */
export function isMissingObjectError(err: unknown): boolean {
  const e = (err ?? {}) as S3ishError;
  return e.name === "NoSuchKey" || e.name === "NotFound" || e.Code === "NoSuchKey" || e.$metadata?.httpStatusCode === 404;
}

/** Network blips, throttling and 5xx are worth another try; missing objects, auth errors and aborts are not. */
export function isTransientStorageError(err: unknown): boolean {
  if (isMissingObjectError(err)) return false;
  const e = (err ?? {}) as S3ishError;
  if (e.name === "AbortError") return false;
  const status = e.$metadata?.httpStatusCode;
  if (status === undefined) return !(err instanceof Error && /^Missing env /.test(err.message));
  return status >= 500 || status === 429 || status === 408;
}

/** Runs `fn` up to `attempts` times while the error is transient (backoff `delays[i]` ms). Throws the last error. */
export async function withRetry<T>(fn: () => Promise<T>, opts: { attempts?: number; delays?: readonly number[]; retryIf?: (e: unknown) => boolean; signal?: AbortSignal; sleep?: (ms: number) => Promise<void> } = {}): Promise<T> {
  const attempts = opts.attempts ?? 3;
  const delays = opts.delays ?? [250, 1000];
  const retryIf = opts.retryIf ?? isTransientStorageError;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      if (i === attempts - 1 || opts.signal?.aborted || !retryIf(err)) throw err;
      await sleep(delays[Math.min(i, delays.length - 1)] ?? 0);
    }
  }
  throw last;
}

/** Text file added to a ZIP that could not include every ad (never silently short). */
export function missingFilesNote(missing: readonly string[], restoring: number): string {
  const lines = ["Some files could not be added to this download."];
  if (missing.length) lines.push("", "Not included this time:", ...missing.map((n) => `- ${n}`));
  if (restoring > 0 || missing.length) lines.push("", "We're re-creating these ads now. They'll appear on your pack page shortly; download again in a few minutes to get everything.");
  lines.push("", "Questions? Reply to any Komendly email.");
  return `${lines.join("\n")}\n`;
}
