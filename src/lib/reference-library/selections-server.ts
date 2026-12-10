import { z } from "zod";
import { AdsHttpError } from "@/lib/ads/workspace";
import { prisma } from "@/lib/prisma";
import { momentSchema } from "./contracts";
import { openReference, requireReferenceAccess } from "./catalog-server";
import { saveInput, savedIdInput } from "./research";

export async function saveReferenceMoment(raw: z.input<typeof saveInput>) {
  const { workspaceId } = await requireReferenceAccess();
  const { id: referenceId, momentId, note } = saveInput.parse(raw);
  const ref = await openReference({ id: referenceId });
  if (!ref.moments.some((m) => m.id === momentId)) throw new AdsHttpError(404, "reference_moment_not_found", "This editing moment isn’t available.");
  const key = { workspaceId, referenceId, momentId };
  return prisma.referenceSelection.upsert({ where: { workspaceId_referenceId_momentId: key }, create: { ...key, note }, update: { note, removedAt: null, savedAt: new Date() }, select: { id: true, savedAt: true } });
}

export async function removeReferenceMoment(raw: z.input<typeof savedIdInput>) {
  const { workspaceId } = await requireReferenceAccess();
  const { id } = savedIdInput.parse(raw);
  await prisma.referenceSelection.updateMany({ where: { id, workspaceId, removedAt: null }, data: { removedAt: new Date() } });
  return { removed: true };
}

export async function savedReferenceMoments() {
  const { workspaceId } = await requireReferenceAccess();
  const cursor = new Date();
  const rows = await prisma.referenceSelection.findMany({
    where: { workspaceId, removedAt: null }, orderBy: [{ savedAt: "desc" }, { id: "asc" }], take: 100,
    select: { id: true, referenceId: true, momentId: true, note: true, savedAt: true,
      reference: { select: { id: true, title: true, niche: true, sourceUrl: true, status: true, moments: true, publisher: { select: { enabled: true, expiresAt: true, allowFrames: true, allowSound: true, allowPlanning: true, credit: true } } } } },
  });
  return rows.map(({ reference: row, ...saved }) => {
    const grant = row.publisher;
    const available = row.status === "ready" && grant.enabled && grant.expiresAt > cursor && grant.allowFrames;
    const found = available ? z.array(momentSchema).safeParse(row.moments) : null;
    const moment = found?.data?.find((m) => m.id === saved.momentId && (m.category !== "sound_design" || grant.allowSound));
    return moment ? { ...saved, available: true, title: row.title, niche: row.niche, sourceUrl: row.sourceUrl, credit: grant.credit, moment, canPlan: grant.allowPlanning } as const
      : { id: saved.id, savedAt: saved.savedAt, available: false } as const;
  });
}
