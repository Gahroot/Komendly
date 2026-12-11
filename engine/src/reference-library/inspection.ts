import { createHash } from "node:crypto";
import { audioAllowed, entitledWorkspace, pictureAllowed, requestEvidence, type PublisherGrant } from "../../../src/lib/reference-library/contracts";
import type { Db } from "../db";
import { log } from "../log";
import { excerptAt, framesInRange, withClip } from "./media";
import { readPublisherUrl } from "./publisher-http";

type Dependencies = { db: Db; retrieve?: typeof readPublisherUrl; now?: () => Date };

export async function runInspection(deps: Dependencies, grants: readonly PublisherGrant[], stop: AbortSignal) {
  const { db } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const expiry = { expiresAt: { lte: now } };
  const stale = await db.referenceInspection.findMany({ where: expiry, orderBy: { expiresAt: "asc" }, take: 20, select: { id: true } });
  if (stale.length) await db.referenceInspection.deleteMany({ where: { id: { in: stale.map((x) => x.id) }, ...expiry } });
  if (!grants.length) return;
  const runnable = { expiresAt: { gt: now }, OR: [{ status: "queued" }, { status: "running", leaseUntil: { lt: now } }] };
  const job = await db.referenceInspection.findFirst({ where: runnable, orderBy: { createdAt: "asc" }, include: {
    reference: { include: { publisher: true } }, workspace: { include: { referenceEntitlement: true } },
  } });
  if (!job) return;
  const leaseUntil = new Date(now.getTime() + 75_000);
  const claimed = await db.referenceInspection.updateMany({ where: { id: job.id, ...runnable }, data: { status: "running", leaseUntil } });
  if (!claimed.count) return;
  const match = { id: job.id, status: "running", leaseUntil };
  const unavailable = async (reason: string) => { await db.referenceInspection.updateMany({ where: match, data: { status: "unavailable", reason, leaseUntil: null } }); };
  const ref = job.reference;
  const source = grants.find((g) => g.id === ref.publisherId);
  if (!source || !source.classes.some((contentClass) => contentClass === ref.contentClass) || !pictureAllowed(source) || !ref.publisher.enabled || !ref.publisher.allowFrames || ref.publisher.expiresAt <= now || new Date(source.expiresAt) <= now || !ref.mediaLocator || ref.status !== "ready" || ref.revision !== job.revision || !entitledWorkspace(job.workspace, now)
    || (job.kind === "audio" && (!audioAllowed(source) || !ref.publisher.allowAudio || ref.audioState !== "track_present"))) {
    await unavailable("access_or_media_unavailable"); return;
  }
  if (!requestEvidence.safeParse({ id: ref.id, kind: job.kind, startMs: job.startMs, endMs: job.endMs, stepMs: job.stepMs }).success || !ref.durationMs || job.startMs >= ref.durationMs || job.endMs > ref.durationMs) {
    await unavailable("range_outside_source"); return;
  }
  const signal = AbortSignal.any([stop, AbortSignal.timeout(50_000)]);
  try {
    const { body } = await (deps.retrieve ?? readPublisherUrl)(ref.mediaLocator, source.mediaOrigins.map((u) => new URL(u).origin), 128 * 1024 * 1024, signal);
    if (createHash("sha256").update(body).digest("hex") !== ref.mediaDigest) {
      await unavailable("source_revision_changed"); return;
    }
    const result = await withClip(body, async (file) => {
      if (job.kind === "audio") return { frames: [], audio: await excerptAt(file, job.startMs, job.endMs, signal) };
      return { frames: await framesInRange(file, job.startMs, job.endMs, job.stepMs, ref.durationMs!, signal), audio: null };
    });
    if (!result.audio && !result.frames.length) { await unavailable("no_frame_or_audio_in_range"); return; }
    stop.throwIfAborted();
    const finishAt = (deps.now ?? (() => new Date()))();
    await db.$transaction(async (tx) => {
      const resultClaim = await tx.referenceInspection.updateMany({ where: { ...match, expiresAt: { gt: finishAt }, reference: { revision: job.revision, status: "ready", publisher: { enabled: true, allowFrames: true, expiresAt: { gt: finishAt }, ...(job.kind === "audio" ? { allowAudio: true } : {}) } } }, data: { status: "ready", leaseUntil: null, audio: result.audio } });
      if (resultClaim.count && result.frames.length) await tx.inspectionFrame.createMany({ data: result.frames.map((f) => ({ inspectionId: job.id, timestampMs: f.timestampMs, jpeg: f.jpeg })) });
    });
  } catch {
    if (!stop.aborted) await unavailable("media_retry_required");
  }
}

export function startInspectionQueue(deps: Dependencies, grants: readonly PublisherGrant[], stop: AbortSignal) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const poll = async () => {
    if (stop.aborted) return;
    try { await runInspection(deps, grants, stop); }
    catch { if (!stop.aborted) log("warn", "reference library inspection poll failed"); }
    if (!stop.aborted) timer = setTimeout(() => void poll(), grants.length ? 2500 : 60_000);
  };
  void poll();
  return () => clearTimeout(timer);
}
