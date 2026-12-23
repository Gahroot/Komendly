// Captain Ozzy's follow-ups: delegated work Captain promised to report back on (ad pack ready, video delivered, a proposal
// the owner decided on the web). Every minute, each CAPTAIN_FOLLOWUP_EVENT whose work finished gets ONE short assistant
// message in its chat (store.postFollowup is locked and marked, so ticks, replicas and restarts can't double-post).
import {
  APP_PAGES, appPageHref, captainAdEditSchema, CAPTAIN_ADMINS_FLAG, CAPTAIN_DECISION_EVENT, CAPTAIN_FLAG, captainDecisionSchema, captainFollowupSchema, captainProposalSchema, proposalStatus,
  type CaptainBlock, type CaptainFollowup, type CaptainProposal,
} from "../../../src/lib/captain/contracts";
import { z } from "zod";
import type { Db } from "../db";
import { errMsg, log } from "../log";
import { clip, count, money } from "./format";
import { prismaCaptainStore } from "./prisma-store";
import type { AdsEventRow, CaptainStore } from "./store";
import { adItem } from "./tools";
import { advanceAdEdit } from "./edit-ad";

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

interface Post { content: string; blocks: CaptainBlock[]; suggestions?: string[] }

async function adsPost(store: CaptainStore, row: AdsEventRow, f: CaptainFollowup): Promise<Post | null> {
  if (!f.ref) return null;
  const run = await store.run(f.ref);
  if (!run || run.workspaceId !== row.workspaceId) return null;
  const work = (status: "ready" | "failed"): CaptainBlock => ({ kind: "work", id: "f1", target: "ads", label: "Fresh ads for you", status, ref: f.ref!, href: `/ads/runs/${f.ref}` });
  if (READY_RUN.has(run.status) && run.ads.length) {
    return {
      content: `Your new ads are ready: ${count(run.ads.length)} to look at. Tell me which ones you like, or ask me to put them to work.`,
      blocks: [work("ready"), {
        kind: "ads", id: "f2", title: "Your new ads", source: "komendly",
        items: run.ads.slice(0, 12).map((a) => adItem(a, "new")),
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
  // Stopped by the owner, or tried again since: that attempt is not news. (23 Dec: "didn't finish" was posted right under the finished video.)
  if (r.status === "cancelled" || r.newerReply) return null;
  if (r.status === "error") return { content: "The video didn't finish this time. Credits are only taken for a finished video. Ask me and I'll hand it to the studio again.", blocks: [work("failed")] };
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

async function editPost(store: CaptainStore, row: AdsEventRow, f: CaptainFollowup): Promise<Post | null> {
  if (!f.ref || !row.workspaceId) return null;
  const ev = await store.event(f.ref);
  const e = captainAdEditSchema.safeParse(ev?.props);
  if (!ev || ev.workspaceId !== row.workspaceId || !e.success) return null;
  const s = await advanceAdEdit(store, row.workspaceId, e.data);
  if (s.state === "working") return null;
  const href = appPageHref("edit_ad", { runId: e.data.runId, adId: e.data.adId });
  if (s.state === "failed") {
    return { content: `I couldn't make that change to your ad. ${s.error ?? ""}`.trim(), blocks: href ? [{ kind: "notice", id: "f1", tone: "warning", text: "Your ad is still here if you want to look at it.", action: { label: "Open this ad", href } }] : [] };
  }
  const ad = await store.adById(row.workspaceId, e.data.adId);
  return {
    content: "Your ad is changed. If a copy is already running on Meta or Google, that copy keeps the old version until you publish this one.",
    blocks: ad ? [{ kind: "ads", id: "f1", title: "Your edited ad", source: "komendly", items: [adItem(ad, "new")], note: "You can undo this: just ask." }] : [],
  };
}

const googleNotice = (text: string): CaptainBlock => ({ kind: "notice", id: "f1", tone: "warning", text: clip(text, 400), action: { label: APP_PAGES.google_ads.label, href: APP_PAGES.google_ads.href } });

async function googleCreatedPost(store: CaptainStore, row: AdsEventRow, f: CaptainFollowup): Promise<Post | null> {
  if (!f.ref || !row.workspaceId) return null;
  const c = (await store.googleCampaigns(row.workspaceId)).find((r) => r.id === f.ref);
  if (!c) return null;
  if (c.status === "published") {
    return { content: `Your Google campaign${c.campaignName ? ` "${clip(c.campaignName, 90)}"` : ""} is in Google Ads. It's paused and spends nothing. Google reviews new ads, usually within a day. Tell me when you want it started and I'll prepare the card.`, blocks: [], suggestions: ["Get my Google campaign ready to start"] };
  }
  const job = c.jobId ? await store.jobState(c.jobId) : null;
  if (c.status !== "failed" && job?.status !== "failed") return null;
  return { content: "Google didn't accept the campaign, so nothing is running and nothing was spent.", blocks: [googleNotice(c.error ?? "Google gave no clear reason. Check the setup page, then ask me to try again.")] };
}

/** Say what Google shows after a start or pause, not what we asked for. */
async function googleStatePost(store: CaptainStore, row: AdsEventRow, f: CaptainFollowup): Promise<Post | null> {
  if (!f.ref || !row.workspaceId) return null;
  const job = await store.jobState(f.ref);
  if (!job || (job.status !== "succeeded" && job.status !== "failed")) return null;
  const start = job.payload.action === "enable";
  const c = (await store.googleCampaigns(row.workspaceId)).find((r) => r.id === job.payload.publishId);
  if (!c?.campaignResource) return null;
  const g = await store.google(row.workspaceId);
  const live = g.connected ? await g.live([c.campaignResource]).then((m) => m.get(c.campaignResource!) ?? null).catch(() => null) : null;
  const name = `"${clip(live?.name || c.campaignName || "Your Google campaign", 90)}"`;
  if (!live) return { content: `I asked Google to ${start ? "start" : "pause"} ${name}, but couldn't read it back, so I don't know its state for sure.`, blocks: [googleNotice("Please check this campaign in Google Ads.")] };
  if (live.serving === (start ? "enabled" : "paused")) {
    const budget = g.connected && g.currency && live.dailyBudgetMinor !== null ? ` Its budget is ${money(live.dailyBudgetMinor, g.currency)} a day.` : "";
    return { content: start ? `${name} is on at Google.${budget} It only shows once Google has approved the ad. Ask me any time how it's doing.` : `${name} is paused at Google. It stops spending.`, blocks: [] };
  }
  return { content: `${name} is still ${live.serving === "enabled" ? "ON" : "paused"} at Google: the ${start ? "start" : "pause"} didn't go through.`, blocks: [googleNotice(live.serving === "enabled" ? "It can still spend. Pause it in Google Ads now, or ask me to try again." : "Nothing is being spent. Ask me to try again.")] };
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
  // Oldest first; an approved card's own note goes before what it produced (both can be due in the same pass).
  const rank = (r: AdsEventRow) => ((r.props as { kind?: unknown } | null)?.kind === "proposal_done" ? 0 : 1);
  for (const row of [...rows].reverse().sort((a, b) => rank(a) - rank(b))) {
    const f = captainFollowupSchema.safeParse(row.props);
    if (!f.success || f.data.postedMessageId || done.has(row.id) || !row.workspaceId) continue;
    try {
      const post = f.data.kind === "ads_ready" ? await adsPost(store, row, f.data)
        : f.data.kind === "video_ready" ? await videoPost(store, f.data)
        : f.data.kind === "proposal_done" ? await proposalPost(store, row, f.data, now)
        : f.data.kind === "ad_edit" ? await editPost(store, row, f.data)
        : f.data.kind === "google_created" ? await googleCreatedPost(store, row, f.data)
        : f.data.kind === "google_state" ? await googleStatePost(store, row, f.data)
        : null;
      if (!post) continue;
      const id = await store.postFollowup({
        followupId: row.id, workspaceId: row.workspaceId, sessionId: f.data.sessionId, content: post.content,
        attachments: [{ captain: { v: 1, steps: [], blocks: post.blocks, suggestions: post.suggestions ?? [] } }],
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
