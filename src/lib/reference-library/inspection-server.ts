import { createHash } from "node:crypto";
import { z } from "zod";
import { rateLimit } from "@/lib/ads/abuse";
import { AdsHttpError } from "@/lib/ads/workspace";
import { prisma } from "@/lib/prisma";
import { readyLibraryReference, requireReferenceAccess } from "./catalog-server";
import { inspectionId, requestEvidence } from "./contracts";

const path = (ticket: string, asset: number | "audio") => `/api/reference-library/inspection/${ticket}/${asset}`;

export async function queueReferenceInspection(raw: z.input<typeof requestEvidence>) {
  const { workspaceId } = await requireReferenceAccess();
  const input = requestEvidence.parse(raw);
  const { id, kind, startMs, stepMs } = input;
  const endMs = input.endMs ?? startMs;
  const now = new Date();
  const ref = await prisma.libraryReference.findFirst({ where: { id, ...readyLibraryReference(now) }, select: { revision: true, mediaDigest: true, mediaLocator: true, durationMs: true, audioState: true, publisher: { select: { allowAudio: true } } } });
  if (!ref?.mediaLocator || !ref.mediaDigest) return { status: "unavailable", reason: "no_approved_source_media" } as const;
  if (!ref.durationMs || startMs >= ref.durationMs || endMs > ref.durationMs) return { status: "unavailable", reason: "range_outside_source" } as const;
  if (kind === "audio" && (!ref.publisher.allowAudio || ref.audioState !== "track_present")) return { status: "unavailable", reason: "no_approved_audio" } as const;
  const existing = { workspaceId, referenceId: id, revision: ref.revision, kind, startMs, endMs, stepMs, expiresAt: { gt: now }, status: { not: "unavailable" } };
  const reusable = await prisma.referenceInspection.findFirst({ where: existing, orderBy: { expiresAt: "desc" }, select: { id: true, status: true } });
  if (reusable) return { ticket: reusable.id, status: reusable.status };
  if (!await rateLimit(`reference-inspect:${workspaceId}`, 6, 60)) throw new AdsHttpError(429, "inspect_rate_limit", "Wait a minute before requesting more media.");
  const bucket = Math.floor(+now / 20_000);
  const key = createHash("sha256").update(JSON.stringify([workspaceId, id, ref.revision, ref.mediaDigest, kind, startMs, endMs, stepMs, bucket])).digest("hex");
  const job = await prisma.referenceInspection.upsert({ where: { key }, update: {}, create: { key, workspaceId, referenceId: id, revision: ref.revision, kind, startMs, endMs, stepMs, expiresAt: new Date(+now + 20 * 60_000) }, select: { id: true, status: true } });
  return { ticket: job.id, status: job.status };
}

export interface InspectionMediaFilter {
  audio?: boolean;
  frameTimestampMs?: number;
}

export async function readReferenceInspection(id: string, includeBinary: boolean | InspectionMediaFilter = false) {
  const { workspaceId } = await requireReferenceAccess();
  if (!inspectionId.safeParse({ id }).success) throw new AdsHttpError(404, "inspection_not_found", "This inspection is no longer available.");
  const wantAllBinary = includeBinary === true;
  const wantAudio = wantAllBinary || (typeof includeBinary === "object" && includeBinary.audio === true);
  const frameTs = typeof includeBinary === "object" && typeof includeBinary.frameTimestampMs === "number" ? includeBinary.frameTimestampMs : undefined;
  const wantFrameBytes = wantAllBinary || frameTs !== undefined;
  const now = new Date();
  const row = await prisma.referenceInspection.findFirst({
    where: { id, workspaceId, expiresAt: { gt: now }, reference: readyLibraryReference(now) }, select: {
      id: true, referenceId: true, revision: true, kind: true, status: true, reason: true, startMs: true, endMs: true, stepMs: true,
      frames: {
        where: frameTs !== undefined ? { timestampMs: frameTs } : undefined,
        orderBy: { timestampMs: "asc" },
        select: { timestampMs: true, jpeg: wantFrameBytes },
      },
      audio: wantAudio,
      reference: { select: { revision: true, publisher: { select: { allowAudio: true } } } },
    },
  });
  if (!row || row.revision !== row.reference.revision || (row.kind === "audio" && !row.reference.publisher.allowAudio)) throw new AdsHttpError(404, "inspection_not_found", "This inspection is no longer available.");
  return {
    id, referenceId: row.referenceId, kind: row.kind, requested: { startMs: row.startMs, endMs: row.endMs, stepMs: row.stepMs }, status: row.status, reason: row.reason,
    frames: row.status === "ready" ? row.frames.map((f) => ({ timestampMs: f.timestampMs, path: path(id, f.timestampMs), jpeg: wantFrameBytes ? f.jpeg : undefined })) : [],
    audioPath: row.status === "ready" && row.kind === "audio" ? path(id, "audio") : null,
    audio: wantAudio && row.kind === "audio" && row.status === "ready" ? row.audio : undefined,
  };
}
