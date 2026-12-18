// Captain Ozzy rollout switches (AdsFeatureFlag rows). All four are OFF unless the row exists with enabled=true.
//   sys_ozzy_captain_admins   Captain for platform admins only (canary: check a real turn in production first)
//   sys_ozzy_captain          Captain for every workspace owner (Studio chats without video work)
//   sys_ozzy_captain_actions  proposals, delegated work and owner approvals (off = Captain reads and answers only)
//   sys_ozzy_captain_checkins self-started weekly check-ins and renewal reports
// Dry run by default (prints current and target values). Env: DATABASE_URL. Every applied change is recorded as an
// owner intervention, like the admin flags route.
//   npx tsx scripts/captain-flags.ts status
//   npx tsx scripts/captain-flags.ts canary  [--apply]   admins on (+ actions), everyone off
//   npx tsx scripts/captain-flags.ts everyone [--apply]  everyone + actions + check-ins on
//   npx tsx scripts/captain-flags.ts off     [--apply]   all four off (rollback: Studio behaves exactly as before)
import { PrismaClient } from "@prisma/client";
import { recordOwnerIntervention } from "../src/lib/ops/qa/owner-intervention";

const KEYS = ["sys_ozzy_captain_admins", "sys_ozzy_captain", "sys_ozzy_captain_actions", "sys_ozzy_captain_checkins"] as const;
type Key = (typeof KEYS)[number];
const PLANS: Record<string, Partial<Record<Key, boolean>>> = {
  status: {},
  canary: { sys_ozzy_captain_admins: true, sys_ozzy_captain_actions: true, sys_ozzy_captain: false, sys_ozzy_captain_checkins: false },
  everyone: { sys_ozzy_captain_admins: true, sys_ozzy_captain: true, sys_ozzy_captain_actions: true, sys_ozzy_captain_checkins: true },
  off: { sys_ozzy_captain_admins: false, sys_ozzy_captain: false, sys_ozzy_captain_actions: false, sys_ozzy_captain_checkins: false },
};

async function main() {
  const mode = process.argv[2] ?? "status";
  const plan = PLANS[mode];
  if (!plan) throw new Error(`Unknown mode "${mode}". Use: ${Object.keys(PLANS).join(" | ")}`);
  const apply = process.argv.includes("--apply");
  const db = new PrismaClient();
  try {
    const rows = await db.adsFeatureFlag.findMany({ where: { key: { in: [...KEYS] } }, select: { key: true, enabled: true } });
    const now = new Map(rows.map((r) => [r.key, r.enabled]));
    for (const k of KEYS) {
      const cur = now.get(k) === true;
      const want = plan[k];
      const change = want !== undefined && want !== cur;
      console.log(`${k.padEnd(27)} ${cur ? "on " : "off"}${change ? ` -> ${want ? "on" : "off"}` : ""}`);
    }
    if (mode === "status") return;
    if (!apply) return console.log("\nDry run. Add --apply to write.");
    for (const k of KEYS) {
      const want = plan[k];
      if (want === undefined || (now.get(k) === true) === want) continue;
      await db.adsFeatureFlag.upsert({ where: { key: k }, create: { key: k, enabled: want }, update: { enabled: want } });
      await recordOwnerIntervention(db, want ? "flag_enable" : "flag_disable", `flag ${k} -> ${want ? "on" : "off"} (captain rollout: ${mode})`, { via: "script:captain-flags" });
    }
    console.log(`\nApplied "${mode}".`);
  } finally {
    await db.$disconnect();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
