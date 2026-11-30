// Web side of the ops-agent re-route (Prisma; web only, never COPYed to engine/kly). Re-routing is ON only when the
// `ops_agent` flag is on AND the engine's ops_agent heartbeat (fresh) says live + OPS_AGENT_REROUTE=1.
import { prisma } from "@/lib/prisma";
import { AgentTaskSchema, OPS_AGENT_FLAG, OPS_AGENT_HEARTBEAT, OPS_TASK_EVENT } from "./contract";
import { rerouteActive } from "./policy";

let cache: { at: number; active: boolean } | null = null;

export async function opsRerouteActive(): Promise<boolean> {
  if (cache && Date.now() - cache.at < 60_000) return cache.active;
  try {
    const [flag, hb] = await Promise.all([
      prisma.adsFeatureFlag.findUnique({ where: { key: OPS_AGENT_FLAG }, select: { enabled: true } }),
      prisma.engineHeartbeat.findUnique({ where: { id: OPS_AGENT_HEARTBEAT }, select: { updatedAt: true, meta: true } }),
    ]);
    const active = rerouteActive({ flagOn: Boolean(flag?.enabled), heartbeatAt: hb?.updatedAt ?? null, meta: (hb?.meta as { dry?: unknown; reroute?: unknown } | null) ?? null, now: new Date() });
    cache = { at: Date.now(), active };
    return active;
  } catch {
    return false; // fail open to the old behaviour: Nolan gets the mail
  }
}

/** File an owner alert as an ops task (deduped by key). */
export async function fileOwnerAlertTask(t: { key: string; title: string; detail: string; severity: "p2" | "p3" }): Promise<void> {
  const task = AgentTaskSchema.parse({ kind: "owner_alert", key: t.key, title: t.title, detail: t.detail, severity: t.severity, createdBy: "ops-agent" });
  const prev = await prisma.adsEvent.findFirst({ where: { name: OPS_TASK_EVENT, props: { path: ["key"], equals: task.key } }, select: { id: true, props: true } });
  if (prev) {
    const p = (prev.props ?? {}) as Record<string, unknown>;
    await prisma.adsEvent.update({ where: { id: prev.id }, data: { props: { ...p, detail: `${String(p.detail ?? "")}\n---\n${task.detail}`.slice(-4000), updatedAt: new Date().toISOString() } } });
    return;
  }
  await prisma.adsEvent.create({ data: { name: OPS_TASK_EVENT, props: task as object } });
}
