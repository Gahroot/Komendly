import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { currentAgent } from "@/lib/agent-keys/context";
import { getCookieUser } from "@/lib/auth";
import { AdsHttpError, requireBoundWorkspace } from "@/lib/ads/workspace";
import { prisma } from "@/lib/prisma";
import { entitledWorkspace, PUBLIC_LEAD_TTL_MS, findReferences, momentSchema, readEvidence, readReference, searchedWords, type ReferenceMoment } from "./contracts";

const momentList = z.array(momentSchema);
const select = {
  id: true, sourceUrl: true, title: true, niche: true, contentClass: true, format: true, publishedAt: true, observedAt: true,
  durationMs: true, width: true, height: true, audioState: true, status: true, reason: true, moments: true,
  publisher: { select: { credit: true, allowSound: true, allowAudio: true, allowPlanning: true, expiresAt: true } },
} as const satisfies Prisma.LibraryReferenceSelect;
type RecordRow = Prisma.LibraryReferenceGetPayload<{ select: typeof select }>;

export async function requireReferenceAccess(now = new Date()) {
  const agent = currentAgent();
  const user = agent?.user ?? await getCookieUser();
  if (!user) throw new AdsHttpError(401, "unauthenticated", "Sign in to use the reference library.");
  const workspace = agent?.workspaceId
    ? (await requireBoundWorkspace(user, agent.workspaceId)).workspace
    : (await prisma.adsWorkspaceMember.findFirst({ where: { userId: user.id }, orderBy: { createdAt: "asc" }, select: { workspace: true } }))?.workspace;
  if (!workspace || workspace.suspendedAt) throw new AdsHttpError(403, "reference_access_required", "Your workspace doesn’t have reference library access.");
  const standalone = await prisma.referenceEntitlement.findUnique({ where: { workspaceId: workspace.id } });
  const access = entitledWorkspace({ ...workspace, referenceEntitlement: standalone }, now);
  if (!access) {
    throw new AdsHttpError(403, "reference_access_required", "Your workspace doesn’t have reference library access.");
  }
  return { workspaceId: workspace.id, access } as const;
}

const grant = (now: Date): Prisma.ReferencePublisherWhereInput => ({ enabled: true, expiresAt: { gt: now } });
export const readyLibraryReference = (now: Date): Prisma.LibraryReferenceWhereInput => ({ status: "ready", publisher: { ...grant(now), allowFrames: true } });
const current = (now: Date): Prisma.LibraryReferenceWhereInput => ({ OR: [readyLibraryReference(now), { status: "limited", publisher: grant(now), OR: [{ reason: { not: "public_discovery" } }, { observedAt: { gt: new Date(+now - PUBLIC_LEAD_TTL_MS) } }] }] });
const missing = () => new AdsHttpError(404, "reference_not_found", "This reference isn’t available.");
const citation = (r: RecordRow) => ({ url: r.sourceUrl, credit: r.publisher.credit, observedAt: r.observedAt.toISOString(), publicationDate: r.reason === "public_discovery" || r.reason === "local_preview" ? null : r.publishedAt.toISOString() });
const permittedMoments = (r: RecordRow) => {
  const parsed = momentList.safeParse(r.moments);
  return parsed.success ? parsed.data.filter((m) => m.category !== "sound_design" || r.publisher.allowSound) : [];
};
const audioAnalysis = (r: RecordRow) => {
  const sound = permittedMoments(r).filter((m) => m.category === "sound_design");
  const measured = sound.some((m) => m.evidence === "measured");
  const publisher = sound.some((m) => m.evidence === "publisher_observation");
  return measured ? (publisher ? "measured_and_publisher_observations" : "measured_dynamics") : publisher ? "publisher_observations" : "unavailable";
};
const overview = (r: RecordRow) => ({
  id: r.id, title: r.title, niche: r.niche, contentClass: r.contentClass, format: r.format,
  citation: citation(r), durationMs: r.durationMs, width: r.width, height: r.height,
  availability: r.status === "ready" ? "inspectable" : "link_only", restriction: r.status === "limited" ? r.reason : null,
  audio: { playback: r.status === "ready" && r.publisher.allowAudio && r.audioState === "track_present" ? "permissioned_excerpt" : "unavailable", analysis: audioAnalysis(r), track: r.status === "ready" ? r.audioState : "unavailable" },
  // Presence of an audio stream does not confirm audible content, stem count, silence, or listening rights.
  performance: { state: "unknown" },
});

const score = (input: string, words: string[]) => words.reduce((n, w) => n + Number(input.toLowerCase().includes(w)), 0);
function match(m: ReferenceMoment, words: string[]) {
  return score([m.technique, m.observation, m.listenerEffect, m.pictureSync, ...m.layers.map((l) => `${l.layer} ${l.role}`)].join(" "), words);
}
export async function searchLibrary(input: z.input<typeof findReferences>) {
  await requireReferenceAccess();
  const q = findReferences.parse(input);
  const words = searchedWords(q.query);
  const now = new Date();
  const contains = (word: string): Prisma.StringFilter => ({ contains: word, mode: "insensitive" });
  const where: Prisma.LibraryReferenceWhereInput = { ...readyLibraryReference(now), contentClass: q.contentClass, format: q.format, niche: q.niche ? { equals: q.niche, mode: "insensitive" } : undefined };
  if (words.length) where.AND = { OR: words.flatMap((w) => [{ title: contains(w) }, { niche: contains(w) }, { pictureIndex: contains(w) }, { soundIndex: contains(w), publisher: { allowSound: true } }]) };
  if (!words.length && !q.category) {
    const found = await prisma.libraryReference.findMany({ where, orderBy: [{ publishedAt: "desc" }, { id: "asc" }], select, skip: q.offset, take: q.limit + 1 });
    return { items: found.slice(0, q.limit).map((row) => ({ ...overview(row), match: permittedMoments(row)[0] ?? null })), nextOffset: found.length > q.limit ? q.offset + q.limit : null, limitedSearchWindow: false };
  }
  const rows = await prisma.libraryReference.findMany({ where, orderBy: [{ publishedAt: "desc" }, { id: "asc" }], select, take: 401 });
  const results = rows.slice(0, 400).flatMap((row) => {
    const moments = permittedMoments(row).filter((m) => !q.category || m.category === q.category);
    const ranked = moments.map((m) => ({ m, score: match(m, words) })).sort((a, b) => b.score - a.score);
    const top = ranked[0];
    const metadata = q.category ? 0 : score(`${row.title} ${row.niche}`, words);
    return !top || (words.length && !top.score && !metadata) ? [] : [{ row, moment: top.m, score: top.score * 2 + metadata }];
  }).sort((a, b) => b.score - a.score);
  return { items: results.slice(q.offset, q.offset + q.limit).map(({ row, moment }) => ({ ...overview(row), match: moment })), nextOffset: results.length > q.offset + q.limit ? q.offset + q.limit : null, limitedSearchWindow: rows.length > 400 };
}

export const framePath = (id: string, time: number) => `/api/reference-library/${id}/frame/${time}`;
export async function openReference(input: z.input<typeof readReference>) {
  await requireReferenceAccess();
  const { id } = readReference.parse(input);
  const row = await prisma.libraryReference.findFirst({ where: { id, ...current(new Date()) }, select });
  if (!row) throw missing();
  const frames = row.status === "ready" ? await prisma.referenceFrame.findMany({ where: { referenceId: id, reference: readyLibraryReference(new Date()) }, select: { timestampMs: true }, orderBy: { timestampMs: "asc" }, take: 40 }) : [];
  return { ...overview(row), moments: permittedMoments(row), frames: frames.map((f) => ({ ...f, path: framePath(id, f.timestampMs) })) };
}

export async function getReferenceFrame(id: string, timestampMs: number) {
  await requireReferenceAccess();
  if (!readReference.safeParse({ id }).success || !Number.isSafeInteger(timestampMs) || timestampMs < 0 || timestampMs > 7_200_000) throw missing();
  const row = await prisma.referenceFrame.findFirst({ where: { referenceId: id, timestampMs, reference: readyLibraryReference(new Date()) }, select: { jpeg: true } });
  if (!row) throw missing();
  return row.jpeg;
}

export async function readIndexedEvidence(input: z.input<typeof readEvidence>) {
  await requireReferenceAccess();
  const { id, startMs, endMs, limit } = readEvidence.parse(input);
  const row = await prisma.libraryReference.findFirst({ where: { id, ...current(new Date()) }, select });
  if (!row) throw missing();
  const until = endMs ?? startMs + 3000;
  const frames = row.status === "ready" ? await prisma.referenceFrame.findMany({ where: { referenceId: id, timestampMs: { gte: startMs, lte: until }, reference: readyLibraryReference(new Date()) }, orderBy: { timestampMs: "asc" }, take: limit }) : [];
  return { reference: overview(row), requested: { startMs, endMs: until }, mode: "indexed_frames_only", moments: permittedMoments(row).filter((m) => m.startMs <= until && m.endMs >= startMs), frames } as const;
}
