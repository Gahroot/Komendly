// Backfill AdsEvent `ad_spend` (Komendly's own Meta ad account, read-only Insights) for days the daily finance tick missed,
// so CAC / payback / the revenue snapshot include paid acquisition. Same row shape as engine/src/ops/business.ts.
// Dry run by default (prints per-day spend, writes nothing). Env: DATABASE_URL, META_ADS_TOKEN (+ optional META_AD_ACCOUNT_ID).
//   npx tsx scripts/meta-spend-backfill.ts [--days 90]            dry run
//   npx tsx scripts/meta-spend-backfill.ts [--days 90] --apply    write missing days (idempotent: one row per day)
import { PrismaClient } from "@prisma/client";
import { fetchMetaDaySpendCents } from "../src/lib/ops/finance/meta-spend";

const arg = (f: string) => { const i = process.argv.indexOf(f); return i >= 0 ? process.argv[i + 1] : undefined; };

async function main() {
  const days = Math.min(365, Math.max(1, Number(arg("--days") ?? 90)));
  const apply = process.argv.includes("--apply");
  if (!process.env.META_ADS_TOKEN?.trim()) throw new Error("META_ADS_TOKEN is not set.");
  const db = new PrismaClient();
  try {
    let total = 0, wrote = 0, existing = 0, unreadable = 0;
    for (let i = days; i >= 1; i--) {
      const at = new Date(Date.now() - i * 864e5);
      const day = at.toISOString().slice(0, 10);
      if (await db.adsEvent.findFirst({ where: { name: "ad_spend", props: { path: ["day"], equals: day } }, select: { id: true } })) { existing++; continue; }
      const cents = await fetchMetaDaySpendCents(day, process.env);
      if (cents === null) { unreadable++; continue; }
      total += cents;
      if (apply) {
        // createdAt = that day (the snapshot windows ad_spend by createdAt).
        await db.adsEvent.create({ data: { name: "ad_spend", createdAt: new Date(`${day}T12:00:00Z`), props: { day, amountCents: cents, source: "meta_insights_backfill" } } });
        wrote++;
      }
    }
    console.log(JSON.stringify({ mode: apply ? "apply" : "dry_run", days, missingDaysSpendUsd: total / 100, wrote, alreadyRecorded: existing, unreadable }));
  } finally { await db.$disconnect(); }
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
