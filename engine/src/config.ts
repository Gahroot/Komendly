// Engine configuration from env. Read once at boot and passed down explicitly.
import os from "node:os";

function int(env: NodeJS.ProcessEnv, name: string, def: number): number {
  const v = env[name];
  if (!v) return def;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`${name} must be a number`);
  return n;
}

export interface EngineConfig {
  port: number;
  workerId: string;
  concurrency: number;
  pollMs: number;
  staleLockMs: number;
  /** How often a worker refreshes lockedAt on its running jobs (must be well below staleLockMs). */
  leaseRenewMs: number;
  /** Worker slots reserved for run-start work (extract/plan). */
  startLaneSlots: number;
  maxMotion: number;
  heartbeatMs: number;
  aiProvider: "codex" | "openai";
  sharedSecret: string | undefined;
  scratchDir: string;
  assetTtlDays: number;
  cleanupEveryMs: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): EngineConfig {
  const provider = env.AI_PROVIDER ?? "codex";
  if (provider !== "codex" && provider !== "openai") throw new Error("AI_PROVIDER must be codex|openai");
  return {
    port: int(env, "PORT", 4100),
    // Unique per boot: after a crash Railway restarts the same container (same hostname, same pid), and a reused id hid the dead
    // process's jobs from recoverOrphanedJobs ("not mine to recover") for the whole 15 min stale window (12 Dec).
    workerId: env.ENGINE_WORKER_ID ?? `worker:${os.hostname()}:${process.pid}:${Date.now().toString(36)}`,
    concurrency: int(env, "ENGINE_CONCURRENCY", 20),
    pollMs: int(env, "ENGINE_POLL_MS", 1000),
    staleLockMs: int(env, "ENGINE_STALE_LOCK_MS", 15 * 60_000),
    leaseRenewMs: int(env, "ENGINE_LEASE_RENEW_MS", 30_000),
    startLaneSlots: int(env, "ENGINE_START_LANE_SLOTS", 1),
    // Animated renders running at once on this replica (each runs Chrome + ffmpeg); prod hit 967-1000/1000 tasks at 2-3 concurrent renders (19 Dec).
    maxMotion: int(env, "ENGINE_MAX_MOTION", 2),
    heartbeatMs: int(env, "ENGINE_HEARTBEAT_MS", 30_000),
    aiProvider: provider,
    sharedSecret: env.ENGINE_SHARED_SECRET || undefined,
    scratchDir: env.ENGINE_SCRATCH_DIR ?? os.tmpdir(),
    // Unpaid trial files: 35 days, so the day 7-30 lifecycle emails still link to a pack with images (paying workspaces are never swept).
    assetTtlDays: int(env, "ASSET_TTL_DAYS", 35),
    cleanupEveryMs: int(env, "CLEANUP_EVERY_MS", 10 * 60_000),
  };
}
