/** Import local reference edits only to the isolated review database; never run against production. */
import { createHash } from "node:crypto";
import { lstat, readdir, readFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { inspectClip } from "../src/reference-library/media";

const endpoint = "postgresql://reference_lab@127.0.0.1:45439/reference_preview";
const publisherId = "local-preview-video-edits";

async function main() {
  const folder = process.argv[2];
  if (!folder || process.env.REFLIB_DB_TEST_URL !== endpoint) throw new Error("Set the exact disposable reference_lab endpoint and pass the local input folder.");
  const db = new PrismaClient({ datasourceUrl: endpoint });
  const now = new Date();
  try {
    await db.referencePublisher.upsert({ where: { id: publisherId }, update: { enabled: true, expiresAt: new Date(+now + 7 * 86_400_000) }, create: { id: publisherId, credit: "Local review: supplied by Komendly", enabled: true, allowFrames: true, expiresAt: new Date(+now + 7 * 86_400_000) } });
    const paths = (await readdir(resolve(folder), { withFileTypes: true })).filter((e) => e.isFile() && /\.mp4$/i.test(e.name)).map((e) => join(folder, e.name)).sort().slice(0, 40);
    const counts = { found: paths.length, ready: 0, rejected: 0, unchanged: 0, failed: 0 };
    for (const [i, file] of paths.entries()) {
      try {
        const stat = await lstat(file);
        if (!stat.isFile() || stat.size > 128 * 1024 * 1024) { counts.rejected++; continue; }
        const bytes = await readFile(file);
        const digest = createHash("sha256").update(bytes).digest("hex");
        const sourceItemId = digest.slice(0, 32);
        const where = { publisherId_sourceItemId: { publisherId, sourceItemId } };
        const prior = await db.libraryReference.findUnique({ where, select: { id: true, status: true } });
        if (prior) { counts.unchanged++; continue; }
        const short = basename(file).match(/_Shorts_Media_([a-zA-Z0-9_-]{11})_(.+?)_\d+_\d+p\.mp4$/i);
        const sourceUrl = short ? `https://www.youtube.com/shorts/${short[1]}` : "";
        const title = short ? short[2]!.replaceAll("-", " ").slice(0, 130) : `Local edit ${String(i + 1).padStart(2, "0")}`;
        const checked = await inspectClip(bytes, [], AbortSignal.timeout(90_000));
        if (checked.reason !== "timed_technique") { counts.rejected++; console.log(`${title}: ${checked.reason}`); continue; }
        const pic = checked.moments.filter((m) => m.category !== "sound_design");
        await db.libraryReference.create({ data: {
          publisherId, sourceItemId, revision: digest, mediaDigest: digest, sourceUrl, title, contentClass: "organic_edit", format: short ? "short" : "other", niche: short ? "AI and software" : "Not classified",
          publishedAt: now, observedAt: now, status: "ready", reason: "local_preview", ...checked.info,
          moments: pic, pictureIndex: pic.map((m) => `${m.technique} ${m.observation}`).join(" "),
          frames: { createMany: { data: checked.frames } },
        } });
        counts.ready++;
        console.log(`${title}: ${checked.frames.length} timed frames, ${pic.length} visual observations`);
      } catch { counts.failed++; console.log(`Local file ${i + 1}: could not process`); }
    }
    console.log(JSON.stringify(counts));
    if (counts.failed) process.exitCode = 1;
  } finally { await db.$disconnect(); }
}
void main().catch((e: Error) => { console.error(e.message); process.exitCode = 1; });
