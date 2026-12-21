import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { checkAdmin } from "@/lib/ads/billing-auth";
import { prisma } from "@/lib/prisma";
import { recordAdminIntervention } from "@/lib/ops/qa/owner-intervention-server";

import { PILOT_SEND_FLAG } from "@/lib/owner-growth/contracts";
import { GIVEAWAY_EMAILS_FLAG } from "@/lib/ads/giveaway-config";
import { pilotReadyForAdmin } from "@/lib/owner-growth/site-question-server";

const ADS_FLAG_KEYS = ["ezmotion", "meta_publish", "lifecycle_email", "growth_weekly_review", "reels_first_approved", PILOT_SEND_FLAG, GIVEAWAY_EMAILS_FLAG] as const;
const Body = z.object({ key: z.enum(ADS_FLAG_KEYS), enabled: z.boolean() });

export async function POST(request: NextRequest) {
  const admin = await checkAdmin();
  if (!admin.ok) return admin.response;
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid flag" }, { status: 400 });
  const { key, enabled } = parsed.data;
  const write = { where: { key }, create: { key, enabled }, update: { enabled } };
  if (key === PILOT_SEND_FLAG && enabled) {
    if (!(await pilotReadyForAdmin().catch(() => false))) {
      return NextResponse.json({ error: "Verify the Komendly website setup and active owner rule first." }, { status: 409 });
    }
    const changed = await prisma.$transaction(async tx => {
      const last = await tx.adsEvent.findFirst({
        where: { name: { in: ["ops_emergency_stop", "ops_emergency_resume"] } },
        orderBy: { createdAt: "desc" }, select: { name: true },
      });
      if (last?.name === "ops_emergency_stop") return false;
      await tx.adsFeatureFlag.upsert(write);
      return true;
    }, { isolationLevel: "Serializable" });
    if (!changed) return NextResponse.json({ error: "Emergency stop is active." }, { status: 409 });
  } else {
    await prisma.adsFeatureFlag.upsert(write);
  }
  await recordAdminIntervention(enabled ? "flag_enable" : "flag_disable", `flag ${key} -> ${enabled ? "on" : "off"}`);
  return NextResponse.json({ ok: true });
}
