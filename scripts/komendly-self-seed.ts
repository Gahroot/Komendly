// Komendly as its own Ozzy customer: records the founder-set mandate for the 'AI Consulting' ad account (act_838454441892655).
// DRY RUN unless --apply. Writes ONE append-only AdsEvent `komendly_self_mandate` (the newest one wins). Spends nothing, launches nothing.
// Defaults are CLOSED: status paused, daily cap 0. The cap is the founder's, max 1000 cents ($10/day); anything higher is refused.
// Even with status active + a cap, no spend is possible until EXEC_AUTHORITY.metaSpendCents in src/lib/exec/authority-defaults.ts is
// raised by the owner in a deploy (src/lib/exec/komendly-self.ts effectiveSelfAdCap = min of both). See docs/ops/komendly-runs-on-ozzy.md.
//   set -a; . ./.env.local; set +a
//   npx tsx scripts/komendly-self-seed.ts                                   # prints what it would write (paused, $0)
//   npx tsx scripts/komendly-self-seed.ts --apply                           # records the paused/$0 mandate
//   npx tsx scripts/komendly-self-seed.ts --status active --cap-cents 1000 --by nolan --apply
//   npx tsx scripts/komendly-self-seed.ts --status stopped --apply          # close it again at any time
//   npx tsx scripts/komendly-self-seed.ts --rebaseline --apply              # re-record the scorecard baseline from the latest completed week
import { PrismaClient } from "@prisma/client";
import { SELF_AD_ACCOUNT, SELF_AD_HARD_CEILING_CENTS_PER_DAY, SELF_MANDATE_EVENT, SELF_OBJECTIVE, effectiveSelfAdCap, parseSelfMandate } from "../src/lib/exec/komendly-self";

const arg = (n: string) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const has = (n: string) => process.argv.includes(`--${n}`);

async function main() {
  const apply = has("apply");
  const status = arg("status") ?? "paused";
  const cap = Number(arg("cap-cents") ?? 0);
  const props = { status, objective: SELF_OBJECTIVE, adAccountId: SELF_AD_ACCOUNT.id, adAccountName: SELF_AD_ACCOUNT.name, workspaceId: arg("workspace-id") ?? null, dailyCapCents: cap, setBy: arg("by") ?? "owner", setAt: new Date().toISOString(), note: arg("note") ?? null };
  const parsed = parseSelfMandate(props);
  if (!parsed) { console.error(`REFUSED: invalid mandate. status must be paused|active|stopped and --cap-cents an integer 0..${SELF_AD_HARD_CEILING_CENTS_PER_DAY} ($${SELF_AD_HARD_CEILING_CENTS_PER_DAY / 100}/day max).`); process.exit(1); }
  if (parsed.status === "active" && parsed.dailyCapCents <= 0) { console.error("REFUSED: an active mandate needs a daily cap above 0 (otherwise leave it paused)."); process.exit(1); }
  const eff = effectiveSelfAdCap(parsed);
  console.log("mandate :", JSON.stringify(parsed));
  console.log("effective cap now:", eff.enabled ? `${eff.dailyCapCents}c/day` : "CLOSED ($0)", "-", eff.reasons.join("; "));
  console.log("objective: paid signups/purchases (Meta OUTCOME_SALES / Purchase). Local-lead team-ops is NOT used; Ozzy only PROPOSES in the growth workspace, the owner approves.");
  const db = new PrismaClient();
  try {
    if (has("rebaseline")) {
      const { runScorecard } = await import("../src/lib/ops/self/scorecard-server");
      const { baselineFrom } = await import("../src/lib/ops/self/scorecard");
      const { scorecard } = await runScorecard(new Date(), { apply: false });
      const base = baselineFrom(scorecard);
      if (!base) return console.log("no completed period yet: nothing to baseline.");
      console.log("baseline:", base.period, Object.keys(base.metrics).length, "metrics");
      if (apply) { await db.adsEvent.create({ data: { name: "komendly_baseline", props: JSON.parse(JSON.stringify(base)) } }); console.log("baseline recorded."); } else console.log("(dry run: pass --apply)");
      return;
    }
    if (!apply) return console.log("\n(dry run: pass --apply to record the mandate)");
    await db.adsEvent.create({ data: { name: SELF_MANDATE_EVENT, props } });
    console.log("recorded. (To spend anything the owner must ALSO raise EXEC_AUTHORITY.metaSpendCents and deploy; this script cannot.)");
  } finally { await db.$disconnect(); }
}
main();
