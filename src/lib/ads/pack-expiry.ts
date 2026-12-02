// A free pack's files are deleted after ASSET_TTL_DAYS (engine/src/jobs/cleanup.ts sweeps AdAsset rows past expiresAt for
// workspaces that never paid). Pure (client-safe).

/** Same default as the engine's ASSET_TTL_DAYS (engine/src/config.ts). */
export const ASSET_TTL_DAYS = 35;

export const EXPIRED_LINE = `These files expired after ${ASSET_TTL_DAYS} days.`;

/**
 * True for a finished pack whose ready ads have no files at all, with nothing being re-created, and that finished more than
 * ASSET_TTL_DAYS ago: the engine's sweep took them. A younger pack with no files is still being made or fixed ("Preparing").
 * `since` = when the pack finished (completedAt, else createdAt).
 */
export function packExpired(input: { status: string; ads: readonly { status: string; assetCount: number }[]; restoring: number; since: Date; now: Date }): boolean {
  if (!["completed", "partial"].includes(input.status) || input.restoring > 0) return false;
  const ready = input.ads.filter((a) => a.status === "ready");
  if (ready.length === 0 || ready.some((a) => a.assetCount > 0)) return false;
  return input.now.getTime() - input.since.getTime() > ASSET_TTL_DAYS * 86_400_000;
}
