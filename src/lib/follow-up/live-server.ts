import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { actionProps, attemptId, emptySync, LIVE, activatedId, storeConstraints, productHandleFrom, summarize, nextCreative, workflowId, workflowState, type HistoryRow, type WorkflowState } from "./live";
import { PREVIEW_STATE, previewStateKey, previewStateSchema } from "./preview";
import type { previewOwner } from "./preview-server";

type Owner = NonNullable<Awaited<ReturnType<typeof previewOwner>>>;
export const liveAvailable = () => process.env.FOLLOW_UP_PREVIEW_ENABLED === "1" && Boolean(process.env.FOLLOW_UP_SHOPIFY_CLIENT_ID?.trim());
const asJson = (v: unknown) => v as Prisma.InputJsonObject;

async function loadState(db: Pick<Prisma.TransactionClient, "adsEvent">, ws: string): Promise<WorkflowState | null> {
  const row = await db.adsEvent.findUnique({ where: { id: workflowId(ws) }, select: { props: true, name: true, workspaceId: true } });
  const p = row && row.name === LIVE.STATE && row.workspaceId === ws ? workflowState.safeParse(row.props) : null;
  return p?.success ? p.data : null;
}

export async function loadLive(ws: string, now = Date.now()) {
  const [state, shop, rows] = await Promise.all([
    loadState(prisma, ws),
    prisma.shopifyShop.findFirst({ where: { workspaceId: ws, uninstalledAt: null, redactedAt: null }, select: { shopDomain: true, storeUrl: true } }),
    prisma.adsEvent.findMany({ where: { workspaceId: ws, name: { in: [LIVE.SOURCE, LIVE.ACTION, LIVE.OUTCOME] }, createdAt: { gte: new Date(now - 92 * 864e5) } },
      orderBy: { createdAt: "desc" }, take: 3000, select: { id: true, name: true, createdAt: true, props: true } }),
  ]);
  const history: HistoryRow[] = rows.map((r) => ({ id: r.id, name: r.name, createdAt: r.createdAt.getTime(), props: r.props }));
  const storeUrl = shop?.storeUrl ?? (shop ? `https://${shop.shopDomain}` : "");
  return { state, shop, history, summary: summarize(history, now), next: shop ? nextCreative(history, now, storeUrl) : null, focus: state ? storeConstraints(history, now)[0] ?? null : null };
}

export type LiveCommand = { action: "activate" } | { action: "pause" } | { action: "resume" };
export async function changeLive(owner: Owner, command: LiveCommand, now = Date.now()): Promise<{ ok: boolean; message: string }> {
  const { workspace, user } = owner;
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "AdsWorkspace" WHERE id = ${workspace.id} AND "ownerId" = ${user.id} FOR UPDATE`;
    if (locked.length !== 1) return { ok: false, message: "Only this workspace's owner can change Ozzy." };
    const current = await loadState(tx, workspace.id);
    if (command.action === "pause" || command.action === "resume") {
      if (!current) return { ok: false, message: "Ozzy isn't live yet." };
      const next = { ...current, revision: current.revision + 1, status: command.action === "pause" ? "paused" as const : "active" as const };
      await tx.adsEvent.update({ where: { id: workflowId(workspace.id) }, data: { props: asJson(next) } });
      return { ok: true, message: command.action === "pause" ? "Paused. Nothing new will be sent, and queued follow-ups stop." : "Ozzy is live again." };
    }
    const shop = await tx.shopifyShop.findFirst({ where: { workspaceId: workspace.id, uninstalledAt: null, redactedAt: null }, select: { shopDomain: true } });
    if (!shop) return { ok: false, message: "Connect your Shopify store first." };
    const row = await tx.adsEvent.findUnique({ where: { id: previewStateKey(workspace.id), workspaceId: workspace.id, name: PREVIEW_STATE }, select: { props: true } });
    const preview = row ? previewStateSchema.parse(row.props) : null;
    const r = preview?.rule;
    if (!r || r.paused) return { ok: false, message: "Approve your rule first." };
    const version = `p${r.version}`;
    const rule = { kind: r.kind, url: r.url, offer: r.offer, message: r.message, delayHours: r.delayHours, version, approvedAt: now, productHandle: productHandleFrom(r.url) };
    const next: WorkflowState = current
      ? { ...current, revision: current.revision + 1, status: "active", shopDomain: shop.shopDomain, rules: { ...current.rules, [r.kind]: rule } }
      : { revision: 1, status: "active", shopDomain: shop.shopDomain, activatedAt: now, testMode: process.env.FOLLOW_UP_SEND_MODE !== "live", rules: { [r.kind]: rule }, sync: emptySync };
    await tx.adsEvent.upsert({ where: { id: workflowId(workspace.id) }, create: { id: workflowId(workspace.id), name: LIVE.STATE, workspaceId: workspace.id, userId: user.id, props: asJson(next) }, update: { props: asJson(next) } });
    // Time-to-first-action evidence: signup -> active, verified workflow (PRD "first 30 minutes").
    await tx.adsEvent.createMany({ data: [{ id: activatedId(workspace.id, version), name: LIVE.ACTIVATED, workspaceId: workspace.id, userId: user.id,
      props: { kind: r.kind, version, elapsedMs: now - user.createdAt.getTime(), shop: shop.shopDomain } }], skipDuplicates: true });
    return { ok: true, message: "Ozzy is live. It checks your store every 5 minutes, even when you're signed out." };
  });
}

/** Owner "Try again" on a held follow-up. Only for holds where no send attempt started (a possibly-sent message stays in review). */
export async function retryAction(owner: Owner, id: string, now = Date.now()): Promise<{ ok: boolean; message: string }> {
  const { workspace, user } = owner;
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "AdsWorkspace" WHERE id = ${workspace.id} AND "ownerId" = ${user.id} FOR UPDATE`;
    if (locked.length !== 1) return { ok: false, message: "Only this workspace's owner can do that." };
    const row = await tx.adsEvent.findUnique({ where: { id }, select: { props: true, workspaceId: true, name: true } });
    const p = row && row.workspaceId === workspace.id && row.name === LIVE.ACTION ? actionProps.safeParse(row.props) : null;
    if (!p?.success || (p.data.status !== "needs_review" && p.data.status !== "handoff")) return { ok: false, message: "That follow-up can't be retried." };
    const tries = await tx.adsEvent.count({ where: { workspaceId: workspace.id, name: LIVE.ATTEMPT, id: { in: [1, 2, 3, 4].map((n) => attemptId(`${id}:${n}`)) } } });
    if (tries > 0) return { ok: false, message: "A send may already have happened. Check with the buyer before sending again." };
    const job = await tx.adJob.findUnique({ where: { id }, select: { payload: true } });
    const state = await loadState(tx, workspace.id);
    const rule = state?.rules[p.data.kind];
    if (!job || !state || state.status !== "active" || !rule) return { ok: false, message: "Resume Ozzy first, then try again." };
    // The owner's retry runs under the rule that is live now.
    const payload = { ...(job.payload as Record<string, unknown>), ruleVersion: rule.version, offerUrl: rule.url };
    await tx.adsEvent.update({ where: { id }, data: { props: asJson({ ...p.data, status: "queued", reason: null, at: now, dueAt: now, ruleVersion: rule.version }) } });
    await tx.adJob.create({ data: { id: `${id}:ro${now}`, type: LIVE.ACTION_JOB, workspaceId: workspace.id, payload: payload as Prisma.InputJsonValue, runAt: new Date(now), maxAttempts: 1 } });
    return { ok: true, message: "Queued. Ozzy re-checks Shopify before sending." };
  });
}
