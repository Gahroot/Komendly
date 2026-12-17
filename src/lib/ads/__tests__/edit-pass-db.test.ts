// Risk check against the real (dev) database: a 0-credit `topup` row (the pass) and a 0-credit `refund` row (its void) are
// legal ledger rows (no CHECK, enum values exist), leave the balance and the ledger sum alone, are idempotent per ref, and
// canEditAds reads them back. Same DB the credits.test.ts suite uses.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { getBalance, grantEditorPass, grantTopup, voidEditorPass } from "../credits";
import { canEditAds } from "../edit-access";
import { EDITOR_PASS_REFUNDED_NOTE } from "../billing-config";
import { EDIT_PASS_NOTE } from "../edit-contract";

const tag = `vitest-editpass-${Date.now()}`;
const hasDb = Boolean(process.env.DATABASE_URL);
let wsId = "";
let userId = "";

beforeAll(async () => {
  if (!hasDb) return;
  const user = await prisma.user.create({ data: { email: `${tag}@test.komendly.dev`, passwordHash: "x" } });
  userId = user.id;
  wsId = (await prisma.adsWorkspace.create({ data: { name: tag, ownerId: user.id } })).id;
});
afterAll(async () => {
  if (!hasDb) return;
  await prisma.adsWorkspace.deleteMany({ where: { id: wsId } });
  await prisma.user.deleteMany({ where: { id: userId } });
  await prisma.$disconnect();
});

describe.skipIf(!hasDb)("editor pass ledger rows (dev DB)", () => {
  it("a free workspace can't edit; the pass is one 0-credit topup row, replays write nothing, credits and ledger sum stay put", async () => {
    await grantTopup(wsId, `${tag}:pack`, 25); // real credits to prove they are untouched
    expect(await canEditAds(wsId)).toEqual({ allowed: false, reason: "none" });
    const first = await grantEditorPass(wsId, `checkout:${tag}_1`);
    const replay = await grantEditorPass(wsId, `checkout:${tag}_1`);
    expect(first.applied).toBe(true);
    expect(replay.applied).toBe(false);
    expect(await getBalance(wsId)).toBe(25);
    const rows = await prisma.creditLedger.findMany({ where: { workspaceId: wsId, note: EDIT_PASS_NOTE } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ reason: "topup", delta: 0, balanceAfter: 25 });
    expect((await prisma.creditLedger.aggregate({ where: { workspaceId: wsId }, _sum: { delta: true } }))._sum.delta).toBe(25);
    expect(await canEditAds(wsId)).toEqual({ allowed: true, reason: "pass" });
  });

  it("a refund writes one 0-credit 'refund' row (idempotent per refund key) and editing ends", async () => {
    await new Promise((r) => setTimeout(r, 15)); // the void must be newer than the purchase row
    const v = await voidEditorPass(wsId, `${tag}:re_1`, new Date());
    await voidEditorPass(wsId, `${tag}:re_1`, new Date());
    expect(v.applied).toBe(true);
    expect(await prisma.creditLedger.count({ where: { workspaceId: wsId, note: EDITOR_PASS_REFUNDED_NOTE } })).toBe(1);
    expect(await prisma.creditLedger.findFirst({ where: { workspaceId: wsId, note: EDITOR_PASS_REFUNDED_NOTE } })).toMatchObject({ reason: "refund", delta: 0 });
    expect(await getBalance(wsId)).toBe(25);
    expect(await canEditAds(wsId)).toEqual({ allowed: false, reason: "none" });
  });

  it("a plan grants editing without any ledger row, and canceling it takes it away", async () => {
    await prisma.adsWorkspace.update({ where: { id: wsId }, data: { adsPlan: "ad_department", subscriptionStatus: "active" } });
    expect(await canEditAds(wsId)).toEqual({ allowed: true, reason: "subscription" });
    await prisma.adsWorkspace.update({ where: { id: wsId }, data: { subscriptionStatus: "canceled" } });
    expect(await canEditAds(wsId)).toEqual({ allowed: false, reason: "none" });
  });
});
