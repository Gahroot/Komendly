import { z } from "zod";
import { AdsHttpError } from "@/lib/ads/workspace";
import { prisma } from "@/lib/prisma";
import { openReference, requireReferenceAccess, searchLibrary } from "./catalog-server";
import { PUBLIC_LEAD_TTL_MS } from "./contracts";
import { blueprintInput, blueprintSections, publicLeadsInput, similarInput } from "./research";
import { assembleReferenceTimeline, sourceTimelineWindow, timelineInput } from "./timeline";
import { framePath, readIndexedEvidence } from "./catalog-server";

export async function referenceBlueprint(raw: z.input<typeof blueprintInput>) {
  const { id, section } = blueprintInput.parse(raw);
  const ref = await openReference({ id });
  return {
    reference: { id, title: ref.title, format: ref.format, contentClass: ref.contentClass, runtimeMs: ref.durationMs,
      aspectRatio: ref.width && ref.height ? `${ref.width}:${ref.height}` : null, availability: ref.availability, source: ref.citation,
      summary: ref.moments[0]?.observation ?? null, performance: ref.performance, audio: ref.audio },
    sections: blueprintSections(ref.moments, ref.frames, section),
  };
}

export async function referenceTimeline(raw: z.input<typeof timelineInput>) {
  const input = timelineInput.parse(raw);
  const ref = await openReference({ id: input.id });
  const range = sourceTimelineWindow(input, ref.moments, ref.durationMs);
  if (!range) throw new AdsHttpError(404, "reference_interval_unavailable", "This source interval or moment is unavailable.");
  const indexed = ref.availability === "inspectable" ? await readIndexedEvidence({ id: input.id, ...range, limit: input.limit }) : null;
  const frames = (indexed?.frames ?? []).map(({ timestampMs }) => ({ timestampMs, path: framePath(input.id, timestampMs) }));
  const result = assembleReferenceTimeline({ ...ref, ...(indexed ? { moments: indexed.moments, availability: indexed.reference.availability, audio: indexed.reference.audio } : {}), frames }, range, input.limit);
  return { ...result, source: ref.citation, title: ref.title };
}

export async function similarReferences(raw: z.input<typeof similarInput>) {
  const { id, momentId, acrossNiches, limit } = similarInput.parse(raw);
  const original = await openReference({ id });
  const moment = original.moments.find((m) => m.id === momentId);
  if (!moment) throw new AdsHttpError(404, "reference_moment_not_found", "This editing moment isn’t available.");
  const query = [moment.technique, moment.listenerEffect, ...moment.layers.map((layer) => layer.role)].filter(Boolean).join(" ").slice(0, 240);
  const result = await searchLibrary({ query, category: moment.category, limit: 24 });
  const items = result.items.filter((item) => item.id !== id && (!acrossNiches || item.niche.toLowerCase() !== original.niche.toLowerCase())).slice(0, limit);
  return { from: { id, momentId, technique: moment.technique, source: original.citation, startMs: moment.startMs, endMs: moment.endMs }, items, acrossNiches, coverage: items.length < 2 ? "thin" : "available" } as const;
}

export async function browsePublicLeads(raw: z.input<typeof publicLeadsInput>) {
  await requireReferenceAccess();
  const { query, limit } = publicLeadsInput.parse(raw);
  const now = new Date();
  const rows = await prisma.libraryReference.findMany({
    where: { status: "limited", reason: "public_discovery", publisherId: { startsWith: "public-index-" }, observedAt: { gt: new Date(+now - PUBLIC_LEAD_TTL_MS) }, publisher: { enabled: true, expiresAt: { gt: now } },
      ...(query ? { OR: [{ title: { contains: query, mode: "insensitive" } }, { niche: { contains: query, mode: "insensitive" } }] } : {}) },
    orderBy: [{ observedAt: "desc" }, { id: "asc" }], take: limit,
    select: { id: true, sourceUrl: true, title: true, observedAt: true, niche: true, contentClass: true, publisher: { select: { credit: true } } },
  });
  return { items: rows.map(({ publisher, contentClass, ...row }) => ({ ...row, credit: publisher.credit, sourceType: contentClass === "paid_ad" ? "ad_portfolio" : "publisher_portfolio_or_launch", availability: "link_only", editsVerified: false, paidDeliveryVerified: false })) };
}
