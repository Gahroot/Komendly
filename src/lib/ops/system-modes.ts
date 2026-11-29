// What is LIVE, what is DRY (runs, logs, sends nothing), what is OFF, plus Kly stops. One source for
// /admin/ads/executive and the Monday scoreboard digest ("Stopped or dry"). Reads the same flags + system
// heartbeats as the monitor (src/lib/growth/systems.ts); read-only. `db` is a PrismaClient, typed loosely like
// ops/control/loader.ts so web and scripts can pass theirs.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { GROWTH_SYSTEMS, parseBeat, systemFlagKey, systemHealth, systemHeartbeatId, type SystemHealth } from "../growth/systems";

export type SystemMode = "LIVE" | "DRY" | "OFF";

/** Plain go-live bar per dry system (static; switching live is the owner's call: unset the env var). */
export const GO_LIVE_BARS: Record<string, string> = {
  activation_rescue: "Go live after reviewing 20 dry drafts (engine logs: \"revenue lifecycle email (dry run)\"), then unset CS_DRY_RUN.",
  nurture: "Go live after reviewing 20 dry drafts (engine logs: \"revenue lifecycle email (dry run)\"), then unset CS_DRY_RUN.",
  reactivation: "Go live after reviewing 10 dry drafts (engine logs), then unset CS_DRY_RUN.",
  expansion: "Go live after reviewing 10 dry drafts (engine logs), then unset CS_DRY_RUN.",
  success_agent: "Does nothing while CS_DRY_RUN=1; goes live with the other customer-success systems.",
  optimizer: "Go live after 2 weekly dry cycles whose \"DRY RUN: would\" actions (AdsEvent optimizer_action) you agree with, then unset OPTIMIZER_DRY_RUN.",
  exec_strategy: "Go live after 2 weekly dry cycles whose proposed objectives make sense to you, then unset EXEC_DRY_RUN.",
};
const DEFAULT_BAR = "Go live once you have reviewed its dry output and agree with it.";

export interface ModeRow {
  key: string;
  label: string;
  mode: SystemMode;
  health: SystemHealth | "unregistered";
  /** Dry: what the last dry cycle would have sent/done. */
  wouldAct: number;
  lastRunAt: string | null;
  lastError: string | null;
  goLive: string | null;
}

/** Pure: one row per registry system, plus any other heartbeat that reports dry:true (e.g. Kly hot follow-up). */
export function systemModes(i: { flags: Record<string, boolean>; beats: Record<string, unknown>; now: Date }): ModeRow[] {
  const rows: ModeRow[] = GROWTH_SYSTEMS.map((s) => {
    const enabled = i.flags[systemFlagKey(s.key)] === true;
    const raw = i.beats[systemHeartbeatId(s.key)];
    const beat = raw === undefined ? null : parseBeat(raw);
    const mode: SystemMode = !enabled ? "OFF" : beat?.dry ? "DRY" : "LIVE";
    return { key: s.key, label: s.label, mode, health: systemHealth(s, enabled, beat, i.now), wouldAct: mode === "DRY" ? (beat?.wouldAct ?? 0) : 0, lastRunAt: beat?.lastRunAt ?? null, lastError: beat?.lastError ?? null, goLive: mode === "DRY" ? (GO_LIVE_BARS[s.key] ?? DEFAULT_BAR) : null };
  });
  const known = new Set(GROWTH_SYSTEMS.map((s) => systemHeartbeatId(s.key)));
  for (const [id, meta] of Object.entries(i.beats)) {
    if (known.has(id) || !meta || typeof meta !== "object" || (meta as { dry?: unknown }).dry !== true) continue;
    const m = meta as { label?: unknown; wouldAct?: unknown; lastRunAt?: unknown; lastError?: unknown; goLive?: unknown };
    rows.push({ key: id, label: typeof m.label === "string" ? m.label : id, mode: "DRY", health: "unregistered", wouldAct: typeof m.wouldAct === "number" ? m.wouldAct : 0, lastRunAt: typeof m.lastRunAt === "string" ? m.lastRunAt : null, lastError: typeof m.lastError === "string" ? m.lastError : null, goLive: typeof m.goLive === "string" ? m.goLive : DEFAULT_BAR });
  }
  return rows;
}

export interface KlyStops {
  /** Current governor stop reason when Kly reports it (heartbeat meta.governor); null = sending allowed. */
  governor: string | null;
  /** False when the Kly heartbeat does not report governor state: then `lastGovernorStop` is the best evidence. */
  governorReported: boolean;
  lastGovernorStop: { at: string; summary: string } | null;
  /** OUTBOUND_DRY_RUN=1 on the kly service. */
  dryRun: boolean;
  /** Kly heartbeat state when it is not plainly "running" (sending off, waiting for mailboxes...). */
  state: string | null;
  pausedDomains: { domain: string; reason: string }[];
}

const DAY = 86_400_000;

/** Pure: the digest's "Stopped or dry" lines (empty = everything switched on is live). */
export function stoppedOrDryLines(modes: readonly ModeRow[], kly: KlyStops | null): string[] {
  const out: string[] = [];
  if (kly) {
    if (kly.governor) out.push(`Kly governor STOPPED all cold sending: ${kly.governor}`);
    else if (!kly.governorReported && kly.lastGovernorStop) out.push(`Kly governor stop logged ${kly.lastGovernorStop.at.slice(0, 10)}: ${kly.lastGovernorStop.summary} (Kly does not report whether it is still in force)`);
    if (kly.dryRun) out.push("Kly cold email is in DRY RUN (OUTBOUND_DRY_RUN=1): nothing is sent.");
    else if (kly.state && kly.state !== "running") out.push(`Kly: ${kly.state}`);
    if (kly.pausedDomains.length) out.push(`Paused sending domains (${kly.pausedDomains.length}): ${kly.pausedDomains.map((d) => `${d.domain} (${d.reason})`).join(", ")}`);
  }
  for (const m of modes.filter((r) => r.mode === "DRY")) out.push(`DRY ${m.label}: would have acted on ${m.wouldAct} last cycle. ${m.goLive ?? ""}`.trim());
  const off = modes.filter((r) => r.mode === "OFF");
  if (off.length) out.push(`OFF (${off.length}): ${off.map((r) => r.key).join(", ")}`);
  return out;
}

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

export async function loadKlyStops(db: any, now = new Date()): Promise<KlyStops | null> {
  try {
    const [hb, domains, last] = await Promise.all([
      db.engineHeartbeat.findUnique({ where: { id: "kly" } }),
      db.outboundDomain.findMany({ where: { paused: true }, select: { domain: true, pausedReason: true }, orderBy: { domain: "asc" } }),
      db.klyDecision.findFirst({ where: { kind: "governor", createdAt: { gte: new Date(now.getTime() - 30 * DAY) } }, orderBy: { createdAt: "desc" }, select: { summary: true, createdAt: true } }),
    ]);
    const meta = (hb?.meta && typeof hb.meta === "object" ? hb.meta : {}) as Record<string, unknown>;
    return {
      governor: str(meta.governor),
      governorReported: "governor" in meta,
      lastGovernorStop: last ? { at: last.createdAt.toISOString(), summary: String(last.summary) } : null,
      dryRun: meta.dryRun === true,
      state: str(meta.state),
      pausedDomains: (domains as Array<{ domain: string; pausedReason: string | null }>).map((d) => ({ domain: d.domain, reason: d.pausedReason ?? "admin" })),
    };
  } catch {
    return null;
  }
}

export async function loadSystemModes(db: any, now = new Date()): Promise<ModeRow[]> {
  const [flagRows, beatRows] = await Promise.all([
    db.adsFeatureFlag.findMany({ where: { key: { startsWith: "sys_" } }, select: { key: true, enabled: true } }),
    db.engineHeartbeat.findMany({ where: { id: { not: "kly" } }, select: { id: true, meta: true } }),
  ]);
  const flags: Record<string, boolean> = {};
  for (const f of flagRows as Array<{ key: string; enabled: boolean }>) flags[f.key] = f.enabled;
  const beats: Record<string, unknown> = {};
  for (const b of beatRows as Array<{ id: string; meta: unknown }>) beats[b.id] = b.meta;
  return systemModes({ flags, beats, now });
}

/** Everything the digest's "Stopped or dry" block needs. Never throws (null-safe for the cron). */
export async function loadStoppedOrDry(db: any, now = new Date()): Promise<{ modes: ModeRow[]; kly: KlyStops | null; lines: string[] }> {
  const [modes, kly] = await Promise.all([loadSystemModes(db, now).catch(() => [] as ModeRow[]), loadKlyStops(db, now)]);
  const lines = stoppedOrDryLines(modes, kly);
  if (!modes.length) lines.unshift("Could not read system flags/heartbeats: check /admin/ads/executive.");
  if (!kly) lines.unshift("Could not read Kly status: check /admin/ads/outbound.");
  return { modes, kly, lines };
}
