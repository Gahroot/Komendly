import { changePreview, PREVIEW_STATE, previewJobKey, previewJobPayload, previewStateKey, previewStateSchema } from "../../../src/lib/follow-up/preview";
import { classifyFixturePaymentCount, FIXTURE_PAYMENT_COUNT_QUERY, isPilotShop, PILOT_API_VERSION, PILOT_SHOP } from "../../../src/lib/shopify/fixture-payment";
import type { Db } from "../db";
import type { ClaimedJob } from "../queue/queue";

type PaymentEvidence = ReturnType<typeof classifyFixturePaymentCount>;
export type ProbePayment = () => Promise<PaymentEvidence>;

async function fetchPilotPayment(): Promise<PaymentEvidence> {
  if (process.env.FOLLOW_UP_SHOPIFY_PILOT_ENABLED !== "1") return "unverified";
  const token = process.env.FOLLOW_UP_SHOPIFY_PILOT_TOKEN?.trim();
  if (!token) return "unverified";
  const response = await fetch(`https://${PILOT_SHOP}/admin/api/${PILOT_API_VERSION}/graphql.json`, {
    method: "POST", headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": token },
    body: JSON.stringify({ query: FIXTURE_PAYMENT_COUNT_QUERY }), signal: AbortSignal.timeout(10_000), redirect: "error",
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined);
    return "unverified";
  }
  return classifyFixturePaymentCount(await response.json());
}

const installedPilot = {
  shopDomain: PILOT_SHOP, uninstalledAt: null, redactedAt: null,
} as const;

/** Processes synthetic opportunities only. The pilot query is read-only and there is no sender. */
export async function runFollowUpPreview(db: Db, job: Pick<ClaimedJob, "id" | "workspaceId" | "payload">, now: () => Date, probePayment: ProbePayment = fetchPilotPayment) {
  const payload = previewJobPayload.parse(job.payload);
  const { workspaceId } = job;
  const scenario = payload.scenario ?? "background";
  if (!workspaceId || job.id !== previewJobKey(workspaceId, payload.revision, scenario)) throw new Error("Invalid follow-up preview job.");

  let pilotPayment: PaymentEvidence = "unverified";
  if (scenario === "shopify_payment") {
    const [install, row] = await Promise.all([
      db.shopifyShop.findUnique({ where: { ...installedPilot, workspaceId }, select: { shopDomain: true, scopes: true } }),
      db.adsEvent.findUnique({ where: { id: previewStateKey(workspaceId), workspaceId, name: PREVIEW_STATE }, select: { props: true } }),
    ]);
    const state = row && previewStateSchema.parse(row.props);
    if (isPilotShop(install) && state && state.revision === payload.revision && state.rule?.kind === "conversion" && !state.rule.paused) {
      // Do not hold a DB lock or log third-party payloads while checking Shopify.
      try { pilotPayment = await probePayment(); } catch { /* Unknown provider state holds the test. */ }
    }
  }

  return db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ ownerId: string }[]>`SELECT "ownerId" FROM "AdsWorkspace" WHERE id = ${workspaceId} FOR UPDATE`;
    const ownerId = rows[0]?.ownerId;
    if (!ownerId) return { status: "skipped", reason: "workspace_removed" } as const;
    const row = await tx.adsEvent.findUnique({ where: { id: previewStateKey(workspaceId), workspaceId, name: PREVIEW_STATE, userId: ownerId }, select: { props: true } });
    if (!row) return { status: "skipped", reason: "preview_missing" } as const;
    const state = previewStateSchema.parse(row.props);
    if (state.rule?.paused || state.revision !== payload.revision) return { status: "skipped", reason: "preview_changed" } as const;
    if (scenario === "shopify_payment") {
      const shop = await tx.shopifyShop.findUnique({ where: { ...installedPilot, workspaceId }, select: { shopDomain: true, scopes: true } });
      if (!isPilotShop(shop)) pilotPayment = "unverified";
    }
    const owner = await tx.user.findUnique({ where: { id: ownerId }, select: { createdAt: true } });
    if (!owner) return { status: "skipped", reason: "owner_missing" } as const;
    const next = changePreview(state, { action: "test", scenario, revision: payload.revision }, { workspaceId, signupAt: owner.createdAt.getTime(), now: now().getTime(), pilotPayment });
    if (next.error || next.state === state) return { status: "skipped", reason: "nothing_to_record" } as const;
    const activity = next.state.history[0];
    if (!activity) throw new Error("Follow-up preview activity is missing.");
    await tx.adsEvent.update({ where: { id: previewStateKey(workspaceId) }, data: { props: next.state } });
    await tx.adsEvent.create({ data: { name: "follow_up_preview_test", workspaceId, userId: ownerId,
      props: { mode: "simulation", scenario: activity.scenario, outcome: activity.outcome, elapsedMs: activity.elapsedMs, ...(activity.paymentEvidence ? { evidence: activity.paymentEvidence } : {}) } } });
    return { status: "simulated", outcome: activity.outcome, ...(activity.paymentEvidence ? { evidence: activity.paymentEvidence } : {}) } as const;
  });
}
