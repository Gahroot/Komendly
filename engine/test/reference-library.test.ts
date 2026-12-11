import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { publisherGrant, type FeedItem, type ReferenceMoment } from "../../src/lib/reference-library/contracts";
import { frameAt, framesInRange, inspectClip, withClip } from "../src/reference-library/media";
import { refreshPublisher } from "../src/reference-library/loop";
import { runInspection } from "../src/reference-library/inspection";
import { readPublisherUrl } from "../src/reference-library/publisher-http";

let paid: Buffer, organic: Buffer, staticClip: Buffer;
let dir: string;
const signal = () => AbortSignal.timeout(35_000);
const moment: ReferenceMoment = { id: "quiet-reveal", category: "sound_design", technique: "Close Foley to warm release", startMs: 1100, endMs: 2400, observation: "Room tone and close Foley lead into a short pause before a warmer music cue.", pictureSync: "The warmer cue opens up the reveal.", listenerEffect: "Near texture feels intimate before the pause resolves the tension.", layers: [{ layer: "foley", role: "Close contact" }, { layer: "silence", role: "Contrast before the payoff" }], evidence: "publisher_observation" };

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "kmd-ref-fixture-"));
  const clip = (a: string, b: string, hz: number) => {
    const output = join(dir, `${a}-${b}.mp4`);
    execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", `color=c=${a}:s=320x240:r=15:d=1.4`, "-f", "lavfi", "-i", `color=c=${b}:s=320x240:r=24:d=1.7`, "-f", "lavfi", "-i", hz === 220 ? "aevalsrc=0.3*sin(2*PI*220*t)*'if(between(t,1.1,1.8),0,1)':d=3.1:s=48000" : `sine=frequency=${hz}:duration=3.1`, "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]", "-map", "[v]", "-map", "2:a", "-c:v", "libx264", "-threads", "2", "-fps_mode", "vfr", "-pix_fmt", "yuv420p", "-c:a", "aac", output]);
    return readFileSync(output);
  };
  paid = clip("red", "white", 220); organic = clip("blue", "yellow", 440); staticClip = clip("black", "black", 330);
});
afterAll(async () => { if (dir) await rm(dir, { recursive: true, force: true }); });

it("qualifies a change without AI, records actual variable frame timings and rejects a static clip", async () => {
  const inspected = await inspectClip(paid, [], signal());
  expect(inspected.reason).toBe("timed_technique");
  if (inspected.reason !== "timed_technique") throw new Error(inspected.reason);
  const change = inspected.moments.find(m => m.evidence === "measured" && m.startMs > 1300 && m.startMs < 1500);
  expect(change?.measurement).toMatchObject({ kind: "picture_change", precision: "adjacent_decoded", beforeMs: 1333, afterMs: 1400 });
  expect(inspected.frames.filter((f) => f.timestampMs < 1000)).toHaveLength(4);
  expect(inspected.frames.some((f) => f.timestampMs > 250 && f.timestampMs < 350)).toBe(true);
  const exact = await withClip(paid, (file) => frameAt(file, 509, signal()));
  expect(exact?.timestampMs).toBe(533);
  const tighter = await withClip(paid, (file) => framesInRange(file, 471, 537, 33, inspected.info.durationMs, signal()));
  expect(tighter.map((f) => f.timestampMs)).toEqual([467, 533]);
  expect(await inspectClip(staticClip, [], signal())).toEqual({ reason: "no_specific_timed_technique" });
  const withMix = await inspectClip(paid, [], signal(), { waveform: true });
  expect(withMix).toMatchObject({ moments: expect.arrayContaining([expect.objectContaining({ measurement: expect.objectContaining({ kind: "near_silent_gap" }) })]) });
}, 45_000);

it("rejects out-of-grant and literal-IP media destinations before connecting", async () => {
  await expect(readPublisherUrl("https://example.com/clip.mp4", ["https://example.net"], 1024, signal())).rejects.toThrow("unapproved_origin");
  await expect(readPublisherUrl("https://127.0.0.1/clip.mp4", ["https://127.0.0.1"], 1024, signal())).rejects.toThrow("unapproved_origin");
});

const endpoint = process.env.REFLIB_DB_TEST_URL;
const isolated = "postgresql://reference_lab@127.0.0.1:45439/reference_preview";
if (endpoint && endpoint !== isolated) throw new Error("Reference integration tests require the throwaway reference_lab database");

describe.skipIf(!endpoint)("publisher poll with real Postgres and deterministic fixture transport", () => {
  it("processes both classes, refreshes without refetching unchanged clips, retries a failure, respects discovery-only and removes withdrawn derivatives", async () => {
    const db = new PrismaClient({ datasourceUrl: isolated });
    const roots = { feed: "https://publisher.example/feed.json", media: "https://media.publisher.example" };
    const grant = publisherGrant.parse({ id: "reference-lab-publisher", feedUrl: roots.feed, mediaOrigins: [roots.media], credit: "Reference lab (synthetic)", basis: "Self-generated test clips", expiresAt: new Date(Date.now() + 86400000).toISOString(), classes: ["paid_ad", "organic_edit"], operations: { discover: true, fetchMedia: true, extractFrames: true, storeFrames: true, displayFrames: true, indexSoundNotes: true, extractAudio: true, storeAudio: true, displayAudio: true, planFromNotes: true } });
    const item = (id: string, clip: string, contentClass: FeedItem["contentClass"], niche: string, annotated = false) => ({ id, revision: "1", sourceUrl: `https://publisher.example/${id}`, mediaUrl: `${roots.media}/${clip}`, contentClass, title: `Synthetic ${id} sample`, niche, format: contentClass === "paid_ad" ? "product_demo" : "short", publishedAt: "2024-10-10T00:00:00Z", moments: annotated ? [moment] : [] });
    let items = [item("roofing", "paid.mp4", "paid_ad", "Roofing", true), item("bakery", "organic.mp4", "organic_edit", "Bakery"), item("generic", "generic.mp4", "organic_edit", "Music"), item("lead", "lead.mp4", "paid_ad", "Food")];
    items[3]!.mediaUrl = "https://another.example/lead.mp4";
    let withdrawn: string[] = [];
    let broken = true;
    const retrieve = vi.fn(async (url: string) => {
      if (url === roots.feed) return { body: Buffer.from(JSON.stringify({ version: 1, items, withdrawn })), contentType: "application/json" };
      if (url.endsWith("organic.mp4") && broken) throw new Error("simulated source outage");
      return { body: url.endsWith("paid.mp4") ? paid : url.endsWith("organic.mp4") ? organic : staticClip, contentType: "video/mp4" };
    });
    // The spec uses a real database; the test publisher is not an HTTP endpoint or a launch source.
    const runPoll = () => refreshPublisher({ db, retrieve }, grant, AbortSignal.timeout(65_000));
    const states = async () => Object.fromEntries((await db.libraryReference.findMany({ where: { publisherId: grant.id }, select: { sourceItemId: true, status: true } })).map((x) => [x.sourceItemId, x.status]));
    try {
      // Scoped to this throwaway Postgres instance and this synthetic publisher.
      await db.libraryReference.deleteMany({ where: { publisherId: grant.id } });
      await runPoll();
      expect(await states()).toEqual({ roofing: "ready", bakery: "pending", generic: "rejected", lead: "limited" });
      broken = false;
      await runPoll();
      expect(await states()).toEqual({ roofing: "ready", bakery: "ready", generic: "rejected", lead: "limited" });
      expect(retrieve.mock.calls.filter(([url]) => url.endsWith("paid.mp4"))).toHaveLength(1);
      const roofing = await db.libraryReference.findUniqueOrThrow({ where: { publisherId_sourceItemId: { publisherId: grant.id, sourceItemId: "roofing" } } });
      expect(await db.referenceFrame.count({ where: { referenceId: roofing.id } })).toBeGreaterThan(0);
      const workspace = await db.adsWorkspace.upsert({ where: { id: "inspection-lab-access" }, update: {}, create: { id: "inspection-lab-access", ownerId: "inspection-lab-owner", name: "Synthetic lab", adsPlan: "starter", subscriptionStatus: "active" } });
      const form = { workspaceId: workspace.id, referenceId: roofing.id, revision: roofing.revision, startMs: 509, stepMs: 250, expiresAt: new Date(Date.now() + 600_000) };
      const exact = await db.referenceInspection.create({ data: { ...form, key: `picture-${roofing.id}`, kind: "frames", endMs: 509 } });
      await runInspection({ db, retrieve }, [grant], signal());
      const result = await db.referenceInspection.findUniqueOrThrow({ where: { id: exact.id }, include: { frames: true } });
      expect(result.status).toBe("ready");
      expect(result.frames.map((x) => x.timestampMs)).toEqual([533]);
      const listening = await db.referenceInspection.create({ data: { ...form, key: `audio-${roofing.id}`, kind: "audio", endMs: 1700 } });
      await runInspection({ db, retrieve }, [grant], signal());
      const playback = await db.referenceInspection.findUniqueOrThrow({ where: { id: listening.id } });
      expect(playback.status).toBe("ready");
      expect(playback.audio?.length).toBeGreaterThan(1500);
      withdrawn = ["roofing"];
      await runPoll();
      expect(await states()).toEqual({ roofing: "withdrawn", bakery: "ready", generic: "rejected", lead: "limited" });
      expect(await db.referenceFrame.count({ where: { referenceId: roofing.id } })).toBe(0);
      expect((await db.libraryReference.findUniqueOrThrow({ where: { id: roofing.id } })).soundIndex).toBe("");
      expect(await db.referenceInspection.count({ where: { referenceId: roofing.id } })).toBe(0);
      withdrawn = [];
      items = [...items, item("room-tone-test", "paid.mp4", "paid_ad", "Roofing", true)];
      await runPoll();
      expect((await states())["room-tone-test"]).toBe("ready");
      const soundEvidence = async () => db.libraryReference.findUniqueOrThrow({ where: { publisherId_sourceItemId: { publisherId: grant.id, sourceItemId: "room-tone-test" } }, select: { moments: true, soundIndex: true } });
      expect((await soundEvidence()).soundIndex).toContain("Close Foley");
      expect((await soundEvidence()).soundIndex).not.toContain("Near-silent gap");
      const optedIn = { ...grant, operations: { ...grant.operations, extractAudio: false, storeAudio: false, displayAudio: false, processAudioWaveform: true } };
      await refreshPublisher({ db, retrieve }, optedIn, AbortSignal.timeout(65_000));
      const indexed = await soundEvidence();
      expect(indexed.soundIndex).toContain("Near-silent gap");
      expect(indexed.moments).toEqual(expect.arrayContaining([expect.objectContaining({ category: "sound_design", evidence: "measured", layers: [] })]));
      expect((await db.referencePublisher.findUniqueOrThrow({ where: { id: grant.id } })).allowAudio).toBe(false);
      // Opt-out purges waveform evidence even if the feed is down and the item revision did not change.
      const failedFeed = vi.fn(async () => { throw new Error("feed unavailable"); });
      await expect(refreshPublisher({ db, retrieve: failedFeed }, grant, AbortSignal.timeout(65_000))).rejects.toThrow("feed unavailable");
      const cleaned = await soundEvidence();
      expect(cleaned.soundIndex).toContain("Close Foley");
      expect(cleaned.soundIndex).not.toContain("Near-silent gap");
      expect(cleaned.moments).not.toEqual(expect.arrayContaining([expect.objectContaining({ category: "sound_design", evidence: "measured" })]));
      expect((await db.referencePublisher.findUniqueOrThrow({ where: { id: grant.id } })).allowSound).toBe(true);
      const roomTone = await db.libraryReference.findUniqueOrThrow({ where: { publisherId_sourceItemId: { publisherId: grant.id, sourceItemId: "room-tone-test" } } });
      const expired = await db.referenceInspection.create({ data: { ...form, referenceId: roomTone.id, revision: roomTone.revision, key: `expired-${roomTone.id}`, kind: "frames", endMs: 509, expiresAt: new Date(0) } });
      await runInspection({ db }, [], signal());
      expect(await db.referenceInspection.findUnique({ where: { id: expired.id } })).toBeNull();
      const narrowed = { ...grant, classes: grant.classes.filter((kind) => kind !== "paid_ad") };
      await expect(refreshPublisher({ db, retrieve: failedFeed }, narrowed, signal())).rejects.toThrow("feed unavailable");
      expect((await states())["room-tone-test"]).toBe("pending");
      expect((await soundEvidence()).soundIndex).toBe("");
      expect(await db.referenceFrame.count({ where: { referenceId: roomTone.id } })).toBe(0);
      expect((await states()).bakery).toBe("ready");
    } finally { await db.$disconnect(); }
  }, 75_000);
});
