import { NextResponse } from "next/server";
import { z } from "zod";
import { rateLimit } from "@/lib/ads/abuse";
import { saveAlertsPref } from "@/lib/ads/running/feed-server";
import { requireTeamAccess } from "@/lib/ads/team/server";
import { AdsHttpError, adsErrorResponse } from "@/lib/ads/workspace";

export const dynamic = "force-dynamic";

const Body = z.object({ mode: z.enum(["email", "off"]) });

/** Saves "email me" or "not now". Only the choice is stored: no email is sent (alerts sending is off until Komendly switches it on). */
export async function PUT(request: Request) {
  try {
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AdsHttpError(400, "invalid", "Choose Email me or Not now.");
    const a = await requireTeamAccess({ human: true });
    if (!(await rateLimit(`running_alerts:${a.workspace.id}`, 30, 3600))) throw new AdsHttpError(429, "rate_limited", "Too many changes. Try again in a while.");
    await saveAlertsPref({ userId: a.user.id, workspace: a.workspace, role: a.role }, parsed.data.mode);
    return NextResponse.json({ ok: true, mode: parsed.data.mode });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
