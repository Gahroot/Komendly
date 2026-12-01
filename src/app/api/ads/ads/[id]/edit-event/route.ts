import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/ads/abuse";
import { EditEventSchema } from "@/lib/ads/edit-events";
import { requireAdMember } from "@/lib/ads/edit-server";
import { trackAdsEvent } from "@/lib/ads/events";
import { adsErrorResponse } from "@/lib/ads/workspace";

/**
 * Funnel beacon from the Edit panel (members of the ad's workspace only). Records one AdsEvent per call. Always answers 204,
 * also when the body is not one of the known events or the hourly cap is reached: analytics must never show an error.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { user, workspace, ad } = await requireAdMember(id);
    const parsed = EditEventSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return new NextResponse(null, { status: 204 });
    if (!(await rateLimit(`edit_event:${workspace.id}`, 300, 3600))) return new NextResponse(null, { status: 204 });
    const { event, ...props } = parsed.data;
    await trackAdsEvent(event, { workspaceId: workspace.id, userId: user.id, runId: ad.runId, props: { adId: ad.id, ...props } });
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
