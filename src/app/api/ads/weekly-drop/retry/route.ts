import { NextResponse } from "next/server";
import { isAdDepartment } from "@/lib/ads/weekly-drop";
import { requestWeeklyRetry } from "@/lib/ads/weekly-drop-server";
import { AdsHttpError, adsErrorResponse, getOrCreateWorkspace, requireUser } from "@/lib/ads/workspace";

const REFUSED: Record<string, { status: number; error: string }> = {
  already_tried: { status: 429, error: "You've already tried again this week. Write to nolan@komendly.com and we'll look into it." },
  in_progress: { status: 409, error: "Ozzy is still making this week's ads." },
  has_ads: { status: 409, error: "This week's ads are ready." },
};

/** "Try again" on a failed Weekly Drop (0 ready ads): once per week. The engine starts the new run within about 10 minutes. */
export async function POST() {
  try {
    const user = await requireUser();
    const ws = await getOrCreateWorkspace(user);
    if (!isAdDepartment(ws)) throw new AdsHttpError(403, "not_eligible", "Weekly Drops come with Ozzy Ad Department.");
    const r = await requestWeeklyRetry(ws.id, user.id);
    if (r.ok) return NextResponse.json({ ok: true });
    const refused = REFUSED[r.reason] ?? { status: 409, error: "There's no failed drop this week to try again." };
    return NextResponse.json({ error: refused.error, code: r.reason }, { status: refused.status });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
