// Owner growth: the provider adapter contract. Pure TS + zod (no Next/Prisma imports).
// Every tool a business already uses (Stripe, Jobber, Cal.com, QuickBooks, ...) is one adapter. An adapter declares what
// it covers (capabilities), how the owner connects it (auth kinds), and how its events are normalized into the shapes the
// growth service already stores: NormalizedOpportunity (GrowthOpportunity), PaymentInput (GrowthPayment) and StageUpdate
// (a booking/quote moving an opportunity's stage). The Prisma glue lives in ../results-server.ts and ../providers-server.ts.
import { z } from "zod";
import type { NormalizedOpportunity } from "../contracts";
import type { PaymentInput } from "../results";

export const CAPABILITIES = ["lead", "booking", "quote", "invoice", "payment", "customer"] as const;
export type Capability = (typeof CAPABILITIES)[number];
export const AUTH_KINDS = ["oauth", "api_key", "webhook_secret"] as const;
export type AuthKind = (typeof AUTH_KINDS)[number];
/** How events reach us: pushed by webhook, pulled by the hourly cron, or both (webhook + polling fallback). */
export type Delivery = "webhook" | "poll" | "both";

export const PROVIDER_IDS = ["web_form", "meta_lead", "jobber", "stripe", "calcom", "quickbooks"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

// ---------- normalized stage update (booking / quote) ----------
/** Stages a provider can move an opportunity to. booked/cancelled/no_show/held = a booking; quoted/lost = a quote. */
export const PROVIDER_STAGES = ["booked", "cancelled", "no_show", "held", "quoted", "lost"] as const;
export type ProviderStage = (typeof PROVIDER_STAGES)[number];

export const stageUpdateSchema = z.object({
  provider: z.enum(PROVIDER_IDS),
  kind: z.enum(["booking", "quote"]),
  /** The provider object (Cal.com booking uid, QuickBooks estimate id). */
  objectId: z.string().min(1).max(200),
  /** Unique per delivery-worthy change: replays of the same change are ignored. */
  eventKey: z.string().min(1).max(300),
  stage: z.enum(PROVIDER_STAGES),
  mode: z.enum(["live", "test"]),
  contactEmail: z.string().max(320).nullable(),
  contactName: z.string().max(200).nullable(),
  contactPhone: z.string().max(50).nullable(),
  title: z.string().max(300).nullable(),
  /** Booking start, when the provider gives one (epoch ms). */
  startsAt: z.number().nullable(),
  valueMinor: z.number().int().min(0).nullable(),
  currency: z.string().length(3).nullable(),
  occurredAt: z.number(),
  note: z.string().max(500).nullable(),
});
export type StageUpdate = z.infer<typeof stageUpdateSchema>;

/** What one provider event turned into. A single event can yield several (e.g. a refund and a stage change). */
export type NormalizedEvent =
  | { type: "opportunity"; opportunity: NormalizedOpportunity }
  | { type: "payment"; payment: PaymentInput }
  | { type: "stage"; update: StageUpdate }
  | { type: "refund"; provider: ProviderId; providerPaymentId: string | null; customerEmail: string | null; refundId: string; amountMinor: number | "all"; occurredAt: number };

// ---------- coverage ----------
export type CoverageState = "connected" | "not_connected" | "stale" | "error";
export interface ChannelCoverage { key: ProviderId; label: string; gives: string; state: CoverageState; lastEventAt: string | null; note: string; covers: Capability[] }
/** The connection facts the coverage card needs, whatever the provider stores them in. */
export interface ConnectionStatus {
  /** connected | error | disconnected | pending | linked | reconnect | null (never connected). */
  status: string | null;
  mode?: string | null;
  lastOkAt?: number | null;
  lastEventAt: number | null;
  lastError?: string | null;
  /** Web form only: the inbound link exists. */
  hasLink?: boolean;
}

export interface ProviderAdapter {
  id: ProviderId;
  label: string;
  capabilities: readonly Capability[];
  authKinds: readonly AuthKind[];
  delivery: Delivery;
  /** Plain words for the coverage card: what this source gives Ozzy. */
  gives: string;
  /** Raw provider object name -> normalizer. Unknown or unusable objects yield []. */
  normalize: Record<string, (raw: unknown, ctx: { now: number; mode?: "live" | "test" }) => NormalizedEvent[]>;
  coverage: (s: ConnectionStatus, now: number) => Omit<ChannelCoverage, "key" | "label" | "gives" | "covers">;
}

export const iso = (t: number | null | undefined) => (t ? new Date(t).toISOString() : null);

// ---------- stage rules ----------
const RANK: Record<string, number> = { new: 0, responded: 1, handed_off: 1, qualified: 2, booked: 3, cancelled: 3, no_show: 3, held: 4, quoted: 5, won: 9, lost: 9, closed: 9 };
const BOOKING = new Set(["booked", "cancelled", "no_show", "held"]);

/**
 * The stage an opportunity moves to for a provider update, or null (no change). Never regresses: a won/lost/closed
 * opportunity or one with an outcome stays put; a booking event never undoes a quote. Within one booking, later events win
 * (cancel after book, no-show after held), but an event older than the current stage time is ignored (late redelivery).
 */
export function nextStage(cur: { stage: string; stageAt: number; outcome: string | null }, u: Pick<StageUpdate, "stage" | "occurredAt">): ProviderStage | null {
  if (cur.outcome || (RANK[cur.stage] ?? 0) >= 9) return null;
  if (cur.stage === u.stage) return null;
  if (u.stage === "lost") return "lost";
  const from = RANK[cur.stage] ?? 0;
  const to = RANK[u.stage]!;
  if (BOOKING.has(cur.stage) && BOOKING.has(u.stage)) return u.occurredAt >= cur.stageAt ? u.stage : null;
  return to > from ? u.stage : null;
}
