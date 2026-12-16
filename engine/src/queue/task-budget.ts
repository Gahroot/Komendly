// Container task (process + thread) budget. Railway caps the engine at pids.max = 1,000 tasks; Chrome renders and
// ffmpeg encodes each take dozens to hundreds. On 30 Nov 2026 a burst hit the cap: Chrome could not start threads
// (pthread_create EAGAIN), then node froze with zero CPU and no heartbeat for 5 hours while paid runs waited.
// Pure rules here; the runner reads the cgroup files, stops claiming browser/encoder work when the budget is tight,
// and exits (Railway restarts the container) when it stays exhausted.

export interface TaskBudget { current: number; max: number }
export type BudgetLevel = "ok" | "tight" | "critical";

/** Above this share of pids.max, no new heavy (browser/ffmpeg) jobs are claimed. */
export const TIGHT_SHARE = 0.7;
/** At or above this share the box is effectively out of tasks. */
export const CRITICAL_SHARE = 0.92;
/** Exhausted this long (while not claiming heavy work) = stuck: exit so the platform restarts a clean container. */
export const CRITICAL_EXIT_MS = 4 * 60_000;

/** cgroup v2 pids.current / pids.max ("max" = unlimited -> null). */
export function parseTaskBudget(current: string | null, max: string | null): TaskBudget | null {
  const c = Number((current ?? "").trim());
  const m = Number((max ?? "").trim());
  if (!Number.isFinite(c) || !Number.isFinite(m) || m <= 0 || !(current ?? "").trim()) return null;
  return { current: c, max: m };
}

export function budgetLevel(b: TaskBudget | null): BudgetLevel {
  if (!b) return "ok";
  const share = b.current / b.max;
  return share >= CRITICAL_SHARE ? "critical" : share >= TIGHT_SHARE ? "tight" : "ok";
}

/** Job types that launch Chrome, HyperFrames or ffmpeg (each costs tens to hundreds of tasks). */
export function isHeavyType(type: string): boolean {
  return /render|studio|extract|capture|ingest|testimonial|review_quote|reel|adlib|edit_static|style_previews|convert_flat|brand_refresh/.test(type);
}

/** Types the runner may claim at this budget level. */
export function claimableTypes(types: readonly string[], level: BudgetLevel): string[] {
  return level === "ok" ? [...types] : types.filter((t) => !isHeavyType(t));
}

/** Tracks how long the budget has been critical; returns true once it has been for CRITICAL_EXIT_MS. */
export function nextCriticalSince(prev: number | null, level: BudgetLevel, now: number): number | null {
  return level === "critical" ? (prev ?? now) : null;
}
export function shouldExit(criticalSince: number | null, now: number): boolean {
  return criticalSince !== null && now - criticalSince >= CRITICAL_EXIT_MS;
}

/** Reads the container's budget (null off Linux / without cgroup v2). */
export async function readTaskBudget(): Promise<TaskBudget | null> {
  const { readFile } = await import("node:fs/promises");
  const [c, m] = await Promise.all([
    readFile("/sys/fs/cgroup/pids.current", "utf8").catch(() => null),
    readFile("/sys/fs/cgroup/pids.max", "utf8").catch(() => null),
  ]);
  return parseTaskBudget(c, m);
}

/** No successful heartbeat write for this long = the process is stuck (DB client or threads gone): exit and restart. */
export const LIVENESS_MS = 6 * 60_000;
export function heartbeatStale(lastOkAt: number, now: number, ms: number = LIVENESS_MS): boolean {
  return now - lastOkAt >= ms;
}

/** Waits (polling) until the container is below the tight share again, at most maxMs; resolves either way. */
export async function waitForTaskRoom(o: { signal?: AbortSignal; maxMs?: number; pollMs?: number; read?: () => Promise<TaskBudget | null>; sleep?: (ms: number) => Promise<void>; now?: () => number } = {}): Promise<{ waitedMs: number; level: BudgetLevel }> {
  const read = o.read ?? readTaskBudget;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((res) => setTimeout(res, ms)));
  const now = o.now ?? Date.now;
  const start = now();
  const maxMs = o.maxMs ?? 5 * 60_000;
  for (;;) {
    const level = budgetLevel(await read().catch(() => null));
    if (level === "ok" || o.signal?.aborted || now() - start >= maxMs) return { waitedMs: now() - start, level };
    await sleep(o.pollMs ?? 5_000);
  }
}

/** A process seen in /proc: pid, parent pid, start age in seconds, command line. */
export interface ProcRow { pid: number; ppid: number; pgid?: number; ageSec: number; cmd: string }

export function subreaperPids(rows: readonly ProcRow[], selfPpid = process.ppid): number[] {
  const tini = selfPpid > 1 && rows.some((r) => r.pid === selfPpid && /(?:^|\/)tini(?:\s|$)/.test(r.cmd));
  return tini ? [1, selfPpid] : [1];
}

/**
 * Pure: headless Chrome browsers left behind by a killed agent or render (reparented to container init pid 1, or tini
 * running as subreaper at pid 2) that have been orphaned for a while. Our own browsers have a live node parent.
 */
export function orphanBrowsers(rows: readonly ProcRow[], minAgeSec = 120, reaperPids: readonly number[] = [1]): number[] {
  const alive = new Set(rows.map((r) => r.pid));
  // A browser whose process group leader (the agent or render that started it) still runs is in use, even if it was reparented.
  return rows.filter((r) => reaperPids.includes(r.ppid) && r.ageSec >= minAgeSec && /headless|chrom(e|ium)/i.test(r.cmd) && !/--type=/.test(r.cmd)
    && !(r.pgid !== undefined && r.pgid !== r.pid && alive.has(r.pgid))).map((r) => r.pid);
}

/** Linux only: kills orphaned headless browsers (and their child processes with them). Returns how many were killed. */
export async function reapOrphanBrowsers(minAgeSec = 120): Promise<number> {
  if (process.platform !== "linux") return 0;
  const { readdir, readFile } = await import("node:fs/promises");
  const hz = 100;
  const uptime = Number((await readFile("/proc/uptime", "utf8").catch(() => "0")).split(" ")[0]);
  const rows: ProcRow[] = [];
  for (const d of await readdir("/proc").catch(() => [] as string[])) {
    if (!/^\d+$/.test(d)) continue;
    const stat = await readFile(`/proc/${d}/stat`, "utf8").catch(() => "");
    const cmd = (await readFile(`/proc/${d}/cmdline`, "utf8").catch(() => "")).replace(/\0/g, " ");
    const f = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const ppid = Number(f[1]), pgid = Number(f[2]), start = Number(f[19]);
    if (!cmd || !Number.isFinite(ppid)) continue;
    rows.push({ pid: Number(d), ppid, pgid, ageSec: uptime - start / hz, cmd });
  }
  let n = 0;
  for (const pid of orphanBrowsers(rows, minAgeSec, subreaperPids(rows))) {
    try { process.kill(pid, "SIGKILL"); n++; } catch { /* gone */ }
  }
  return n;
}

/**
 * Pure: who holds the tasks, by program (threads count against pids.max). Logged when the budget is tight so the next
 * squeeze names its cause (12 Dec: the container died at 911/1000 during two Studio turns with no hint which part).
 */
export function summarizeTasks(rows: ReadonlyArray<{ cmd: string; threads: number }>, top = 6): Array<{ prog: string; procs: number; threads: number }> {
  const by = new Map<string, { prog: string; procs: number; threads: number }>();
  for (const r of rows) {
    const parts = r.cmd.trim().split(/\s+/);
    const exe = (parts[0] ?? "?").split("/").pop() || "?";
    const kind = /chrom|headless_shell/i.test(exe) ? (parts.find((p) => p.startsWith("--type="))?.slice(7) ?? "browser") : null;
    const script = exe === "node" ? (parts.slice(1).find((p) => !p.startsWith("-"))?.split("/").slice(-2).join("/") ?? "") : "";
    const prog = kind ? `chrome:${kind}` : script ? `node ${script}` : exe;
    const g = by.get(prog) ?? { prog, procs: 0, threads: 0 };
    g.procs += 1;
    g.threads += Math.max(1, r.threads);
    by.set(prog, g);
  }
  return [...by.values()].sort((a, b) => b.threads - a.threads).slice(0, top);
}

/** Reads every process's thread count (Linux only; [] elsewhere). */
export async function readTaskHogs(top = 6): Promise<Array<{ prog: string; procs: number; threads: number }>> {
  if (process.platform !== "linux") return [];
  const { readdir, readFile } = await import("node:fs/promises");
  const rows: Array<{ cmd: string; threads: number }> = [];
  for (const d of await readdir("/proc").catch(() => [] as string[])) {
    if (!/^\d+$/.test(d)) continue;
    const stat = await readFile(`/proc/${d}/stat`, "utf8").catch(() => "");
    const cmd = (await readFile(`/proc/${d}/cmdline`, "utf8").catch(() => "")).replace(/\0/g, " ");
    if (!stat || !cmd) continue;
    const f = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    rows.push({ cmd, threads: Number(f[17]) || 1 });
  }
  return summarizeTasks(rows, top);
}
