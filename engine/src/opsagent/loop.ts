// Ozzy Ops agent loop: every 5 min (single replica). Kill switch = AdsFeatureFlag `ops_agent` (OFF = nothing runs; it is
// in EMERGENCY_FLAGS). OPS_AGENT_DRY defaults ON: decisions are recorded in full, nothing is sent or executed.
// OPS_AGENT_REROUTE=1 (only honoured when not dry) is published in the `ops_agent` heartbeat for the re-route switch.
import type { Prisma } from "@prisma/client";
import { OPS_AGENT_FLAG, OPS_AGENT_HEARTBEAT, OPS_AGENT_RUN_EVENT, OPS_TASK_EVENT, parseTask, type AgentTask } from "../../../src/lib/ops/agent/contract";
import { LIMITS } from "../../../src/lib/ops/agent/policy";
import type { Db } from "../db";
import type { SendMail } from "../lifecycle/mail";
import { errMsg, log } from "../log";
import type { AIProvider } from "../providers/types";
import { runTask } from "./agent";
import { intakeTick } from "./intake";
import { qcRefill } from "./refill";
import { currentBuild } from "./build";
import { dailySummaryTick } from "./summary";

export const OPS_AGENT_TICK_MS = 5 * 60_000;
const DAY = 86_400_000;
const o = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export interface OpsAgentDeps { db: Db; provider: AIProvider; send: SendMail; env?: NodeJS.ProcessEnv; now?: () => Date }

export const isDry = (env: NodeJS.ProcessEnv): boolean => env.OPS_AGENT_DRY !== "0";
const SEV: Record<string, number> = { p1: 0, p2: 1, p3: 2 };
const KIND: Record<string, number> = { support: 0, payment: 1, delivery: 2, incident: 3, owner_alert: 4 };

/** Tasks due for a pass: never run in this mode, or new evidence since the last run, or the last run failed long enough ago. */
export function dueTasks(tasks: { task: AgentTask; at: Date }[], runs: { key: string; dry: boolean; status: string; at: Date }[], dry: boolean, now: Date): AgentTask[] {
  const last = new Map<string, { status: string; at: Date }>();
  for (const r of runs) if (r.dry === dry) { const p = last.get(r.key); if (!p || r.at > p.at) last.set(r.key, r); }
  return tasks
    .filter(({ task, at }) => {
      const l = last.get(task.key);
      if (!l) return true;
      if (at > l.at) return true;
      return l.status === "failed" && now.getTime() - l.at.getTime() > LIMITS.retryAfterMs;
    })
    .map((t) => t.task)
    .sort((a, b) => (SEV[a.severity] ?? 3) - (SEV[b.severity] ?? 3) || (KIND[a.kind] ?? 9) - (KIND[b.kind] ?? 9));
}

export async function opsAgentTick(d: OpsAgentDeps): Promise<{ ran: number; skipped?: string }> {
  const env = d.env ?? process.env;
  const now = (d.now ?? (() => new Date()))();
  const flag = await d.db.adsFeatureFlag.findUnique({ where: { key: OPS_AGENT_FLAG } });
  const dry = isDry(env);
  const reroute = !dry && env.OPS_AGENT_REROUTE === "1";
  const beat = async (ok: boolean, message: string, extra: Record<string, unknown> = {}) => {
    const meta = { dry, reroute, flag: Boolean(flag?.enabled), at: now.toISOString(), ...extra } as Prisma.InputJsonValue;
    await d.db.engineHeartbeat.upsert({ where: { id: OPS_AGENT_HEARTBEAT }, create: { id: OPS_AGENT_HEARTBEAT, kind: "agent", ok, message, meta }, update: { ok, message, meta } }).catch(() => undefined);
  };
  if (!flag?.enabled) { await beat(true, "off (flag ops_agent)"); return { ran: 0, skipped: "flag off" }; }
  const intake = await intakeTick(d.db, now, env);
  // Only tasks still open at their source are worked (a cleared incident or a healed pack drops out of intake).
  const openKeys = new Set(intake.keys);
  const refill = await qcRefill(d.db, dry, now).catch((e) => { log("warn", "ops agent qc refill failed", { error: errMsg(e) }); return null; });
  const dayAgo = new Date(now.getTime() - DAY);
  const [rows, runRows] = await Promise.all([
    d.db.adsEvent.findMany({ where: { name: OPS_TASK_EVENT, createdAt: { gte: new Date(now.getTime() - 45 * DAY) } }, orderBy: { createdAt: "desc" }, take: 2000, select: { props: true, createdAt: true } }),
    d.db.adsEvent.findMany({ where: { name: OPS_AGENT_RUN_EVENT, createdAt: { gte: new Date(now.getTime() - 45 * DAY) } }, orderBy: { createdAt: "desc" }, take: 2000, select: { props: true, createdAt: true } }),
  ]);
  const today = runRows.filter((r) => r.createdAt >= dayAgo).length;
  // Owner alerts filed by the mail re-route (route.ts) have no source to re-check: open for 48h.
  for (const r of rows) { const p = o(r.props); if (p.kind === "owner_alert" && now.getTime() - r.createdAt.getTime() < 2 * DAY) openKeys.add(String(p.key)); }
  const tasks: { task: AgentTask; at: Date; createdAt: Date }[] = [];
  for (const r of rows) {
    const t = parseTask(r.props);
    if (!t || t.kind === "code_fix" || !openKeys.has(t.key)) continue; // code_fix belongs to ops-coder
    const upd = o(r.props).updatedAt;
    tasks.push({ task: t, at: typeof upd === "string" ? new Date(upd) : r.createdAt, createdAt: r.createdAt });
  }
  const runs = runRows.map((r) => { const p = o(r.props); return { key: String(p.key ?? ""), dry: p.dry === true, status: String(p.status ?? ""), at: r.createdAt }; });
  // Close tasks the intake found handled earlier / cleared: one run row each (status handled_earlier), no LLM, no escalation.
  const lastStatus = new Map<string, { status: string; at: Date }>();
  for (const r of runs) if (r.dry === dry) { const p = lastStatus.get(r.key); if (!p || r.at > p.at) lastStatus.set(r.key, r); }
  const taskKeys = new Set(rows.map((r) => String(o(r.props).key ?? "")));
  let closedNow = 0;
  for (const c of intake.closed) {
    if (!taskKeys.has(c.key) || lastStatus.get(c.key)?.status === "handled_earlier") continue;
    await d.db.adsEvent.create({ data: { name: OPS_AGENT_RUN_EVENT, props: { key: c.key, kind: c.key.split(":")[0], dry, status: "handled_earlier", summary: `Closed: ${c.reason}.`, steps: 0, actions: [], reply: null, escalation: null, error: null, model: "rules", build: currentBuild(env) } as unknown as Prisma.InputJsonValue } });
    closedNow++;
  }
  const due = dueTasks(tasks, runs, dry, now);
  const budget = Math.max(0, Math.min(LIMITS.maxTasksPerTick, LIMITS.maxLlmTasksPerDay - today));
  const created = new Map(tasks.map((t) => [t.task.key, t.createdAt]));
  let ran = 0;
  for (const task of due.slice(0, budget)) {
    const r = await runTask({ db: d.db, provider: d.provider, send: d.send, dry, env, now: new Date() }, task, created.get(task.key) ?? now);
    ran++;
    log("info", "ops agent task", { key: task.key, kind: task.kind, dry, status: r.status, steps: r.steps, actions: r.actions.map((a) => `${a.tool}${a.blocked ? "(blocked)" : ""}`).join(",") });
  }
  const summary = await dailySummaryTick({ db: d.db, send: d.send, dry, env, now, openKeys }).catch((e) => { log("warn", "ops agent summary failed", { error: errMsg(e) }); return null; });
  await beat(true, `${dry ? "dry" : "live"}: ${ran} ran, ${Math.max(0, due.length - ran)} waiting`, { intake: { ...intake, keys: undefined, closed: intake.closed.length }, closedNow, refill, summary, due: due.length, ran, budgetLeft: budget - ran });
  return { ran };
}

export function startOpsAgentLoop(d: OpsAgentDeps): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await opsAgentTick(d); } catch (e) { log("error", "ops agent tick failed", { error: errMsg(e) }); } finally { running = false; }
  };
  const first = setTimeout(() => void tick(), 120_000);
  const timer = setInterval(() => void tick(), OPS_AGENT_TICK_MS);
  return () => { clearTimeout(first); clearInterval(timer); };
}
