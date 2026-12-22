// Bot sign-ups (strangers' addresses registered by a script, Dec 2026). An account is spam when it has a "spam_account" AdsEvent
// AND has never done anything a person does. So a wrongly marked person who confirms their email or makes ads reappears by
// themselves. Nothing is deleted. Loose db, no Next imports: shared by the web admin and src/lib/exec (engine copies it).
/* eslint-disable @typescript-eslint/no-explicit-any */
export const SPAM_EVENT = "spam_account";

export async function loadSpamUserIds(db: any): Promise<string[]> {
  try {
    const rows: { name?: string; userId: string | null }[] = await db.adsEvent.findMany({ where: { name: SPAM_EVENT, userId: { not: null } }, select: { name: true, userId: true } });
    const ids = [...new Set(rows.filter((r) => r.name === SPAM_EVENT).map((r) => r.userId).filter((x): x is string => !!x))];
    if (!ids.length) return [];
    const [people, runs, buys] = await Promise.all([
      db.user.findMany({ where: { id: { in: ids }, emailVerifiedAt: { not: null } }, select: { id: true } }),
      db.adRun.findMany({ where: { userId: { in: ids } }, select: { userId: true } }),
      db.adsEvent.findMany({ where: { userId: { in: ids }, name: "purchased" }, select: { userId: true } }),
    ]);
    const real = new Set<string>([...people.map((p: any) => p.id), ...runs.map((r: any) => r.userId), ...buys.map((b: any) => b.userId)]);
    return ids.filter((id) => !real.has(id));
  } catch (error) {
    console.error("[spam-accounts] could not load; showing everyone", error);
    return [];
  }
}
