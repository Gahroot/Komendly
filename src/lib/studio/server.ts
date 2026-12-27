// Ozzy Studio server helpers: tenant guards, account summary and row -> view serialization.
import type { AdsWorkspace, StudioMessage, StudioRender, StudioSession, StudioUpload, User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { AdsHttpError, getOrCreateWorkspace, isPaidWorkspace, requireUser, requireWorkspaceMember } from "@/lib/ads/workspace";
import { isStudioLaunchOfferOpen, STUDIO_LAUNCH_OFFER } from "@/lib/hub/money-model";
import { getLaunchOfferState, type LaunchOfferState } from "@/lib/ads/launch-offer";
import { arbitrateStudioOffer } from "./bridge";
import { canBuyUnlimitedWeek, isUnlimitedPlan, unlimitedPassActive } from "@/lib/ads/billing-config";
import type { MessageStatus, RenderView, StudioAccountView, ThreadEvent, ThreadMessage, UploadView } from "./thread";
import { renderAttachments, steerForOf } from "./contracts";
import { captainFromAttachments } from "./captain-thread";

export interface StudioAccess {
  user: User;
  workspace: AdsWorkspace;
}

/** Signed-in user + their primary workspace (created on first use). */
export async function studioAccess(): Promise<StudioAccess> {
  const user = await requireUser();
  return { user, workspace: await getOrCreateWorkspace(user) };
}

/** A session the caller may see (workspace member), else 404. Never trusts client ids. */
export async function requireStudioSession(sessionId: string): Promise<StudioAccess & { session: StudioSession }> {
  const session = await prisma.studioSession.findUnique({ where: { id: sessionId } });
  if (!session) throw new AdsHttpError(404, "not_found", "Not found.");
  const access = await requireWorkspaceMember({ workspaceId: session.workspaceId });
  return { user: access.user, workspace: access.workspace, session };
}

/** True when a key lives under one of the caller's workspaces' studio prefix. */
export async function workspaceOwnsKey(userId: string, key: string): Promise<boolean> {
  const m = /^studio\/([^/]+)\//.exec(key);
  if (!m?.[1] || key.includes("..")) return false;
  const member = await prisma.adsWorkspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: m[1], userId } }, select: { userId: true } });
  return member !== null;
}

/**
 * Account + the ONE offer to show (bridge.ts arbitrateStudioOffer): an open Launch Quarter window replaces the
 * Studio launch offer. Pass `lq` from getLaunchOfferState (studioAccountFor does); without it no LQ is assumed.
 */
export function studioAccount(ws: AdsWorkspace, now: Date, lq: LaunchOfferState | null = null): StudioAccountView {
  const paid = isPaidWorkspace(ws);
  const choice = arbitrateStudioOffer({ paid, suspended: ws.suspendedAt !== null, launchQuarterOpen: lq?.open === true, studioLaunchOpen: isStudioLaunchOfferOpen(ws.studioOfferReadyAt, now) });
  const open = choice === "studio_launch";
  return {
    launchQuarter: { open: choice === "launch_quarter", endsAt: choice === "launch_quarter" && lq?.expiresAt ? lq.expiresAt.toISOString() : null },
    balance: ws.creditBalance,
    paid,
    plan: ws.adsPlan,
    freeVideosLeft: ws.studioFreeVideos,
    unlimitedUntil: unlimitedPassActive(ws, now) && ws.unlimitedUntil ? ws.unlimitedUntil.toISOString() : null,
    canBuyUnlimitedWeek: canBuyUnlimitedWeek(ws),
    unlimited: isUnlimitedPlan(ws, now),
    offer: {
      open,
      endsAt: open && ws.studioOfferReadyAt ? new Date(ws.studioOfferReadyAt.getTime() + STUDIO_LAUNCH_OFFER.windowHours * 3_600_000).toISOString() : null,
    },
  };
}

/** studioAccount with the workspace's Launch Quarter state read from the DB (server truth). */
export async function studioAccountFor(ws: AdsWorkspace, now: Date = new Date()): Promise<StudioAccountView> {
  const [lq, bp] = await Promise.all([
    isPaidWorkspace(ws) ? Promise.resolve(null) : getLaunchOfferState(ws.id, now),
    prisma.brandProfile.findFirst({ where: { workspaceId: ws.id }, orderBy: { updatedAt: "desc" }, select: { name: true, domain: true, url: true } }),
  ]);
  return { ...studioAccount(ws, now, lq), brand: bp ? { name: bp.name, site: bp.domain || bp.url } : null };
}

export const ACTIVE_SESSION_STATUSES = ["queued", "working"] as const;

function attachmentIds(json: unknown, field: string): string[] {
  if (!Array.isArray(json)) return [];
  const out: string[] = [];
  for (const a of json) {
    if (a && typeof a === "object" && typeof (a as Record<string, unknown>)[field] === "string") out.push((a as Record<string, string>)[field] as string);
  }
  return out;
}

const STATUSES: readonly string[] = ["queued", "streaming", "done", "error", "cancelled"];

export function messageView(m: StudioMessage): ThreadMessage {
  const status = (STATUSES.includes(m.status) ? m.status : "done") as MessageStatus;
  const final = status !== "queued" && status !== "streaming";
  // Captain answers carry their steps/cards/suggestions in attachments; video replies get no `captain` key at all.
  const captain = m.role === "assistant" ? captainFromAttachments(m.attachments) : null;
  return {
    id: m.id,
    role: m.role === "user" ? "user" : "assistant",
    // In-flight assistant content is rebuilt from text deltas.
    content: final || m.role === "user" ? m.content : "",
    status,
    createdAt: m.createdAt.toISOString(),
    uploadIds: m.role === "user" ? attachmentIds(m.attachments, "uploadId") : [],
    steps: [],
    previews: [],
    question: null,
    renderIds: attachmentIds(m.attachments, "renderId"),
    phase: null,
    phaseLabel: null,
    error: m.error,
    final: final && m.role === "assistant",
    ...(captain ? { captain } : {}),
    ...(m.role === "user" && attachmentIds(m.attachments, "captainBriefFor").length ? { handoff: true } : {}),
    ...(m.role === "user" && steerForOf(m.attachments) ? { steerFor: steerForOf(m.attachments)! } : {}),
  };
}

export function renderView(r: StudioRender, label?: string | null): RenderView {
  return {
    ...(label ? { label } : {}),
    id: r.id,
    version: r.version,
    ratio: r.ratio,
    seconds: r.seconds,
    watermarked: r.watermarked,
    free: r.free,
    messageId: r.messageId,
    posterKey: r.posterKey,
    shareToken: r.shareToken,
    createdAt: r.createdAt.toISOString(),
  };
}

export function uploadView(u: StudioUpload): UploadView {
  return { id: u.id, filename: u.filename, mime: u.mime, bytes: u.bytes, status: u.status, key: u.key, posterKey: u.posterKey, durationSec: u.durationSec };
}

export function eventView(e: { id: bigint; messageId: string | null; type: string; data: unknown }): ThreadEvent {
  const data = e.data && typeof e.data === "object" && !Array.isArray(e.data) ? (e.data as Record<string, unknown>) : {};
  return { id: e.id.toString(), messageId: e.messageId, type: e.type, data };
}

export function sessionSummary(s: StudioSession) {
  return { id: s.id, title: s.title, status: s.status, freeVideo: s.freeVideo, lastActivityAt: s.lastActivityAt.toISOString(), archived: s.archivedAt !== null, autopilot: s.autopilotWeek !== null };
}

/** Event ids are BigInt; parse a client cursor safely. */
export function parseCursor(raw: string | null | undefined): bigint {
  if (!raw || !/^\d{1,19}$/.test(raw)) return BigInt(0);
  return BigInt(raw);
}

/** Everything the chat needs to render a session: messages, renders, uploads, replayable events and the account. */
export async function loadStudioThread(session: StudioSession, workspace: AdsWorkspace) {
  const [messages, renders, uploads, last, account] = await Promise.all([
    prisma.studioMessage.findMany({ where: { sessionId: session.id }, orderBy: { createdAt: "asc" }, take: 500 }),
    prisma.studioRender.findMany({ where: { sessionId: session.id }, orderBy: { version: "asc" } }),
    prisma.studioUpload.findMany({ where: { sessionId: session.id }, orderBy: { createdAt: "asc" } }),
    prisma.studioEvent.findFirst({ where: { sessionId: session.id }, orderBy: { id: "desc" }, select: { id: true, createdAt: true } }),
    studioAccountFor(workspace),
  ]);
  // A turn can deliver several labelled videos (A/B, ratios): the labels live on the message's attachments.
  const labels = new Map(messages.flatMap((m) => renderAttachments(m.attachments).flatMap((a) => (a.label ? [[a.renderId, a.label] as const] : []))));
  const active = messages.filter((m) => m.role === "assistant" && (m.status === "queued" || m.status === "streaming")).map((m) => m.id);
  // Finished messages: replay structure (steps, previews, questions, renders) but not text. Active ones: everything.
  // Fetch the newest 3,000 matching events and reverse so long sessions never drop the latest turns on reload.
  const recentEvents = await prisma.studioEvent.findMany({
    where: { sessionId: session.id, OR: [{ type: { not: "text_delta" } }, { messageId: { in: active } }] },
    orderBy: { id: "desc" },
    take: 3000,
  });
  const events = recentEvents.reverse();
  return {
    session: sessionSummary(session),
    messages: messages.map(messageView),
    renders: renders.map((r) => renderView(r, labels.get(r.id))),
    uploads: uploads.map(uploadView),
    events: events.map(eventView),
    lastEventId: last ? last.id.toString() : "0",
    lastEventAt: last ? last.createdAt.toISOString() : null,
    account,
  };
}
