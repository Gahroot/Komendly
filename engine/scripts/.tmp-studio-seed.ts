// DEV harness: copy the brand profiles (and maxteriors' ready static ads) Studio runs need from PROD (read-only) into the
// dev@komendly.dev workspace on the DEV database (.env.local). S3 keys are reused (same bucket).
// Usage: set -a; . ../.env.local; set +a; PROD_DATABASE_URL=... npx tsx scripts/.tmp-studio-seed.ts
import { PrismaClient } from "@prisma/client";

const prodUrl = process.env.PROD_DATABASE_URL;
if (!prodUrl) throw new Error("PROD_DATABASE_URL missing");
const prod = new PrismaClient({ datasourceUrl: prodUrl });
const dev = new PrismaClient();
const PROFILES = [
  "cmwntrsxu015rycul69hycl60", // komendly.com (owner workspace)
  "cmwtfv1u900rf9ruja5x3if4b", // perrdaht.com
  "cmwnudn0u00dk4u1n24bqout8", // maxteriorslighting.com
  "cmx6i75hu005vk327tafrrrxz", // Pro Team Carpet Care (used by prod session cmx6jf0s30003138pbrsr25jm)
  "cmx6kb0t600nzk3279e4vudll", // easefolio.com: unrelated, updated most recently (wrong-brand canary)
];
const MAX = "cmwnudn0u00dk4u1n24bqout8";
const noNull = <T extends Record<string, unknown>>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null)) as T;

// All prod reads in one READ ONLY transaction.
const data = await prod.$transaction(async (tx) => {
  await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
  const profiles = await tx.brandProfile.findMany({ where: { id: { in: PROFILES } } });
  const runs = await tx.adRun.findMany({ where: { brandProfileId: MAX } });
  const ads = await tx.ad.findMany({ where: { runId: { in: runs.map((r) => r.id) }, kind: "static", status: "ready" }, include: { assets: true } });
  return { profiles, runs, ads };
}, { timeout: 60_000 });

const user = await dev.user.findFirstOrThrow({ where: { email: "dev@komendly.dev" } });
const ws = await dev.adsWorkspace.findFirstOrThrow({ where: { ownerId: user.id }, orderBy: { createdAt: "asc" } });
const order = [...data.profiles].sort((a, b) => PROFILES.indexOf(a.id) - PROFILES.indexOf(b.id));
for (const p of order) {
  const { workspaceId: _w, ...rest } = p;
  const canary = p.id === PROFILES.at(-1);
  const row = noNull({ ...rest, workspaceId: ws.id, ...(canary ? { updatedAt: new Date() } : {}) }) as never;
  await dev.brandProfile.deleteMany({ where: { workspaceId: ws.id, domain: p.domain, NOT: { id: p.id } } });
  await dev.brandProfile.upsert({ where: { id: p.id }, create: row, update: row });
  console.log("profile", p.domain, p.id, canary ? "(canary, newest)" : "");
}
// updatedAt is @updatedAt: pin the prod values back except the canary (newest).
for (const p of order.slice(0, -1)) await dev.$executeRawUnsafe(`UPDATE "BrandProfile" SET "updatedAt" = $1 WHERE id = $2`, p.updatedAt, p.id);
for (const r of data.runs) {
  const row = noNull({ ...r, workspaceId: ws.id, userId: user.id, brandProfileId: MAX }) as never;
  await dev.adRun.upsert({ where: { id: r.id }, create: row, update: row });
}
let assets = 0;
for (const a of data.ads) {
  const { assets: as, ...ad } = a;
  const row = noNull({ ...ad, workspaceId: ws.id }) as never;
  await dev.ad.upsert({ where: { id: a.id }, create: row, update: row });
  for (const x of as) {
    const xr = noNull({ ...x }) as never;
    await dev.adAsset.upsert({ where: { id: x.id }, create: xr, update: xr });
    assets++;
  }
}
console.log({ workspace: ws.id, runs: data.runs.length, readyStaticAds: data.ads.length, assets });
await prod.$disconnect();
await dev.$disconnect();
