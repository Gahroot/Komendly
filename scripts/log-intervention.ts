// Log a hand-done owner action that happened OUTSIDE the admin UI (a Stripe-dashboard refund, a manual deploy, a DB fix, a hand-sent email)
// so the daily komendly_scorecard counts it as operational labor and does not call that day "unattended".
// DRY unless --apply.   set -a; . ./.env.local; set +a
//   npx tsx scripts/log-intervention.ts --kind manual_stripe_refund --note "refunded order X" --minutes 10 [--class exceptional|routine] --apply
//   npx tsx scripts/log-intervention.ts --kind deploy_marker --note "railway up engine+kly" --apply
import { PrismaClient } from "@prisma/client";
import { classifyIntervention, recordOwnerIntervention } from "../src/lib/ops/qa/owner-intervention";

const arg = (n: string) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : undefined; };
async function main() {
  const kind = arg("kind"), note = arg("note");
  if (!kind || !note) { console.error("usage: --kind <snake_case> --note <text> [--minutes N] [--class exceptional|routine] [--apply]"); process.exit(1); }
  const cls = arg("class") === "routine" || arg("class") === "exceptional" ? (arg("class") as "routine" | "exceptional") : undefined;
  const minutes = arg("minutes") ? Number(arg("minutes")) : undefined;
  console.log(`would record: kind=${kind} class=${cls ?? classifyIntervention(kind)} minutes=${minutes ?? "default"} note="${note}"`);
  if (!process.argv.includes("--apply")) return console.log("(dry run: pass --apply)");
  const db = new PrismaClient();
  try { await recordOwnerIntervention(db, kind, note, { class: cls, minutes, via: "script" }); console.log("recorded."); } finally { await db.$disconnect(); }
}
main();
