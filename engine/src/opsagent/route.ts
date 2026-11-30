// Engine side of the ops-agent re-route: installs the process-wide mail router (lifecycle/mail.ts) used by every SMTP
// sender (delivery-watch, incidents, monitor, lifecycle/founder notes...). Active only while flag ops_agent is ON, the
// agent is live (OPS_AGENT_DRY=0) and OPS_AGENT_REROUTE=1. Owner alerts become ops tasks except human-only ones;
// Reply-To moves from Nolan's inboxes to hello@getkomendly.com (read by kly IMAP into email_replied).
import type { Prisma } from "@prisma/client";
import { AgentTaskSchema, OPS_AGENT_FLAG, OPS_TASK_EVENT } from "../../../src/lib/ops/agent/contract";
import { routeMail } from "../../../src/lib/ops/agent/policy";
import type { Db } from "../db";
import { setMailRouter, type OutMail } from "../lifecycle/mail";
import { errMsg, log } from "../log";
import { isDry } from "./loop";

export function rerouteConfigured(env: NodeJS.ProcessEnv): boolean {
  return !isDry(env) && env.OPS_AGENT_REROUTE === "1";
}

export async function fileOwnerAlert(db: Db, t: { key: string; title: string; detail: string; severity: "p2" | "p3" }): Promise<void> {
  const task = AgentTaskSchema.parse({ kind: "owner_alert", ...t, createdBy: "ops-agent" });
  const prev = await db.adsEvent.findFirst({ where: { name: OPS_TASK_EVENT, props: { path: ["key"], equals: task.key } }, select: { id: true, props: true } });
  if (prev) {
    const p = (prev.props ?? {}) as Record<string, unknown>;
    await db.adsEvent.update({ where: { id: prev.id }, data: { props: { ...p, detail: `${String(p.detail ?? "")}\n---\n${task.detail}`.slice(-4000), updatedAt: new Date().toISOString() } as Prisma.InputJsonValue } });
    return;
  }
  await db.adsEvent.create({ data: { name: OPS_TASK_EVENT, props: task as unknown as Prisma.InputJsonValue } });
}

export function installMailRouter(db: Db, env: NodeJS.ProcessEnv = process.env): void {
  if (!rerouteConfigured(env)) { setMailRouter(null); return; }
  let cache: { at: number; on: boolean } | null = null;
  const flagOn = async () => {
    if (cache && Date.now() - cache.at < 60_000) return cache.on;
    const f = await db.adsFeatureFlag.findUnique({ where: { key: OPS_AGENT_FLAG }, select: { enabled: true } }).catch(() => null);
    cache = { at: Date.now(), on: Boolean(f?.enabled) };
    return cache.on;
  };
  setMailRouter(async (m: OutMail) => {
    try {
      const route = routeMail(m, { active: await flagOn(), defaultReplyTo: env.SMTP_REPLY_TO, env, now: new Date() });
      if (route.action === "task") { await fileOwnerAlert(db, route.task); log("info", "owner alert re-routed to ops agent", { key: route.task.key }); return null; }
      return { ...m, replyTo: route.replyTo };
    } catch (e) {
      log("warn", "mail router failed: sending unchanged", { error: errMsg(e) });
      return m;
    }
  });
  log("info", "ops agent mail re-route installed");
}
