import { createHash } from "node:crypto";
import { z } from "zod";
import { audioAllowed, pictureAllowed, publisherFeed, publisherGrant, momentSchema, waveformAllowed, type FeedItem, type PublisherGrant, type ReferenceMoment } from "../../../src/lib/reference-library/contracts";
import type { Db } from "../db";
import { log } from "../log";
import { inspectClip } from "./media";
import { startInspectionQueue } from "./inspection";
import { readPublisherUrl } from "./publisher-http";

const MB = 1024 * 1024;
const MAX_INTAKES = 3;
const LEASE_MS = 5 * 60_000;
const waveformTag = ":scan-v2-waveform";
const policyTag = (grant: PublisherGrant) => waveformAllowed(grant) ? waveformTag : grant.operations.indexSoundNotes ? ":scan-v2-notes" : ":scan-v2-picture";
const grantsSchema = z.array(publisherGrant).max(25).refine((g) => new Set(g.map((x) => x.id)).size === g.length && g.every((x) => !x.id.startsWith("public-index-")));
const index = (moments: ReferenceMoment[]) => moments.flatMap((m) => [m.technique, m.observation, m.pictureSync, m.listenerEffect, ...m.layers.flatMap((l) => [l.layer, l.role])]).filter(Boolean).join(" ");

type Dependencies = { db: Db; retrieve?: typeof readPublisherUrl; inspect?: typeof inspectClip; now?: () => Date };

async function publishItem(deps: Dependencies, grant: PublisherGrant, item: FeedItem, signal: AbortSignal, leaseUntil: Date, mayProcess: () => boolean) {
  const { db } = deps;
  const observedAt = (deps.now ?? (() => new Date()))();
  const key = { publisherId: grant.id, sourceItemId: item.id };
  if (!grant.classes.includes(item.contentClass) || new Date(item.publishedAt) > observedAt) return;
  const where = { publisherId_sourceItemId: key };
  const previous = await db.libraryReference.findUnique({ where, select: { status: true, revision: true, reason: true, mediaDigest: true } });
  const allowed = pictureAllowed(grant) && item.mediaUrl && grant.mediaOrigins.some((v) => new URL(v).origin === new URL(item.mediaUrl!).origin);
  const tag = policyTag(grant);
  const unchanged = previous?.revision === item.revision;
  // Reassess older analyzer/policy results in the existing intake budget, even without a source revision change.
  if (previous?.status === "withdrawn" || (unchanged && (allowed
    ? (previous.status === "ready" || previous.status === "rejected") && (previous.reason.endsWith(tag) || previous.reason === "not_supported_mp4")
    : previous.status === "limited"))) return;
  if (allowed && previous?.revision === item.revision && previous.reason === "identical_media" && previous.mediaDigest) {
    // A stable duplicate must not spend the poll budget meant for newly discovered clips.
    const canonical = await db.libraryReference.findFirst({ where: { NOT: key, mediaDigest: previous.mediaDigest, status: "ready", publisher: { enabled: true, allowFrames: true, expiresAt: { gt: observedAt } } }, select: { id: true } });
    if (canonical) return;
  }
  if (allowed && !mayProcess()) return;
  const facts = { ...key, revision: item.revision, sourceUrl: item.sourceUrl, title: item.title, contentClass: item.contentClass, format: item.format, niche: item.niche, publishedAt: new Date(item.publishedAt), observedAt };
  let status = "limited", reason = "no_approved_media";
  let result: Awaited<ReturnType<typeof inspectClip>> | undefined;
  let mediaDigest: string | null = null;
  if (allowed) {
    try {
      const taskSignal = AbortSignal.any([signal, AbortSignal.timeout(55_000)]);
      const original = await (deps.retrieve ?? readPublisherUrl)(item.mediaUrl!, grant.mediaOrigins.map((v) => new URL(v).origin), 128 * MB, taskSignal);
      if (!["video/mp4", "video/quicktime", "application/octet-stream"].includes(original.contentType) || original.body.toString("ascii", 4, 8) !== "ftyp") {
        status = "rejected"; reason = "not_supported_mp4";
      } else {
        mediaDigest = createHash("sha256").update(original.body).digest("hex");
        const dupe = await db.libraryReference.findFirst({ where: { NOT: key, mediaDigest, status: "ready", publisher: { enabled: true, allowFrames: true, expiresAt: { gt: observedAt } } }, select: { id: true } });
        if (dupe) { status = "limited"; reason = "identical_media"; }
        else {
          const moments = item.moments.filter((m) => m.category !== "sound_design" || grant.operations.indexSoundNotes).map((m) => ({ ...m, evidence: "publisher_observation" as const }));
          result = await (deps.inspect ?? inspectClip)(original.body, moments, taskSignal, { waveform: waveformAllowed(grant) });
          status = result.reason === "timed_technique" ? "ready" : "rejected";
          reason = result.reason + tag;
        }
      }
    } catch {
      if (signal.aborted) return;
      // Retried on the next poll; a bad download must not block the rest of the feed.
      status = "pending"; reason = "media_retry";
    }
  }
  const ready = result?.reason === "timed_technique" ? result : null;
  const moments = ready?.moments ?? [];
  const snapshot = { ...facts, status, reason, mediaDigest, mediaLocator: ready ? item.mediaUrl : null, durationMs: ready?.info.durationMs ?? null, width: ready?.info.width ?? null, height: ready?.info.height ?? null, audioState: ready?.info.audioState ?? "unavailable", moments, pictureIndex: index(moments.filter((m) => m.category !== "sound_design")), soundIndex: index(moments.filter((m) => m.category === "sound_design")) };
  signal.throwIfAborted();
  await db.$transaction(async (tx) => {
    const valid = await tx.referencePublisher.updateMany({ where: { id: grant.id, enabled: true, leaseUntil, expiresAt: { gt: (deps.now ?? (() => new Date()))() }, ...(snapshot.soundIndex ? { allowSound: true } : {}) }, data: { leaseUntil } });
    if (!valid.count) return;
    const created = await tx.libraryReference.upsert({ where, create: snapshot, update: {}, select: { id: true } });
    const updated = await tx.libraryReference.updateMany({ where: { id: created.id, status: { not: "withdrawn" } }, data: snapshot });
    if (!updated.count) return;
    await tx.referenceFrame.deleteMany({ where: { referenceId: created.id } });
    await tx.referenceInspection.deleteMany({ where: { referenceId: created.id, revision: { not: item.revision } } });
    if (ready) await tx.referenceFrame.createMany({ data: ready.frames.map((f) => ({ referenceId: created.id, timestampMs: f.timestampMs, jpeg: f.jpeg })) });
  });
}

/** The reader has one sound access bit. Keep it off until previously indexed, now ungranted notes are removed. */
async function applySoundPolicy(db: Db, grant: PublisherGrant, leaseUntil: Date) {
  if (waveformAllowed(grant)) return;
  const indexNotes = grant.operations.indexSoundNotes;
  const where = { publisherId: grant.id, status: "ready", soundIndex: { not: "" }, ...(indexNotes ? { reason: { endsWith: waveformTag } } : {}) };
  const rows = await db.libraryReference.findMany({ where, select: { id: true, reason: true, moments: true }, orderBy: { id: "asc" }, take: 51 });
  await db.$transaction(async (tx) => {
    // Claim the publisher row in the same transaction before changing any derived audio evidence.
    const claim = await tx.referencePublisher.updateMany({ where: { id: grant.id, enabled: true, leaseUntil }, data: { allowSound: false } });
    if (!claim.count) return;
    for (const row of rows.slice(0, 50)) {
      const moments = z.array(momentSchema).safeParse(row.moments).data ?? [];
      const kept = moments.filter((m) => m.category !== "sound_design" || (indexNotes && m.evidence === "publisher_observation"));
      // v2 admits always have independent picture evidence. Legacy admissions are rechecked if their sound notes were removed.
      const reason = row.reason.includes(":scan-v2-") ? `timed_technique${policyTag(grant)}` : row.reason;
      await tx.libraryReference.updateMany({ where: { id: row.id, ...where }, data: {
        moments: kept, soundIndex: index(kept.filter((m) => m.category === "sound_design")), reason,
        ...(kept.length ? {} : { status: "pending" }),
      } });
    }
    if (indexNotes && rows.length <= 50) await tx.referencePublisher.updateMany({ where: { id: grant.id, leaseUntil }, data: { allowSound: true } });
  });
  return rows.length <= 50;
}

export async function refreshPublisher(deps: Dependencies, grant: PublisherGrant, signal: AbortSignal): Promise<void> {
  const { db } = deps;
  const time = (deps.now ?? (() => new Date()))();
  const expiresAt = new Date(grant.expiresAt);
  const enabled = expiresAt > time;
  const config = { credit: grant.credit, enabled, expiresAt, allowFrames: pictureAllowed(grant), allowSound: enabled && waveformAllowed(grant), allowAudio: audioAllowed(grant), allowPlanning: grant.operations.planFromNotes };
  await db.$transaction(async (tx) => {
    await tx.referencePublisher.upsert({ where: { id: grant.id }, create: { id: grant.id, ...config }, update: config });
    const outOfScope = { publisherId: grant.id, contentClass: { notIn: grant.classes }, status: { not: "withdrawn" } };
    await tx.referenceInspection.deleteMany({ where: { reference: outOfScope } });
    await tx.referenceFrame.deleteMany({ where: { reference: outOfScope } });
    await tx.libraryReference.updateMany({ where: { ...outOfScope, reason: { not: "class_not_granted" } }, data: { status: "pending", reason: "class_not_granted", moments: [], pictureIndex: "", soundIndex: "", mediaLocator: null, mediaDigest: null } });
  });
  if (!enabled) return;
  const leaseUntil = new Date(time.getTime() + LEASE_MS);
  const lock = await db.referencePublisher.updateMany({ where: { id: grant.id, OR: [{ leaseUntil: null }, { leaseUntil: { lt: time } }] }, data: { leaseUntil } });
  if (!lock.count) return;
  try {
    const soundPolicyReady = await applySoundPolicy(db, grant, leaseUntil);
    const feedSignal = AbortSignal.any([signal, AbortSignal.timeout(18_000)]);
    const feed = await (deps.retrieve ?? readPublisherUrl)(grant.feedUrl, [new URL(grant.feedUrl).origin], 512 * 1024, feedSignal);
    if (feed.contentType !== "application/json") throw new Error("publisher_feed_not_json");
    const data = publisherFeed.parse(JSON.parse(feed.body.toString("utf8")));
    for (const sourceItemId of new Set(data.withdrawn)) {
      await db.$transaction(async (tx) => {
        const where = { publisherId_sourceItemId: { publisherId: grant.id, sourceItemId } };
        const withdrawn = { status: "withdrawn", reason: "publisher_withdrawal", moments: [], pictureIndex: "", soundIndex: "", mediaDigest: null, mediaLocator: null };
        const record = await tx.libraryReference.upsert({ where, select: { id: true }, update: withdrawn, create: { ...withdrawn, publisherId: grant.id, sourceItemId, revision: "withdrawn", sourceUrl: "", title: "", contentClass: "", format: "", niche: "", publishedAt: time, observedAt: time } });
        await tx.referenceFrame.deleteMany({ where: { referenceId: record.id } });
        await tx.referenceInspection.deleteMany({ where: { referenceId: record.id } });
      });
    }
    let budget = soundPolicyReady === false ? 0 : MAX_INTAKES;
    // Feed order does not control processing priority. Retry transient failures after new/older-pending work.
    const pending = await db.libraryReference.findMany({ where: { publisherId: grant.id, status: "pending", sourceItemId: { in: data.items.map((x) => x.id) } }, select: { sourceItemId: true, observedAt: true } });
    const lastTry = new Map(pending.map((r) => [r.sourceItemId, r.observedAt.getTime()]));
    for (const item of [...data.items].sort((a, b) => (lastTry.get(a.id) ?? 0) - (lastTry.get(b.id) ?? 0))) {
      signal.throwIfAborted();
      await publishItem(deps, grant, item, signal, leaseUntil, () => budget-- > 0);
    }
    await db.referencePublisher.updateMany({ where: { id: grant.id, leaseUntil }, data: { lastSuccessAt: (deps.now ?? (() => new Date()))() } });
  } finally {
    await db.referencePublisher.updateMany({ where: { id: grant.id, leaseUntil }, data: { leaseUntil: null } });
  }
}

export function startReferenceLibrary(deps: Dependencies, env: NodeJS.ProcessEnv = process.env): () => void {
  if (env.REFLIB_PUBLISHERS === undefined) {
    log("info", "reference library waiting for operator publisher grants");
    const stop = new AbortController();
    const stopInspections = startInspectionQueue(deps, [], stop.signal);
    return () => { stop.abort(); stopInspections(); };
  }
  let grants: PublisherGrant[];
  try { grants = grantsSchema.parse(JSON.parse(env.REFLIB_PUBLISHERS)); }
  catch { throw new Error("Invalid REFLIB_PUBLISHERS (expected operation-level grants; configuration contents withheld)"); }
  const stop = new AbortController();
  const tick = async () => {
    // Explicit [] disables all current publishers. Keep the source record and its audit trail.
    await deps.db.referencePublisher.updateMany({ where: { id: { notIn: grants.map((g) => g.id), not: { startsWith: "public-index-" } }, enabled: true, NOT: { id: { startsWith: "local-preview-" } } }, data: { enabled: false } });
    for (const grant of grants) {
      if (stop.signal.aborted) break;
      try { await refreshPublisher(deps, grant, stop.signal); }
      catch { if (!stop.signal.aborted) log("warn", "reference library source refresh failed", { publisher: grant.id }); }
    }
  };
  const period = Math.max(1, Math.min(1440, Number(env.REFLIB_POLL_MINUTES) || 30)) * 60_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cycle = async () => {
    try { await tick(); }
    catch { if (!stop.signal.aborted) log("warn", "reference library poll failed"); }
    if (!stop.signal.aborted) timer = setTimeout(() => void cycle(), period);
  };
  log("info", "reference library publisher runner started", { sources: grants.length, pollMinutes: period / 60_000 });
  void cycle();
  const stopInspections = startInspectionQueue(deps, grants, stop.signal);
  return () => { stop.abort(); clearTimeout(timer); stopInspections(); };
}
