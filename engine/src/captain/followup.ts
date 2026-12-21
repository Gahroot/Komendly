// Captain Ozzy's follow-ups: delegated work Captain promised to report back on (ad pack ready, video delivered, a proposal
// the owner decided on the web). Every minute, each CAPTAIN_FOLLOWUP_EVENT whose work finished gets ONE short assistant
// message in its chat (store.postFollowup is locked and marked, so ticks, replicas and restarts can't double-post).
import {
  CAPTAIN_ADMINS_FLAG, CAPTAIN_DECISION_EVENT, CAPTAIN_FLAG, captainDecisionSchema, captainFollowupSchema, captainProposalSchema, proposalStatus,
  type CaptainBlock, type CaptainFollowup, type CaptainProposal,
} from "../../../src/lib/captain/contracts";
import { z } from "zod";
import type { Db } from "../db";
import { errMsg, log } from "../log";
import { clip, count } from "./format";
import { prismaCaptainStore } from "./prisma-store";
import type { AdsEventRow, CaptainStore } from "./store";
import { appUrl } from "./tools";

const WINDOW_MS = 7 * 86_400_000;
const detailRows = z.array(z.object({ label: z.string().min(1), value: z.string().min(1) }));

/** The proposal card's rows: the owner-facing lines the engine stored in checks.details (writeProposal), else the ad account id. */
export function proposalDetails(p: Pick<CaptainProposal, "checks" | "adAccountId">): Array<{ label: string; value: string }> {
  const rows = detailRows.safeParse(p.checks.details);
  if (rows.success && rows.data.length) return rows.data.slice(0, 10).map((d) => ({ label: clip(d.label, 40), value: clip(d.value, 160) }));
  return p.adAccountId ? [{ label: "Ad account", value: p.adAccountId }] : [];
}
const READY_RUN = new Set(["completed", "partial"]);
const DEAD_RUN = new Set(["failed", "canceled"]);

interface Post { content: string; blocks: CaptainBlock[] }

async function adsPost(store: CaptainStore, row: AdsEventRow, f: CaptainFollowup): Promise<Post | null> {
  if (!f.ref) return null;
  const run = await store.run(f.ref);
  if (!run || run.workspaceId !== row.workspaceId) return null;
  const work = (status: "ready" | "failed"): CaptainBlock => ({ kind: "work", id: "f1", target: "ads", label: "Fresh ads for you", status, ref: f.ref!, href: `/ads/runs/${f.ref}` });
  if (READY_RUN.has(run.status) && run.ads.length) {
    const base = appUrl();
    return {
      content: `Your new ads are ready: ${count(run.ads.length)} to look at. Tell me which ones you like, or ask me to put them to work.`,
      blocks: [work("ready"), {
        kind: "ads", id: "f2", title: "Your new ads", source: "komendly",
        items: run.ads.slice(0, 12).map((a) => ({
          id: a.id, name: clip(a.headline || "Untitled ad", 140), headline: clip(a.headline, 200), ...(a.body ? { body: clip(a.body, 600) } : {}),
          ...(a.previewAssetId && base.startsWith("https://") ? { imageUrl: `${base}/api/ads/assets/${encodeURIComponent(a.previewAssetId)}/preview` } : {}),
          status: a.status, badge: "new" as const, metrics: [],
        })),
      }],
    };
  }
  if (DEAD_RUN.has(run.status) || READY_RUN.has(run.status)) {
    return { content: "This week's ads didn't come out this time. They're included in your plan, so nothing was charged; you can try again from Ad Packs.", blocks: [work("failed")] };
  }
  return null;
}

async function videoPost(store: CaptainStore, f: CaptainFollowup): Promise<Post | null> {
  if (!f.ref) return null;
  const r = await store.replyStatus(f.ref);
  if (!r || r.sessionId !== f.sessionId) return null;
  const work = (status: "ready" | "failed"): CaptainBlock => ({ kind: "work", id: "f1", target: "video", label: "Your new video", status, ref: f.sessionId, href: `/studio/${f.sessionId}` });
  if (r.status === "done") return { content: "Your video is done: it's just above. Want changes, or shall I find it a place in your ads?", blocks: [work("ready")] };
  if (r.status === "error" || r.status === "cancelled") return { content: "The video didn't finish this time. Credits are only taken for a finished video. Ask me and I'll hand it to the studio again.", blocks: [work("failed")] };
  return null;
}

async function proposalPost(store: CaptainStore, row: AdsEventRow, f: CaptainFollowup, now: Date): Promise<Post | null> {
  if (!f.ref || !row.workspaceId) return null;
  const ev = await store.event(f.ref);
  const p = captainProposalSchema.safeParse(ev?.props);
  if (!ev || ev.workspaceId !== row.workspaceId || !p.success) return null;
  const decisions = (await store.events(row.workspaceId, [CAPTAIN_DECISION_EVENT], { since: ev.createdAt, take: 500 }))
    .flatMap((r) => { const d = captainDecisionSchema.safeParse(r.props); return d.success && d.data.proposalId === ev.id ? [d.data] : []; });
  const status = proposalStatus(p.data, decisions, now);
  if (status === "pending" || status === "approved") return null;
  const note = decisions[0]?.note;
  // An approved credit-paid pack: a work block to follow it (the ads_ready follow-up posts the ads when they're done).
  const runId = status === "executed" && p.data.action === "ads_pack" && typeof decisions[0]?.receipts?.runId === "string" ? (decisions[0].receipts.runId as string) : null;
  const content = note ?? (status === "declined" ? "You declined it, so nothing changed." : status === "expired" ? "That proposal expired, so nothing changed. Ask me for a fresh one." : status === "executed" ? "Done." : "That couldn't be done, so nothing changed.");
  return {
    content: clip(content, 600),
    blocks: [{
      kind: "proposal", id: "f1", proposalId: ev.id, action: p.data.action, title: p.data.title, summary: p.data.summary,
      details: proposalDetails(p.data), consentText: p.data.consentText, expiresAt: p.data.expiresAt, status,
    }, ...(runId ? [{ kind: "work" as const, id: "f2", target: "ads" as const, label: "Your new ad pack", status: "working" as const, ref: runId, href: `/ads/runs/${runId}` }] : [])],
  };
}

/** One pass: post every finished follow-up once. Returns the posted message ids. */
export async function captainFollowupTick(store: CaptainStore, now: Date): Promise<string[]> {
  // Captain on for everyone, or for admins during the canary (follow-ups only exist in chats where Captain already answered).
  const [allOn, adminsOn] = await Promise.all([store.flag(CAPTAIN_FLAG), store.flag(CAPTAIN_ADMINS_FLAG)]);
  if (allOn !== true && adminsOn !== true) return [];
  const rows = await store.followups(new Date(now.getTime() - WINDOW_MS));
  const done = new Set<string>();
  for (const r of rows) {
    const p = r.props as { followupId?: unknown; postedMessageId?: unknown } | null;
    if (typeof p?.followupId === "string" && typeof p.postedMessageId === "string") done.add(p.followupId);
  }
  const posted: string[] = [];
  for (const row of [...rows].reverse()) {
    const f = captainFollowupSchema.safeParse(row.props);
    if (!f.success || f.data.postedMessageId || done.has(row.id) || !row.workspaceId) continue;
    try {
      const post = f.data.kind === "ads_ready" ? await adsPost(store, row, f.data)
        : f.data.kind === "video_ready" ? await videoPost(store, f.data)
        : f.data.kind === "proposal_done" ? await proposalPost(store, row, f.data, now)
        : null;
      if (!post) continue;
      const id = await store.postFollowup({
        followupId: row.id, workspaceId: row.workspaceId, sessionId: f.data.sessionId, content: post.content,
        attachments: [{ captain: { v: 1, steps: [], blocks: post.blocks, suggestions: [] } }],
        marker: { kind: f.data.kind, sessionId: f.data.sessionId, ref: f.data.ref, at: now.toISOString(), followupId: row.id },
      });
      if (id) {
        posted.push(id);
        done.add(row.id);
      }
    } catch (e) {
      log("warn", "captain follow-up failed", { followupId: row.id, error: errMsg(e) });
    }
  }
  return posted;
}

export function startCaptainFollowupLoop(d: { db: Db; store?: CaptainStore; now?: () => Date }, everyMs = 60_000): () => void {
  const store = d.store ?? prismaCaptainStore(d.db);
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    captainFollowupTick(store, (d.now ?? (() => new Date()))())
      .then((ids) => ids.length && log("info", "captain follow-ups posted", { n: ids.length }))
      .catch((e) => log("warn", "captain follow-up tick failed", { error: errMsg(e) }))
      .finally(() => { running = false; });
  };
  const t = setInterval(tick, everyMs);
  return () => clearInterval(t);
}
