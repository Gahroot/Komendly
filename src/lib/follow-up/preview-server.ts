import { type Prisma } from "@prisma/client";
import { getCookieUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getOrCreateWorkspace } from "@/lib/ads/workspace";
import { isPilotShop, PILOT_SHOP } from "@/lib/shopify/fixture-payment";
import { changePreview, emptyPreview, PREVIEW_JOB, PREVIEW_STATE, previewJobKey, previewJobPayload, previewStateKey, previewStateSchema, type PreviewCommand } from "./preview";

export function previewAvailable() {
  return process.env.FOLLOW_UP_PREVIEW_ENABLED === "1";
}

export async function previewOwner() {
  if (!previewAvailable()) return null;
  const user = await getCookieUser();
  if (!user) return null;
  const workspace = await getOrCreateWorkspace(user);
  return workspace.ownerId === user.id ? { user, workspace } : null;
}

async function loadState(db: Pick<Prisma.TransactionClient, "adsEvent">, workspaceId: string) {
  const row = await db.adsEvent.findUnique({ where: { id: previewStateKey(workspaceId), workspaceId, name: PREVIEW_STATE }, select: { props: true } });
  return row ? previewStateSchema.parse(row.props) : emptyPreview;
}

export async function loadPreviewProgress(workspaceId: string) {
  const state = await loadState(prisma, workspaceId);
  if (!state.rule || state.rule.paused) return { state };
  const scenarios = ["background", "shopify_payment"] as const;
  const ids = scenarios.map((scenario) => previewJobKey(workspaceId, state.revision, scenario));
  const jobs = await prisma.adJob.findMany({ where: { workspaceId, type: PREVIEW_JOB, id: { in: ids } }, select: { id: true, status: true }, orderBy: { createdAt: "desc" } });
  const job = jobs.find(({ status }) => status === "queued" || status === "running" || status === "failed")
    ?? jobs.find(({ status }) => status === "dead");
  if (!job) return { state: jobs.some(({ status }) => status === "succeeded") ? await loadState(prisma, workspaceId) : state };
  return { state, job: { scenario: job.id === ids[1] ? "shopify_payment" as const : "background" as const, status: job.status === "dead" ? "failed" as const : "pending" as const } };
}

export async function loadPreview(workspaceId: string) {
  const [progress, installation] = await Promise.all([
    loadPreviewProgress(workspaceId),
    prisma.shopifyShop.findFirst({ where: { workspaceId, uninstalledAt: null, redactedAt: null }, select: { shopDomain: true, scopes: true } }),
  ]);
  return { ...progress, installation };
}

export async function savePreview(owner: NonNullable<Awaited<ReturnType<typeof previewOwner>>>, command: PreviewCommand) {
  const { workspace, user } = owner;
  return prisma.$transaction(async (tx) => {
    // Serialize preview changes with one short, workspace-scoped row lock; no provider I/O in the transaction.
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "AdsWorkspace" WHERE id = ${workspace.id} AND "ownerId" = ${user.id} FOR UPDATE`;
    if (rows.length !== 1) throw new Error("Workspace ownership changed.");
    const state = await loadState(tx, workspace.id);
    if (command.action === "test" && (command.scenario === "background" || command.scenario === "shopify_payment")) {
      const scenario = command.scenario;
      if (command.revision !== state.revision || !state.rule || state.rule.paused) {
        return { state, error: "Review the current rule and make sure the preview is active." };
      }
      if (scenario === "shopify_payment") {
        const shop = await tx.shopifyShop.findUnique({ where: { shopDomain: PILOT_SHOP, workspaceId: workspace.id, uninstalledAt: null, redactedAt: null }, select: { shopDomain: true, scopes: true } });
        if (!isPilotShop(shop) || state.rule.kind !== "conversion") {
          return { state, error: "This test needs the connected Komendly Test Store and a checkout follow-up rule." };
        }
      }
      if (state.history.some((entry) => entry.version === state.rule?.version && entry.scenario === scenario)) {
        return { state, notice: "That background test already ran for this rule. Check activity for its result." };
      }
      const id = previewJobKey(workspace.id, state.revision, scenario);
      const activeJob = await tx.adJob.findFirst({ where: { workspaceId: workspace.id, type: PREVIEW_JOB,
        id: { in: [previewJobKey(workspace.id, state.revision, "background"), previewJobKey(workspace.id, state.revision, "shopify_payment")] },
        status: { in: ["queued", "running", "failed"] } }, select: { id: true } });
      if (activeJob && activeJob.id !== id) return { state, error: "Wait for the current test to finish before starting another." };
      const job = await tx.adJob.upsert({ where: { id }, update: {}, create: { id, workspaceId: workspace.id,
        type: PREVIEW_JOB, payload: previewJobPayload.parse({ revision: state.revision, scenario }), runAt: new Date(Date.now() + 30_000) }, select: { status: true } });
      if (job.status === "dead") return { state, job: { scenario, status: "failed" as const }, error: "This test couldn’t finish. Reapprove the rule to try again." };
      return { state, job: { scenario, status: "pending" as const }, notice: scenario === "shopify_payment"
        ? "Shopify payment test queued. It will check the test order in 30 seconds, even if you sign out."
        : "Background test queued for 30 seconds from now. You can sign out and come back to check activity." };
    }
    const next = changePreview(state, command, { workspaceId: workspace.id, now: Date.now(), signupAt: user.createdAt.getTime() });
    if (next.state !== state) {
      const props: Prisma.InputJsonObject = next.state;
      await tx.adsEvent.upsert({ where: { id: previewStateKey(workspace.id) },
        create: { id: previewStateKey(workspace.id), name: PREVIEW_STATE, workspaceId: workspace.id, userId: user.id, props }, update: { props } });
      if (command.action === "test") {
        const row = next.state.history[0];
        await tx.adsEvent.create({ data: { name: "follow_up_preview_test", workspaceId: workspace.id, userId: user.id,
          props: { mode: "simulation", scenario: row.scenario, outcome: row.outcome, elapsedMs: row.elapsedMs } } });
      }
    }
    return next;
  });
}
