// Loads lifecycle candidates with raw SQL so the same code runs on the web app's and the engine's
// Prisma clients (structural `RawQueryDb`; no package imports, the engine imports this file).
import { AUTOPILOT_LAUNCH, EDITOR_PASS, launchOfferReadyAt } from "../billing-config";
import { FREE_ADS_WAYS, freeAdsWaysStart, LONG_TAIL, type LifecycleCandidate } from "./select";

/** Other customer-email systems (revenue lifecycle, win-back, recovery, nudges): their sends must count toward this lifecycle's 24h gap, as the revenue lifecycle already counts ours. */
const EXTERNAL_SEND_EVENTS: readonly string[] = ["rl_email_sent", "winback_email_sent", "recovery_email_sent", "live_nudge_sent", "first_win_email_sent", "proof_report_sent", "cancel_save_email_sent"];

export interface RawQueryDb {
  $queryRawUnsafe(query: string, ...values: unknown[]): Promise<unknown>;
}

/** Look-back that covers the whole schedule (last monthly fresh-ad email + slack). */
export const LOOKBACK_DAYS = Math.max(...LONG_TAIL.map((l) => l.day + l.days)) + 2;
const PAID_STATUSES = ["active", "trialing", "past_due"];

type Row = Record<string, unknown>;
const rows = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]) : []);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const date = (v: unknown): Date | null => (v instanceof Date ? v : typeof v === "string" ? new Date(v) : null);

const propsOf = (e: Row): Record<string, unknown> => (e.props && typeof e.props === "object" ? (e.props as Record<string, unknown>) : {});
const propKey = (e: Row): string | null => str(propsOf(e).key);
/** Latest founder extension (offer_extended props.until), same rule as getOfferExtensionUntil in ../launch-offer.ts. */
function extensionUntil(mine: Row[]): Date | null {
  const latest = mine.filter((e) => e.name === "offer_extended").sort((a, b) => (date(b.createdAt)?.getTime() ?? 0) - (date(a.createdAt)?.getTime() ?? 0))[0];
  const d = latest ? date(str(propsOf(latest).until)) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
}
/** Earliest paid $9 unlock (purchased event, key unlock_pack) among the events. */
function unlockAt(mine: Row[]): Date | null {
  const times = mine.filter((e) => e.name === "purchased" && propKey(e) === "unlock_pack").map((e) => date(e.createdAt)).filter((d): d is Date => d !== null);
  return times.length ? new Date(Math.min(...times.map((d) => d.getTime()))) : null;
}

/** What the "How did your ads do?" check-in needs to know (proof-checkin.ts): real use, any rough time, already answered. */
function proofFacts(mine: Row[], userId: string): Pick<LifecycleCandidate, "downloadCount" | "downloadDays" | "firstDownloadAt" | "roughSignal" | "proofAnswered"> {
  const dl = mine.filter((e) => e.name === "export_downloaded").map((e) => date(e.createdAt)).filter((d): d is Date => d !== null);
  const days = new Set(dl.map((d) => d.toISOString().slice(0, 10)));
  return {
    downloadCount: dl.length,
    downloadDays: days.size,
    firstDownloadAt: dl.length ? new Date(Math.min(...dl.map((d) => d.getTime()))) : null,
    roughSignal: mine.some((e) => e.name === "delivery_issue" || e.name === "support_ticket" || (e.name === "winback_reason" && propsOf(e).reason === "ads_not_right")),
    proofAnswered: mine.some((e) => e.name === "proof_checkin_answer" && e.userId === userId),
  };
}

/** Candidates: ads workspace owners who signed up or finished a trial in the last LOOKBACK_DAYS. `userIds` narrows (ops/script). */
export async function loadLifecycleCandidates(db: RawQueryDb, now: Date, userIds?: string[], start: Date = freeAdsWaysStart()): Promise<LifecycleCandidate[]> {
  const since = new Date(now.getTime() - LOOKBACK_DAYS * 86_400_000);
  // While the free_ads_ways announcement is open, every pre-existing user is a candidate too.
  const announceBefore = now.getTime() < start.getTime() + FREE_ADS_WAYS.openDays * 86_400_000 ? start : null;
  const users = rows(
    await db.$queryRawUnsafe(
      `SELECT DISTINCT ON (u.id) u.id, u.email, u.name, u."createdAt", u."emailVerifiedAt",
              w.id AS "workspaceId", w."adsPlan", w."subscriptionStatus", w."suspendedAt", w."trialUsedAt",
              EXISTS (SELECT 1 FROM "ShopifyShop" s WHERE s."workspaceId" = w.id AND s."uninstalledAt" IS NULL) AS "shopifyBilled"
         FROM "User" u JOIN "AdsWorkspace" w ON w."ownerId" = u.id AND w."parentWorkspaceId" IS NULL
        WHERE ($2::text[] IS NOT NULL AND u.id = ANY($2::text[]))
           OR ($2::text[] IS NULL AND (u."createdAt" >= $1
               OR COALESCE(u."createdAt" < $3, false)
               OR EXISTS (SELECT 1 FROM "AdsEvent" p WHERE p."workspaceId" = w.id AND p.name = 'purchased' AND p."createdAt" >= $1 AND p.props->>'key' = 'unlock_pack')
               OR EXISTS (SELECT 1 FROM "AdRun" r WHERE r."workspaceId" = w.id AND r."isTrial" AND r."completedAt" >= $1)))
        ORDER BY u.id, w."createdAt" ASC`,
      since,
      userIds ?? null,
      announceBefore,
    ),
  );
  if (!users.length) return [];
  const uids = users.map((u) => String(u.id));
  const wids = users.map((u) => String(u.workspaceId));
  const [runs, events, started, readyTimes, failed] = await Promise.all([
    db.$queryRawUnsafe(
      `SELECT DISTINCT ON (r."workspaceId") r.id, r."workspaceId", r."completedAt",
              (SELECT count(*) FROM "Ad" a WHERE a."runId" = r.id AND a.status::text = 'ready'
                 AND COALESCE(a."visualBrief"->>'locked', 'false') <> 'true')::int AS ready,
              -- Free ready ads whose files still exist (unpaid trial files expire: engine ASSET_TTL_DAYS + cleanup.ts).
              (SELECT count(*) FROM "Ad" a WHERE a."runId" = r.id AND a.status::text = 'ready'
                 AND COALESCE(a."visualBrief"->>'locked', 'false') <> 'true'
                 AND EXISTS (SELECT 1 FROM "AdAsset" x WHERE x."adId" = a.id AND x.ratio <> 'preview'
                               AND (x."expiresAt" IS NULL OR x."expiresAt" > $2)))::int AS "withFiles"
         FROM "AdRun" r
        WHERE r."workspaceId" = ANY($1::text[]) AND r."isTrial" AND r."completedAt" IS NOT NULL
          AND r.status::text IN ('completed', 'partial')
        ORDER BY r."workspaceId", r."completedAt" ASC`,
      wids,
      now,
    ),
    db.$queryRawUnsafe(
      `SELECT name, "userId", "workspaceId", "runId", props, "createdAt" FROM "AdsEvent"
        WHERE ("userId" = ANY($1::text[]) OR "workspaceId" = ANY($2::text[]))
          AND name IN ('email_sent', 'email_unsubscribed', 'purchased', 'paid_converted', 'signed_up', 'trial_blocked', 'email_replied', 'export_downloaded', 'delivery_issue', 'support_ticket', 'winback_reason', 'proof_checkin_answer', 'offer_extended', ${EXTERNAL_SEND_EVENTS.map((n) => `'${n}'`).join(', ')})`,
      uids,
      wids,
    ),
    // A failed or canceled run is not "started": those users get pack_failed, then the start nudges again (select.ts).
    db.$queryRawUnsafe(`SELECT DISTINCT "workspaceId" FROM "AdRun" WHERE "workspaceId" = ANY($1::text[]) AND kind <> 'gift' AND status::text NOT IN ('failed', 'canceled')`, wids),
    // Launch Quarter window (mirror of getLaunchOfferReadyAt in ../launch-offer.ts, which needs the web Prisma client):
    // per trial run, when each ready main (non-bonus) ad got its first non-preview asset, plus the run's completion.
    db.$queryRawUnsafe(
      `SELECT r.id, r."workspaceId", r."completedAt",
              (SELECT min(x."createdAt") FROM "AdAsset" x WHERE x."adId" = a.id AND x.ratio <> 'preview') AS "assetAt"
         FROM "AdRun" r LEFT JOIN "Ad" a ON a."runId" = r.id AND a.status::text = 'ready'
              AND COALESCE(a."visualBrief"->>'locked', 'false') <> 'true'
        WHERE r."workspaceId" = ANY($1::text[]) AND r."isTrial"`,
      wids,
    ),
    // Latest free pack that failed with 0 ready free ads (pack_failed email).
    db.$queryRawUnsafe(
      `SELECT DISTINCT ON (r."workspaceId") r.id, r."workspaceId", COALESCE(r."completedAt", r."updatedAt") AS "failedAt"
         FROM "AdRun" r
        WHERE r."workspaceId" = ANY($1::text[]) AND r."isTrial" AND r.kind NOT IN ('gift', 'nurture') AND r.status::text = 'failed'
          AND NOT EXISTS (SELECT 1 FROM "Ad" a WHERE a."runId" = r.id AND a.status::text = 'ready'
                            AND COALESCE(a."visualBrief"->>'locked', 'false') <> 'true')
        ORDER BY r."workspaceId", r."updatedAt" DESC`,
      wids,
    ),
  ]);
  const failedBy = new Map(rows(failed).map((r) => [String(r.workspaceId), r]));
  const startedWs = new Set(rows(started).map((r) => String(r.workspaceId)));
  const runBy = new Map(rows(runs).map((r) => [String(r.workspaceId), r]));
  const ev = rows(events);
  const offerReadyBy = new Map<string, Date>();
  const perRun = new Map<string, { wid: string; completedAt: Date | null; times: Date[] }>();
  for (const r of rows(readyTimes)) {
    const id = String(r.id);
    const e = perRun.get(id) ?? { wid: String(r.workspaceId), completedAt: date(r.completedAt), times: [] };
    const t = date(r.assetAt);
    if (t) e.times.push(t);
    perRun.set(id, e);
  }
  for (const e of perRun.values()) {
    const at = launchOfferReadyAt(e.times, e.completedAt);
    const prev = offerReadyBy.get(e.wid);
    if (at && (!prev || at < prev)) offerReadyBy.set(e.wid, at);
  }
  type IndexedRow = { i: number; e: Row };
  const evByUser = new Map<string, IndexedRow[]>();
  const evByWs = new Map<string, IndexedRow[]>();
  for (let i = 0; i < ev.length; i++) {
    const e = ev[i]!;
    if (typeof e.userId === "string") {
      let list = evByUser.get(e.userId);
      if (!list) {
        list = [];
        evByUser.set(e.userId, list);
      }
      list.push({ i, e });
    }
    if (typeof e.workspaceId === "string") {
      let list = evByWs.get(e.workspaceId);
      if (!list) {
        list = [];
        evByWs.set(e.workspaceId, list);
      }
      list.push({ i, e });
    }
  }
  const mergeEvents = (byU: IndexedRow[] | undefined, byW: IndexedRow[] | undefined): Row[] => {
    if (!byU?.length) return byW ? byW.map((x) => x.e) : [];
    if (!byW?.length) return byU.map((x) => x.e);
    const out: Row[] = [];
    let a = 0;
    let b = 0;
    while (a < byU.length && b < byW.length) {
      const ua = byU[a]!;
      const wb = byW[b]!;
      if (ua.i === wb.i) {
        out.push(ua.e);
        a++;
        b++;
      } else if (ua.i < wb.i) {
        out.push(ua.e);
        a++;
      } else {
        out.push(wb.e);
        b++;
      }
    }
    while (a < byU.length) out.push(byU[a++]!.e);
    while (b < byW.length) out.push(byW[b++]!.e);
    return out;
  };
  return users.map((u): LifecycleCandidate => {
    const id = String(u.id);
    const wid = String(u.workspaceId);
    const mine = mergeEvents(evByUser.get(id), evByWs.get(wid));
    const run = runBy.get(wid);
    const fail = failedBy.get(wid);
    const paidWs = str(u.adsPlan) !== "trial" && PAID_STATUSES.includes(str(u.subscriptionStatus) ?? "") && !u.suspendedAt;
    return {
      userId: id,
      email: String(u.email),
      name: str(u.name),
      workspaceId: wid,
      adsSignup: mine.some((e) => e.name === "signed_up"),
      signedUpAt: date(u.createdAt) ?? now,
      emailVerifiedAt: date(u.emailVerifiedAt),
      unlockBoughtAt: unlockAt(mine),
      // One-time buys (the $9 unlock, the $19 editor pass) are payments but not a plan: still "paid", never "subscribed".
      subscribed: paidWs || mine.some((e) => e.name === "paid_converted" || (e.name === "purchased" && propKey(e) !== "unlock_pack" && propKey(e) !== EDITOR_PASS.key)),
      paid: paidWs || mine.some((e) => e.name === "purchased" || e.name === "paid_converted"),
      unsubscribed: mine.some((e) => e.name === "email_unsubscribed" && e.userId === id),
      shopifyBilled: u.shopifyBilled === true,
      // Auto-replies / out-of-office (props.auto, inbound route) are not a person talking to us: drips keep going.
      replied: mine.some((e) => e.name === "email_replied" && e.userId === id && propsOf(e).auto !== true),
      trialRunId: run ? String(run.id) : null,
      startedRun: startedWs.has(wid),
      trialBlocked: mine.some((e) => e.name === "trial_blocked"),
      trialCompletedAt: run ? date(run.completedAt) : null,
      offerReadyAt: offerReadyBy.get(wid) ?? null,
      readyAdCount: run ? Number(run.ready ?? 0) : 0,
      packHasFiles: run ? Number(run.withFiles ?? 0) > 0 : false,
      downloaded: mine.some((e) => e.name === "export_downloaded"),
      ...proofFacts(mine, id),
      trialUsed: Boolean(u.trialUsedAt),
      failedTrialRunId: fail ? String(fail.id) : null,
      failedTrialAt: fail ? date(fail.failedAt) : null,
      offerExtendedUntil: extensionUntil(mine),
      autopilotLaunchUsed: mine.some((e) => e.name === "purchased" && propKey(e) === AUTOPILOT_LAUNCH.key),
      sent: mine
        .filter((e) => (e.name === "email_sent" || EXTERNAL_SEND_EVENTS.includes(String(e.name))) && e.userId === id)
        .map((e) => {
          const props = (e.props && typeof e.props === "object" ? e.props : {}) as Record<string, unknown>;
          // Sends from the other customer-email systems count toward the 24h gap (as non-transactional, prefixed so they never match a lifecycle kind).
          if (e.name !== "email_sent") return { kind: `ext:${str(props.kind) ?? String(e.name)}`, runId: null, at: date(e.createdAt) ?? now };
          return { kind: str(props.kind) ?? "", runId: str(e.runId), at: date(e.createdAt) ?? now };
        }),
    };
  });
}
