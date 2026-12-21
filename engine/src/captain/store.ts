// Captain Ozzy: everything the Captain turn, its tools and the follow-up loop read or write, behind one interface.
// Production: prismaCaptainStore (./prisma-store.ts). Tests: in-memory fakes. Nothing here executes a proposal.
import type { GraphClient } from "../../../src/lib/ads/meta/core/graph-publisher";
import type { LeadEvidence, OpportunityEvidence } from "../../../src/lib/ads/team/outcomes";

export interface CaptainSessionRow { id: string; workspaceId: string; userId: string; status: string; archivedAt: Date | null }
export interface CaptainMessageRow { id: string; sessionId: string; role: string; content: string; status: string; createdAt: Date }
export interface CaptainWorkspaceRow {
  id: string; name: string; ownerId: string; adsPlan: string; subscriptionStatus: string; suspendedAt: Date | null; unlimitedUntil: Date | null;
  creditBalance: number; studioFreeVideos: number;
  /** Stripe billing period end (check-ins: the renewal report). */
  currentPeriodEnd?: Date | null;
}
export interface AdsEventRow { id: string; name: string; workspaceId: string | null; userId: string | null; props: unknown; createdAt: Date }
export interface EventInput { type: string; data: Record<string, unknown> }

/** Meta access for one workspace. `graph` is read-only use only: Captain never writes to Meta. */
export type MetaAccess =
  | { connected: true; adAccountId: string | null; graph: GraphClient }
  | { connected: false; needsReconnect: boolean; reason: string };

export interface MandateRow { status: string; state: string; stateReason: string | null; monthlyLimitMinor: number; currency: string; campaignId: string | null; adAccountId: string }
export interface LeadRow { id: string; name: string | null; metaAdId: string | null; receivedAt: Date }
export interface CreativeRow {
  id: string; runId: string; headline: string; body: string | null; kind: string; status: string; createdAt: Date;
  /** An image (or video poster) asset id the web serves at /api/ads/assets/<id>/preview to a signed-in member. */
  previewAssetId: string | null;
}
export interface ActionRow { createdAt: Date; role: string; kind: string; summary: string; outcome: string }
export interface BrandRow {
  name: string | null; url: string | null; mainOffer: string | null; audience: string | null; voice: string | null;
  /** The owner's own business domain and how it was chosen (own-business.ts). */
  domain?: string | null; source?: "owner_memory" | "growth_brief" | "own_runs" | "newest";
}

/** The owner's most recent non-archived Captain chat of a workspace (a session with at least one Captain reply). */
export interface CaptainHomeRow { sessionId: string; workspaceId: string; status: string; lastActivityAt: Date }
export type CheckinStart =
  | { started: true; followupId: string; assistantMessageId: string; jobId: string }
  | { started: false; reason: "exists" | "busy" | "gone" };

export type AdsDropStart = { created: true; runId: string; week: string } | { created: false; week: string; reason: string };

export interface CaptainStore {
  // ---- turn bookkeeping ----
  session(id: string): Promise<CaptainSessionRow | null>;
  message(id: string): Promise<CaptainMessageRow | null>;
  /** Assistant message -> streaming (only while queued/streaming), session -> working. False = the reply is already closed. */
  startTurn(o: { sessionId: string; assistantMessageId: string; jobId: string }): Promise<boolean>;
  /** Events of these types already written for a reply (a restarted turn resets the chat's progress first). */
  countEvents(messageId: string, types: readonly string[]): Promise<number>;
  writeEvents(sessionId: string, messageId: string, rows: readonly EventInput[]): Promise<void>;
  /**
   * The final write, once: only while the reply is queued/streaming (false otherwise, nothing written). The session goes
   * back to idle when this is still the session's latest reply (a delegated video turn queued after it owns the status).
   */
  finishTurn(o: { sessionId: string; assistantMessageId: string; status: "done" | "error"; content: string; attachments: unknown[]; error?: string | null }): Promise<boolean>;
  /** Up to `limit` messages created before `before`, oldest first (user + assistant text). */
  recentMessages(sessionId: string, before: Date, limit: number): Promise<Array<{ role: string; content: string; status: string }>>;

  // ---- workspace, flags, events ----
  workspace(workspaceId: string): Promise<CaptainWorkspaceRow | null>;
  /** AdsFeatureFlag: true/false when the row exists, null when it doesn't. */
  flag(key: string): Promise<boolean | null>;
  /** AdsEvent rows of this workspace with these names, newest first. */
  events(workspaceId: string, names: readonly string[], o?: { since?: Date; take?: number }): Promise<AdsEventRow[]>;
  event(id: string): Promise<AdsEventRow | null>;
  addEvent(e: { workspaceId: string; userId: string | null; name: string; props: Record<string, unknown> }): Promise<string>;

  // ---- Meta / team ----
  meta(workspaceId: string, now: Date): Promise<MetaAccess>;
  mandate(workspaceId: string): Promise<MandateRow | null>;
  delegations(workspaceId: string): Promise<Array<{ metaCampaignId: string; status: string }>>;
  autopilotTimezone(workspaceId: string): Promise<string | null>;

  // ---- data reads ----
  leads(workspaceId: string, o: { from: Date; to: Date; take: number }): Promise<LeadRow[]>;
  lead(workspaceId: string, leadId: string): Promise<{ id: string; metaAdId: string | null } | null>;
  /** LEAD_STATUS_EVENT rows (oldest first) since a time. */
  leadStatusEvents(workspaceId: string, since: Date): Promise<Array<{ createdAt: Date; props: unknown }>>;
  /** Same evidence as engine/src/jobs/lead-evidence.ts, for every ad. */
  leadEvidence(workspaceId: string, from: Date, to: Date): Promise<{ leads: LeadEvidence[]; events: Array<{ createdAt: Date; props: unknown }>; opportunities: OpportunityEvidence[] }>;
  /** The owner's OWN business (own-business.ts rule), not simply the newest brand profile. */
  brand(workspaceId: string): Promise<BrandRow | null>;
  growthBrief(workspaceId: string): Promise<{ brief: unknown; confirmed: boolean } | null>;
  /** ownOnly (default true): only ads of the owner's own business; false = every non-gift pack. */
  creative(workspaceId: string, o: { since: Date; take: number; ownOnly?: boolean }): Promise<CreativeRow[]>;
  /** One Komendly ad of the workspace (seed for a new pack). */
  adById(workspaceId: string, adId: string): Promise<CreativeRow | null>;
  /** The subset of these Komendly ad ids that are ready ads of the workspace. */
  readyAdIds(workspaceId: string, ids: readonly string[]): Promise<string[]>;
  marketingActions(workspaceId: string, since: Date): Promise<ActionRow[]>;

  // ---- delegated work ----
  /** Inputs of the Studio credit gate (canStartStudioTurn), read like the web messages route. */
  studioGate(sessionId: string): Promise<{ priorRenders: number; sessionFree: boolean; autopilot: boolean }>;
  /** A video this Captain reply already handed to the studio (restart safety). */
  existingVideo(sessionId: string, byMessageId: string): Promise<{ assistantMessageId: string } | null>;
  /** One transaction: brief message + queued assistant message + the existing studio_turn job. */
  enqueueVideo(o: { workspaceId: string; sessionId: string; brief: string; byMessageId: string; paid: boolean }): Promise<{ assistantMessageId: string; jobId: string }>;
  /** This ISO week's plan-included ad pack (engine/src/jobs/weekly.ts startWeeklyRun), steered by the owner's brief. */
  startAdsDrop(o: { workspaceId: string; ownerId: string; week: string; now: Date; focus: string }): Promise<AdsDropStart>;

  // ---- follow-ups ----
  /** CAPTAIN_FOLLOWUP_EVENT rows of every workspace since a time, newest first. */
  followups(since: Date): Promise<AdsEventRow[]>;
  run(runId: string): Promise<{ status: string; workspaceId: string; ads: CreativeRow[] } | null>;
  replyStatus(messageId: string): Promise<{ status: string; sessionId: string } | null>;
  /**
   * Post one assistant message for a follow-up, once: locked per follow-up, skipped when its marker exists or the session
   * is busy/archived. Writes the message and the posted marker (a CAPTAIN_FOLLOWUP_EVENT with postedMessageId) together.
   */
  postFollowup(o: { followupId: string; workspaceId: string; sessionId: string; content: string; attachments: unknown[]; marker: Record<string, unknown> }): Promise<string | null>;

  // ---- check-ins (self-started Captain turns) ----
  /** One row per workspace: the owner's most recent non-archived Captain session. */
  captainHomes(): Promise<CaptainHomeRow[]>;
  /**
   * Start one self-started Captain turn, once per (workspace, kind, ref): locked, skipped when a CAPTAIN_FOLLOWUP_EVENT with
   * that kind+ref exists or the session is busy/archived. One transaction: the follow-up event (postedMessageId = the reply),
   * the queued assistant message, the ozzy_captain_turn job (followupId, no user message) and session -> queued.
   */
  startCheckin(o: { workspaceId: string; sessionId: string; ownerId: string; kind: "weekly_check" | "renewal_report"; ref: string; now: Date }): Promise<CheckinStart>;
}
