import { NextResponse } from "next/server";
import { z } from "zod";
import { rateLimit } from "@/lib/ads/abuse";
import { saveLimit } from "@/lib/ads/running/server";
import { requireTeamAccess } from "@/lib/ads/team/server";
import { AdsHttpError, adsErrorResponse } from "@/lib/ads/workspace";

export const dynamic = "force-dynamic";

const Body = z.object({ limit: z.union([z.number(), z.string()]), restartNextMonth: z.boolean().default(true), currency: z.string().length(3).optional() });

/** Set the monthly spend limit (whole dollars). A signed-in person only: it is the owner's authorization for ad spend. */
export async function PUT(request: Request) {
  try {
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AdsHttpError(400, "invalid", "Type the most you want to spend in a month.");
    const a = await requireTeamAccess({ human: true });
    if (!(await rateLimit(`running_limit:${a.workspace.id}`, 20, 3600))) throw new AdsHttpError(429, "rate_limited", "Too many changes. Try again in a while.");
    const r = await saveLimit({ userId: a.user.id, workspace: a.workspace, role: a.role }, { major: parsed.data.limit, restartNextMonth: parsed.data.restartNextMonth, currency: parsed.data.currency?.toUpperCase() });
    return NextResponse.json({ ok: true, ...r });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
