import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { AdsHttpError } from "@/lib/ads/workspace";
import { rateLimit } from "@/lib/ads/abuse";
import { gatewayText } from "@/lib/ai-gateway/client";
import { prisma } from "@/lib/prisma";
import { readyLibraryReference, requireReferenceAccess } from "./catalog-server";
import { generatedPlan, momentSchema, PLAN_SYSTEM, planInput, withinPlan } from "./contracts";

export async function planFromReferences(raw: z.input<typeof planInput>) {
  const { workspaceId } = await requireReferenceAccess();
  const input = planInput.parse(raw);
  const now = new Date();
  const eligible = { ...readyLibraryReference(now), id: { in: input.selections.map((s) => s.referenceId) }, publisher: { enabled: true, allowFrames: true, allowPlanning: true, expiresAt: { gt: now } } };
  const rows = await prisma.libraryReference.findMany({ where: eligible, select: { id: true, revision: true, sourceUrl: true, moments: true, publisher: { select: { credit: true, allowSound: true } } } });
  const usesSound = (m: z.infer<typeof momentSchema>) => m.category === "sound_design" || m.layers.length > 0;
  const evidence = input.selections.map((s, i) => {
    const row = rows.find((r) => r.id === s.referenceId);
    const found = z.array(momentSchema).safeParse(row?.moments);
    const m = found.success ? found.data.find((m) => m.id === s.momentId) : null;
    if (!row || !m || (usesSound(m) && !row.publisher.allowSound)) throw new AdsHttpError(404, "plan_reference_unavailable", "One of these moments isn’t available for planning.");
    return { revision: row.revision, moment: m, selection: { selection: i + 1, referenceId: row.id, momentId: m.id, sourceUrl: row.sourceUrl, credit: row.publisher.credit, startMs: m.startMs, endMs: m.endMs, technique: m.technique, use: s.use, observation: m.observation, layerRoles: m.layers, possibleListenerEffect: m.listenerEffect } };
  });
  const selections = evidence.map(({ selection }) => selection);
  if (!(await rateLimit(`reference-plan:${workspaceId}`, 5, 3600))) throw new AdsHttpError(429, "reference_plan_rate_limit", "This workspace has reached its hourly reference planning limit.");
  let result: Awaited<ReturnType<typeof gatewayText>>;
  try {
    result = await gatewayText({ system: PLAN_SYSTEM, prompt: JSON.stringify({ userBrief: input.brief, targetMs: input.targetMs, selections: selections.map(({ sourceUrl: _url, ...s }) => s) }), jsonSchema: z.toJSONSchema(generatedPlan) }, { purpose: "reference_plan", requester: "reference_library", timeoutMs: 42_000 });
  } catch { throw new AdsHttpError(503, "reference_plan_unavailable", "Planning through Komendly’s Codex subscription isn’t available right now."); }
  const plan = generatedPlan.safeParse(result.json);
  if (!plan.success || !withinPlan(plan.data, input.targetMs, selections.length) || (selections.some((s) => s.layerRoles.length) && !plan.data.audioCueSheet.length)) {
    throw new AdsHttpError(503, "reference_plan_incomplete", "The draft didn’t meet the timing or sound requirements. Request another plan.");
  }
  // Recheck after provider work: access can change while the request is in flight.
  await requireReferenceAccess();
  const active = await prisma.libraryReference.findMany({ where: { ...eligible, publisher: { ...eligible.publisher, expiresAt: { gt: new Date() } } }, select: { id: true, revision: true, sourceUrl: true, moments: true, publisher: { select: { credit: true, allowSound: true } } } });
  if (evidence.some(({ selection, revision, moment }) => {
    const row = active.find((r) => r.id === selection.referenceId);
    return !row || row.revision !== revision || row.sourceUrl !== selection.sourceUrl || row.publisher.credit !== selection.credit ||
      (usesSound(moment) && !row.publisher.allowSound) ||
      !z.array(momentSchema).safeParse(row.moments).data?.some((current) => current.id === moment.id && isDeepStrictEqual(current, moment));
  })) {
    throw new AdsHttpError(404, "plan_reference_unavailable", "One of these moments is no longer available for planning.");
  }
  return { targetMs: input.targetMs, ...plan.data, inspirations: selections.map(({ observation: _observation, layerRoles: _layers, possibleListenerEffect: _effect, ...s }) => s) };
}
