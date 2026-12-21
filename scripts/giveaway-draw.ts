// Giveaway draw + prize grant ("Win a year of Ozzy running your ads"; every date/value: src/lib/ads/giveaway-config.ts).
// DRY RUN by default: nothing is written without --apply.
//
//   DATABASE_URL="$(cat /tmp/.kdb)" npx tsx scripts/giveaway-draw.ts                       # list eligible entries + exclusions, show a sample pick
//   DATABASE_URL=... npx tsx scripts/giveaway-draw.ts --apply                               # after entries close: record AdsEvent giveaway_winner
//   DATABASE_URL=... npx tsx scripts/giveaway-draw.ts --apply --alternate                   # the winner didn't accept in time: draw again (past winners excluded)
//   DATABASE_URL=... npx tsx scripts/giveaway-draw.ts --grant <workspaceId> [--public-name "Biz"]          # dry run of the grant
//   DATABASE_URL=... npx tsx scripts/giveaway-draw.ts --grant <workspaceId> [--public-name "Biz"] --apply  # winner accepted: switch the prize on
//
// Eligible = giveaway_entered inside the entry period, not an internal/test email (EXCLUDED_EMAIL_DOMAINS), not a
// suspended or fraud-flagged account, earliest entry per person/workspace and per store domain. The pick is uniform
// (node:crypto randomInt). The grant sets adsPlan=ad_department + subscriptionStatus=active with no Stripe subscription
// and records AdsEvent giveaway_prize_granted {endsAt: +12 months}. --public-name only with the winner's written consent:
// it is shown on /giveaway. It prints a backup of every row it changes first.
import { randomInt } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { DRAW_AT, ENTRY_CLOSES_AT, GIVEAWAY_EVENTS, GIVEAWAY_KEY, PRIZE_ARV_CENTS, PRIZE_MONTHS, PRIZE_PLAN_KEY, usd, whenWords } from "../src/lib/ads/giveaway-config";
import { drawPool, pickWinner, type DrawCandidate } from "../src/lib/ads/giveaway";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const ALTERNATE = args.includes("--alternate");
const argValue = (flag: string): string | null => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] ?? null : null; };
const GRANT = argValue("--grant");
const PUBLIC_NAME = argValue("--public-name");

const prisma = new PrismaClient();
const mask = (email: string) => email.replace(/^(.).*?(.)?@/, (_, a: string, b?: string) => `${a}***${b ?? ""}@`);

async function candidates(): Promise<DrawCandidate[]> {
  const entries = await prisma.adsEvent.findMany({ where: { name: GIVEAWAY_EVENTS.entered }, orderBy: { createdAt: "asc" }, select: { id: true, userId: true, workspaceId: true, props: true, createdAt: true } });
  const userIds = [...new Set(entries.flatMap((e) => (e.userId ? [e.userId] : [])))];
  const wsIds = [...new Set(entries.flatMap((e) => (e.workspaceId ? [e.workspaceId] : [])))];
  const [users, workspaces, flags, winners] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true } }),
    prisma.adsWorkspace.findMany({ where: { id: { in: wsIds } }, select: { id: true, suspendedAt: true } }),
    // "Already marked as fraud": an actioned abuse flag, or an open/actioned payment-fraud flag.
    prisma.abuseFlag.findMany({ where: { OR: [{ userId: { in: userIds } }, { workspaceId: { in: wsIds } }], AND: [{ OR: [{ status: "actioned" }, { kind: "payment_fraud", status: { not: "dismissed" } }] }] }, select: { userId: true, workspaceId: true } }),
    prisma.adsEvent.findMany({ where: { name: GIVEAWAY_EVENTS.winner }, select: { userId: true } }),
  ]);
  const email = new Map(users.map((u) => [u.id, u.email]));
  const suspended = new Set(workspaces.filter((w) => w.suspendedAt).map((w) => w.id));
  const flagged = new Set(flags.flatMap((f) => [f.userId, f.workspaceId].filter((x): x is string => Boolean(x))));
  const won = new Set(winners.flatMap((w) => (w.userId ? [w.userId] : [])));
  return entries.flatMap((e) => {
    if (!e.userId) return [];
    const p = (e.props ?? {}) as { storeUrl?: unknown };
    return [{
      entryId: e.id, userId: e.userId, workspaceId: e.workspaceId, email: email.get(e.userId) ?? "", storeUrl: typeof p.storeUrl === "string" ? p.storeUrl : "", enteredAt: e.createdAt,
      fraud: suspended.has(e.workspaceId ?? "") || flagged.has(e.userId) || flagged.has(e.workspaceId ?? ""),
      previousWinner: won.has(e.userId),
    }];
  });
}

async function draw(): Promise<void> {
  const now = new Date();
  const { eligible, excluded } = drawPool(await candidates());
  console.log(`Giveaway ${GIVEAWAY_KEY}: entries closed ${whenWords(ENTRY_CLOSES_AT)}, draw ${whenWords(DRAW_AT)}.`);
  console.log(`\nEligible entries: ${eligible.length}`);
  for (const c of eligible) console.log(`  ${c.enteredAt.toISOString()}  ${mask(c.email).padEnd(32)} ${c.storeUrl}  (ws ${c.workspaceId})`);
  console.log(`\nExcluded: ${excluded.length}`);
  for (const { c, reason } of excluded) console.log(`  ${reason.padEnd(20)} ${mask(c.email).padEnd(32)} ${c.storeUrl}`);
  const priorWinners = await prisma.adsEvent.count({ where: { name: GIVEAWAY_EVENTS.winner } });
  const pick = pickWinner(eligible, (max) => randomInt(max));
  if (!pick) { console.log("\nNo eligible entries: nothing to draw."); return; }
  console.log(`\n${APPLY ? "WINNER" : "Sample pick (dry run, not recorded)"}: #${pick.index + 1} of ${eligible.length}: ${pick.winner.email} ${pick.winner.storeUrl} (user ${pick.winner.userId}, ws ${pick.winner.workspaceId})`);
  if (!APPLY) { console.log("\nDry run. Add --apply after entries close to record the winner."); return; }
  if (now <= ENTRY_CLOSES_AT) throw new Error("Entries are still open: the draw can't be recorded yet.");
  if (priorWinners > 0 && !ALTERNATE) throw new Error(`A winner is already recorded (${priorWinners}). Use --alternate only if they didn't accept in time.`);
  const row = await prisma.adsEvent.create({
    data: {
      name: GIVEAWAY_EVENTS.winner, userId: pick.winner.userId, workspaceId: pick.winner.workspaceId,
      props: { giveaway: GIVEAWAY_KEY, entryId: pick.winner.entryId, storeUrl: pick.winner.storeUrl, index: pick.index, poolSize: eligible.length, alternate: ALTERNATE, random: "node:crypto.randomInt", drawnAt: now.toISOString() },
    },
  });
  console.log(`Recorded AdsEvent ${GIVEAWAY_EVENTS.winner} ${row.id}. The winner + everyone-else emails go out from /api/cron/giveaway once AdsFeatureFlag giveaway_emails is on.`);
}

async function grant(workspaceId: string): Promise<void> {
  const ws = await prisma.adsWorkspace.findUnique({ where: { id: workspaceId } });
  if (!ws) throw new Error(`No workspace ${workspaceId}`);
  const winner = await prisma.adsEvent.findFirst({ where: { name: GIVEAWAY_EVENTS.winner, workspaceId }, orderBy: { createdAt: "desc" } });
  if (!winner) throw new Error("This workspace was not drawn as the winner (no giveaway_winner row).");
  const already = await prisma.adsEvent.findFirst({ where: { name: GIVEAWAY_EVENTS.granted, workspaceId } });
  if (already) throw new Error(`Prize already granted (AdsEvent ${already.id}).`);
  if (ws.stripeSubscriptionId) throw new Error(`Workspace has a Stripe subscription (${ws.stripeSubscriptionId}): cancel it in Stripe first so the winner isn't billed, then re-run.`);
  const now = new Date();
  const endsAt = new Date(now);
  endsAt.setMonth(endsAt.getMonth() + PRIZE_MONTHS);
  console.log("BACKUP (row before the change):");
  console.log(JSON.stringify({ table: "AdsWorkspace", row: ws }, null, 2));
  const change = { adsPlan: PRIZE_PLAN_KEY, subscriptionStatus: "active" };
  console.log(`\nChange: AdsWorkspace ${workspaceId} ${JSON.stringify(change)} (no Stripe subscription); prize ${PRIZE_MONTHS} months (${usd(PRIZE_ARV_CENTS)}), ends ${endsAt.toISOString()}${PUBLIC_NAME ? `; public name "${PUBLIC_NAME}"` : "; name not public"}.`);
  if (!APPLY) { console.log("\nDry run. Add --apply once the winner has accepted (and signed the eligibility form / W-9 if asked)."); return; }
  await prisma.$transaction([
    prisma.adsWorkspace.update({ where: { id: workspaceId }, data: change }),
    prisma.adsEvent.create({
      data: {
        name: GIVEAWAY_EVENTS.granted, workspaceId, userId: winner.userId,
        props: { giveaway: GIVEAWAY_KEY, plan: PRIZE_PLAN_KEY, months: PRIZE_MONTHS, arvCents: PRIZE_ARV_CENTS, grantedAt: now.toISOString(), endsAt: endsAt.toISOString(), previous: { adsPlan: ws.adsPlan, subscriptionStatus: ws.subscriptionStatus }, ...(PUBLIC_NAME ? { publicName: PUBLIC_NAME.slice(0, 80) } : {}) },
      },
    }),
  ]);
  console.log(`Granted. Ends ${endsAt.toISOString()}: on that date set adsPlan/subscriptionStatus back (see the backup above) unless they subscribe.`);
}

(GRANT ? grant(GRANT) : draw())
  .catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
