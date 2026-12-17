// Owner growth sweep (docs/product/owner-growth-service.md): finishes inquiries a web crash left behind — opportunities
// saved but never drafted, attempts drafted but never dispatched. Same shared pipeline as the web (src/lib/owner-growth/
// pipeline.ts), so the same policy gate decides. Idempotent: unique attempt key + atomic pre-send claim; a tick never
// overlaps itself (in-process guard; the engine runs one replica). Paused workspaces are skipped. Real sends still need
// AdsFeatureFlag sys_inquiry_reply (missing/off = dry run) and the opt-out secret.
import { FOLLOW_UP_FLAG, INQUIRY_REPLY_FLAG } from "../../../src/lib/owner-growth/contracts";
import { sweepOwnerGrowth, type GrowthDb, type PipelineDeps, type SendOutcome, type SweepResult } from "../../../src/lib/owner-growth/pipeline";
import { sweepFollowUps, type FollowUpDb, type FollowUpSweep } from "../../../src/lib/owner-growth/followup-server";
import { heartbeatTick, type HeartbeatDb, type HeartbeatTick } from "../../../src/lib/owner-growth/heartbeat-server";
import type { Db } from "../db";
import { createSmtpSender, smtpConfigured } from "../lifecycle/mail";
import { errMsg, log } from "../log";
import type { AIProvider } from "../providers/types";
import { smtpSend } from "./follow-up-live";

type Env = NodeJS.ProcessEnv;
let running = false;

export function engineGrowthDeps(db: Db, provider: Pick<AIProvider, "text">, env: Env = process.env, o: { send?: PipelineDeps["send"]; notify?: PipelineDeps["notify"]; now?: () => number } = {}): PipelineDeps {
  const smtp = smtpSend(env);
  const from = env.SMTP_FROM || env.SMTP_USER || "ozzy@komendly.com";
  return {
    db: db as unknown as GrowthDb,
    text: async (req) => { const r = await provider.text({ system: req.system, prompt: req.prompt, jsonSchema: req.jsonSchema, reasoning: "low" }); return { text: r.text, json: r.json }; },
    textLabel: "engine codex",
    send: o.send ?? (async (m): Promise<SendOutcome> => {
      const r = await smtp({ to: m.to, from, replyTo: m.replyTo ?? null, subject: m.subject, text: m.text, html: m.html, headers: m.headers });
      if (r.status === "accepted" || r.status === "delivered") return { status: "accepted", providerRef: m.headers["Message-ID"] };
      if (r.status === "definitely_not_sent") return { status: "not_sent", error: "mail server not reachable or not configured" };
      return { status: "uncertain", error: "mail server outcome unknown" };
    }),
    notify: o.notify ?? (async (m) => {
      if (!smtpConfigured(env)) { log("info", "owner growth alert (log only)", { to: m.to, subject: m.subject }); return; }
      await createSmtpSender(env)({ ...m, headers: { "X-Komendly-Notice": "owner-growth-alert" } });
    }),
    sitePilotWorkspace: env.KOMENDLY_INQUIRY_WORKSPACE_ID?.trim(),
    flagOn: async () => Boolean((await db.adsFeatureFlag.findUnique({ where: { key: INQUIRY_REPLY_FLAG } }))?.enabled),
    followUpFlagOn: async () => Boolean((await db.adsFeatureFlag.findUnique({ where: { key: FOLLOW_UP_FLAG } }))?.enabled),
    appUrl: (env.LIFECYCLE_APP_URL || env.NEXT_PUBLIC_APP_URL || "https://www.komendly.com").replace(/\/$/, ""),
    // Must match the web app's inboundSecret() order so opt-out links verify there.
    secret: env.GROWTH_INBOUND_SECRET?.trim() || env.LIFECYCLE_EMAIL_SECRET?.trim() || null,
    now: o.now,
  };
}

/** Runner tick (every minute). Returns null when a previous tick is still running. */
export async function ownerGrowthSweepTick(deps: PipelineDeps): Promise<SweepResult | null> {
  if (running) return null;
  running = true;
  try {
    const r = await sweepOwnerGrowth(deps);
    if (r.drafted || r.dispatched) log("warn", "owner growth sweep finished work a crash left behind", { ...r });
    return r;
  } catch (e) {
    log("warn", "owner growth sweep failed", { error: errMsg(e) });
    return null;
  } finally {
    running = false;
  }
}

let followRunning = false;
/**
 * Runner tick (every 5 minutes): step-2 follow-up to unanswered inquiries. Same gate as the first reply (dispatchAttempt ->
 * enforce). Flag sys_inquiry_followup off/unreadable = dry run: recorded, nothing sent, only for workspaces with a follow-up rule.
 */
export async function followUpSweepTick(deps: PipelineDeps): Promise<FollowUpSweep | null> {
  if (followRunning) return null;
  followRunning = true;
  try {
    const r = await sweepFollowUps({ ...deps, db: deps.db as FollowUpDb });
    if (r.created || r.cancelled) log("info", "inquiry follow-up sweep", { ...r });
    return r;
  } catch (e) {
    log("warn", "inquiry follow-up sweep failed", { error: errMsg(e) });
    return null;
  } finally {
    followRunning = false;
  }
}

/** Runner tick (hourly; the job itself keeps one check per workspace per day). Flag sys_work_heartbeat off = does nothing (fail closed). */
export async function workHeartbeatTick(db: Db, env: Env = process.env, o: { send?: (m: { to: string; subject: string; text: string; html: string; headers: Record<string, string> }) => Promise<void>; now?: () => number } = {}): Promise<HeartbeatTick | null> {
  try {
    const send = o.send ?? (async (m) => {
      if (!smtpConfigured(env)) throw new Error("SMTP not configured"); // not sent: the claim is released, tomorrow retries
      await createSmtpSender(env)(m);
    });
    return await heartbeatTick({ db: db as unknown as HeartbeatDb, send, now: o.now, appUrl: (env.LIFECYCLE_APP_URL || env.NEXT_PUBLIC_APP_URL || "https://www.komendly.com").replace(/\/$/, "") });
  } catch (e) {
    log("warn", "work heartbeat tick failed", { error: errMsg(e) });
    return null;
  }
}
