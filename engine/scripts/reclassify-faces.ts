// One-off backfill (1 Dec 2026): brand images that the OLD classifier prompt marked hasFace=true because a drawn character
// or a book cover has a face on it. Re-asks the model with the NEW prompt (same IMAGES_SYSTEM as a fresh extraction) and
// only ever flips hasFace true -> false (and takes the new kind) for NON-photo images. Photos of real people are never touched.
//   DRY RUN (default): npx tsx scripts/reclassify-faces.ts [--workspace <id>] [--days 90]   prints what it would change
//   APPLY:             add --apply   (backs up every row it will change to the --backup file first)
// Run from engine/ (the Codex login only exists in the Railway engine env):  railway run --service engine -- npx tsx scripts/reclassify-faces.ts ...
import fs from "node:fs";
// `railway run` injects the INTERNAL db host (unreachable from a laptop): use the public prod address from /tmp/.kdb.
if (fs.existsSync("/tmp/.kdb")) process.env.DATABASE_URL = fs.readFileSync("/tmp/.kdb", "utf8").trim();
import sharp from "sharp";
import { createDb } from "../src/db";
import { createProvider } from "../src/providers/index";
import { structured } from "../src/providers/structured";
import { createStorage } from "../src/storage/s3";
import { IMAGES_SYSTEM, ImagesSchema } from "../src/jobs/extract/llm";

type Asset = { key: string; sourceUrl: string; kind: string; width: number; height: number; hasFace: boolean };
const arg = (n: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined; };
const APPLY = process.argv.includes("--apply");

async function main() {
  const db = createDb();
  const storage = createStorage();
  const provider = createProvider("codex", process.env, { db: db as never, by: "reclassify-faces" });
  const ws = arg("--workspace");
  const days = Number(arg("--days") ?? 90);
  const profiles = await db.brandProfile.findMany({
    where: { ...(ws ? { workspaceId: ws } : {}), updatedAt: { gte: new Date(Date.now() - days * 86_400_000) } },
    select: { id: true, workspaceId: true, domain: true, assets: true },
  });
  const plan: Array<{ profileId: string; workspaceId: string; domain: string; changes: Array<{ key: string; fromKind: string; toKind: string; sourceUrl: string }>; before: unknown }> = [];
  let asked = 0;
  for (const p of profiles) {
    const assets = (Array.isArray(p.assets) ? p.assets : []) as Asset[];
    const cand = assets.filter((a) => a.hasFace === true && a.kind !== "photo" && a.key);
    if (!cand.length) continue;
    const thumbs: Array<{ a: Asset; b64: string }> = [];
    for (const a of cand.slice(0, 8)) {
      try {
        const buf = await storage.get(a.key);
        const t = await sharp(buf).resize(512, 512, { fit: "inside" }).flatten({ background: "#ffffff" }).jpeg({ quality: 60 }).toBuffer();
        thumbs.push({ a, b64: t.toString("base64") });
      } catch { /* gone or unreadable: leave as is */ }
    }
    if (!thumbs.length) continue;
    asked += thumbs.length;
    const r = await structured(provider, ImagesSchema, {
      system: IMAGES_SYSTEM,
      prompt: `Images attached in order:\n${thumbs.map((t, i) => `img${i}: ${t.a.width}x${t.a.height} alt=""`).join("\n")}\nReturn {"images": [{id, kind, hasFace}]} for every id.`,
      images: thumbs.map((t) => ({ mediaType: "image/jpeg", base64: t.b64 })),
      reasoning: "low",
    }, []).catch((e: unknown) => { console.log("  classify failed for", p.domain, String(e instanceof Error ? e.message : e).slice(0, 200)); return { images: [] as Array<{ id: string; kind: Asset["kind"]; hasFace: boolean }> }; });
    if (process.env.VERBOSE) console.log("  raw", p.domain, JSON.stringify(r.images));
    const byId = new Map(r.images.map((c) => [c.id.replace(/^img/, ""), c]));
    const changes: (typeof plan)[number]["changes"] = [];
    thumbs.forEach((t, i) => {
      const c = byId.get(String(i));
      // Never flip INTO kind "photo": a real photo the model now calls face-free is exactly where a miss would put a person in an ad.
      if (c && c.hasFace === false && c.kind !== "photo") changes.push({ key: t.a.key, fromKind: t.a.kind, toKind: c.kind, sourceUrl: t.a.sourceUrl });
    });
    if (changes.length) plan.push({ profileId: p.id, workspaceId: p.workspaceId, domain: p.domain, changes, before: assets });
  }
  console.log(`profiles scanned ${profiles.length}; images asked ${asked}; profiles with changes ${plan.length}; images flipping to hasFace=false ${plan.reduce((n, x) => n + x.changes.length, 0)}`);
  for (const x of plan.slice(0, 40)) console.log(`  ${x.workspaceId} ${x.domain}: ` + x.changes.map((c) => `${c.sourceUrl.split("/").pop()} (${c.fromKind}->${c.toKind})`).join(", "));
  if (!APPLY) { console.log("DRY RUN: nothing written. Add --apply to write."); await db.$disconnect(); return; }
  const backup = arg("--backup") ?? `/tmp/reclassify-faces-backup-${Date.now()}.json`;
  fs.writeFileSync(backup, JSON.stringify(plan.map((x) => ({ profileId: x.profileId, assets: x.before })), null, 1));
  console.log("backup written:", backup);
  for (const x of plan) {
    const flips = new Map(x.changes.map((c) => [c.key, c.toKind]));
    const patch = (list: unknown) => (Array.isArray(list) ? (list as Asset[]).map((a) => (flips.has(a.key) && a.hasFace === true && a.kind !== "photo" ? { ...a, hasFace: false, kind: flips.get(a.key)! } : a)) : list);
    const prof = await db.brandProfile.findUnique({ where: { id: x.profileId }, select: { assets: true } });
    await db.brandProfile.update({ where: { id: x.profileId }, data: { assets: patch(prof?.assets) as never } });
    // The same flags live in each run's extraction (the planner reads run.extraction.assets).
    const runs = await db.adRun.findMany({ where: { workspaceId: x.workspaceId, brandProfileId: x.profileId }, select: { id: true, extraction: true } });
    for (const run of runs) {
      const ex = run.extraction as { assets?: unknown } | null;
      if (ex && Array.isArray(ex.assets)) await db.adRun.update({ where: { id: run.id }, data: { extraction: { ...ex, assets: patch(ex.assets) } as never } });
    }
  }
  console.log("applied");
  await db.$disconnect();
}
void main();
