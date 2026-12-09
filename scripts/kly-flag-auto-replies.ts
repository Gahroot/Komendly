// Flag historic Kly inbound rows (AdsEvent email_replied, props.source "kly") that are automated — autoresponders, helpdesk
// tickets, "verify you are human" challenges — with props.auto=true + autoReason, so reply counts (exec, /admin/ads/inbox,
// lifecycle) only count people. New rows get the flag at write time (kly/src/replies.ts). Same classifier as the live path.
// Dry run by default (prints each row it would flag). Env: DATABASE_URL.
//   npx tsx scripts/kly-flag-auto-replies.ts [--days 90]            dry run
//   npx tsx scripts/kly-flag-auto-replies.ts [--days 90] --apply    write the flag (idempotent; never unflags)
import { PrismaClient, type Prisma } from "@prisma/client";
import { automatedReason } from "../src/lib/ads/outbound/inbound";

const arg = (f: string) => { const i = process.argv.indexOf(f); return i >= 0 ? process.argv[i + 1] : undefined; };
const str = (v: unknown) => (typeof v === "string" ? v : "");

async function main() {
  const days = Math.min(365, Math.max(1, Number(arg("--days") ?? 90)));
  const apply = process.argv.includes("--apply");
  const db = new PrismaClient();
  try {
    const rows = await db.adsEvent.findMany({ where: { name: "email_replied", createdAt: { gte: new Date(Date.now() - days * 864e5) }, props: { path: ["source"], equals: "kly" } }, select: { id: true, props: true } });
    let flagged = 0, already = 0;
    for (const r of rows) {
      const p = (r.props ?? {}) as Record<string, unknown>;
      if (p.auto === true) { already++; continue; }
      const reason = str(p.kind) === "unsubscribe" ? null : automatedReason({ from: str(p.from) || null, subject: str(p.subject), text: str(p.text) || str(p.snippet) });
      if (!reason) continue;
      flagged++;
      console.log(`${apply ? "flag" : "would flag"} ${r.id} ${str(p.from)} | ${str(p.subject).slice(0, 60)} | ${reason}`);
      if (apply) await db.adsEvent.update({ where: { id: r.id }, data: { props: { ...p, auto: true, autoReason: `backfill: ${reason}` } as Prisma.InputJsonValue } });
    }
    console.log(`${rows.length} kly inbound rows in ${days}d: ${flagged} automated ${apply ? "flagged" : "(dry run)"}, ${already} already flagged, ${rows.length - flagged - already} from people.`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
