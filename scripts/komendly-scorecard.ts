// Print (dry) or record (--apply) the daily komendly_scorecard, and optionally run the weekly Ozzy-for-Komendly review (--review).
// The crons do this on a schedule once their flags are on; this is for a manual look.   set -a; . ./.env.local; set +a
//   npx tsx scripts/komendly-scorecard.ts [--apply] [--review] [--no-ai]
import { runScorecard } from "../src/lib/ops/self/scorecard-server";
import { runSelfReview } from "../src/lib/ops/self/review-server";

async function main() {
  const apply = process.argv.includes("--apply");
  const r = await runScorecard(new Date(), { apply });
  for (const l of r.scorecard.lines) console.log(l);
  console.log(apply ? `recorded=${r.recorded} baselineRecorded=${r.baselineRecorded} settled=${r.settled}` : "(dry run: pass --apply to record)");
  if (process.argv.includes("--review")) {
    const v = await runSelfReview(new Date(), { apply, useAi: !process.argv.includes("--no-ai") });
    console.log(`\nreview week ${v.week} (${v.source}):`, "skipped" in v && v.skipped ? v.skipped : "");
    for (const p of v.proposals) console.log(`- [${p.framework}] ${p.title}\n    ${p.hypothesis}\n    change: ${p.change}`);
  }
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
