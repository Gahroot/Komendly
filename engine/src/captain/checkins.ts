// Captain Ozzy's check-ins: turns Captain starts itself while the owner is away, so every renewal is earned by an honest report.
//   - weekly_check:   at most once per ISO week per workspace (ref "2026-W51"), only when there is something to report and
//                     the chat has been quiet for QUIET_MS (a "while you were away" report right after a conversation is noise).
//   - renewal_report: once per billing period (ref = period end "YYYY-MM-DD"), inside the 3 days before an active plan renews.
// Each one is a normal Captain turn (AdJob ozzy_captain_turn with followupId, no user message) in the owner's most recent
// Captain chat, started only while that chat is idle (busy = retry next tick). store.startCheckin is locked per
// workspace+kind+ref, so ticks, replicas and restarts can't start two. Runs only while CAPTAIN_FLAG and CAPTAIN_CHECKINS_FLAG
// are both explicitly on.
import { canSelfManage, getPlan } from "../../../src/lib/ads/billing-config";
import { isoWeekKey } from "../../../src/lib/ads/weekly-drop";
import {
  CAPTAIN_CHECKINS_FLAG, CAPTAIN_FLAG, CAPTAIN_FOLLOWUP_EVENT, CAPTAIN_OBJECTIVE_EVENT, captainFollowupSchema, captainObjectiveSchema,
  type CaptainCheckinKind,
} from "../../../src/lib/captain/contracts";
import type { Db } from "../db";
import { errMsg, log } from "../log";
import { prismaCaptainStore } from "./prisma-store";
import type { CaptainStore, CaptainWorkspaceRow } from "./store";

const DAY_MS = 86_400_000;
/** The renewal report window: the last 3 days before the plan renews. */
export const RENEWAL_WINDOW_MS = 3 * DAY_MS;
/** Both refs are created within days of now (same ISO week / inside the 3-day window), so this look-back covers the pre-check. */
const LOOKBACK_MS = 10 * DAY_MS;
/** The weekly check-in waits until the owner's Captain chat has been quiet this long (renewal reports don't wait). */
export const QUIET_MS = 2 * DAY_MS;

/** On a paid plan and not suspended: self-managed Captain plans, or any active paid plan. */
export function paidWorkspace(ws: CaptainWorkspaceRow): boolean {
  if (ws.suspendedAt) return false;
  return canSelfManage(ws) || (getPlan(ws.adsPlan) !== undefined && ws.subscriptionStatus === "active");
}

/** The renewal report's ref (period end date) when an active plan renews within the window, else null. */
export function renewalRef(ws: CaptainWorkspaceRow, now: Date): string | null {
  const end = ws.currentPeriodEnd;
  if (ws.subscriptionStatus !== "active" || !end) return null;
  const left = end.getTime() - now.getTime();
  return left > 0 && left <= RENEWAL_WINDOW_MS ? end.toISOString().slice(0, 10) : null;
}

/** Something worth a weekly check-in: Meta connected (or needing a reconnect), an objective, a team campaign or a hand-over. */
async function hasSomethingToReport(store: CaptainStore, ws: CaptainWorkspaceRow, now: Date): Promise<boolean> {
  const [objective, mandate, delegations] = await Promise.all([
    store.events(ws.id, [CAPTAIN_OBJECTIVE_EVENT], { take: 1 }),
    store.mandate(ws.id),
    store.delegations(ws.id),
  ]);
  const o = captainObjectiveSchema.safeParse(objective[0]?.props);
  if ((o.success && o.data.status !== "dropped") || mandate || delegations.length) return true;
  const meta = await store.meta(ws.id, now);
  return meta.connected || meta.needsReconnect;
}

export interface CheckinResult { workspaceId: string; kind: CaptainCheckinKind; ref: string; outcome: "started" | "exists" | "busy" | "gone" }

/** One pass over every workspace with a Captain chat. Returns what it did (started, or why not). */
export async function captainCheckinTick(store: CaptainStore, now: Date): Promise<CheckinResult[]> {
  const [on, checkins] = await Promise.all([store.flag(CAPTAIN_FLAG), store.flag(CAPTAIN_CHECKINS_FLAG)]);
  if (on !== true || checkins !== true) return [];
  const out: CheckinResult[] = [];
  for (const home of await store.captainHomes()) {
    try {
      const ws = await store.workspace(home.workspaceId);
      if (!ws || !paidWorkspace(ws)) continue;
      const [prior, tz] = await Promise.all([
        store.events(ws.id, [CAPTAIN_FOLLOWUP_EVENT], { since: new Date(now.getTime() - LOOKBACK_MS), take: 500 }),
        store.autopilotTimezone(ws.id).catch(() => null),
      ]);
      const has = (kind: CaptainCheckinKind, ref: string) => prior.some((r) => {
        const f = captainFollowupSchema.safeParse(r.props);
        return f.success && f.data.kind === kind && f.data.ref === ref;
      });
      // Renewal first: it is time-boxed. The chat is busy after one start, so the other waits for a later tick.
      const due: Array<{ kind: CaptainCheckinKind; ref: string }> = [];
      const renewal = renewalRef(ws, now);
      if (renewal && !has("renewal_report", renewal)) due.push({ kind: "renewal_report", ref: renewal });
      const week = isoWeekKey(now, tz);
      const quiet = now.getTime() - new Date(home.lastActivityAt).getTime() >= QUIET_MS;
      if (quiet && !has("weekly_check", week) && (await hasSomethingToReport(store, ws, now))) due.push({ kind: "weekly_check", ref: week });
      for (const d of due) {
        if (home.status === "queued" || home.status === "working") {
          out.push({ workspaceId: ws.id, ...d, outcome: "busy" });
          break;
        }
        const r = await store.startCheckin({ workspaceId: ws.id, sessionId: home.sessionId, ownerId: ws.ownerId, kind: d.kind, ref: d.ref, now });
        out.push({ workspaceId: ws.id, ...d, outcome: r.started ? "started" : r.reason });
        if (r.started || r.reason !== "exists") break;
      }
    } catch (e) {
      log("warn", "captain check-in failed", { workspaceId: home.workspaceId, error: errMsg(e) });
    }
  }
  return out;
}

export function startCaptainCheckinLoop(d: { db: Db; store?: CaptainStore; now?: () => Date }, everyMs = 3_600_000): () => void {
  const store = d.store ?? prismaCaptainStore(d.db);
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    captainCheckinTick(store, (d.now ?? (() => new Date()))())
      .then((r) => {
        const started = r.filter((x) => x.outcome === "started");
        if (started.length) log("info", "captain check-ins started", { n: started.length, kinds: started.map((x) => x.kind) });
      })
      .catch((e) => log("warn", "captain check-in tick failed", { error: errMsg(e) }))
      .finally(() => { running = false; });
  };
  const t = setInterval(tick, everyMs);
  return () => clearInterval(t);
}
