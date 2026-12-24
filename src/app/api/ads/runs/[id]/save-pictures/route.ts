import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { exportableAssets, isReplacedAd } from "@/lib/ads/bonus-access";
import { isBonusUnlocked, trialLockedIdsForRun } from "@/lib/ads/bonus-unlock";
import { assertCanDownload } from "@/lib/ads/download-gate-server";
import { trackAdsEvent } from "@/lib/ads/events";
import { saveItems } from "@/lib/ads/save-pack";
import { adsErrorResponse, AdsHttpError, requireWorkspaceMember } from "@/lib/ads/workspace";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** The pack's pictures for the phone "Save your ads" screen. Same gate as the ZIP, without loadRunView side effects. */
export async function GET(_request: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const { user, workspace } = await requireWorkspaceMember({ runId: id });
    const run = await prisma.adRun.findFirst({
      where: { id, workspaceId: workspace.id },
      select: {
        id: true,
        isTrial: true,
        ads: {
          where: { status: "ready" },
          orderBy: { index: "asc" },
          select: { id: true, index: true, status: true, headline: true, qcReport: true, visualBrief: true, assets: { select: { id: true, ratio: true, mime: true, width: true, height: true } } },
        },
      },
    });
    if (!run) throw new AdsHttpError(404, "not_found", "We couldn't find these ads.");
    assertCanDownload(user, workspace, run);
    const unlocked = await isBonusUnlocked(workspace);
    const locked = await trialLockedIdsForRun(run.id, unlocked);
    const ads = run.ads
      .filter((a) => !isReplacedAd(a.qcReport) && !locked.has(a.id))
      .map((a) => ({
        id: a.id,
        index: a.index,
        status: a.status,
        headline: a.headline,
        locked: false,
        pick: false,
        assets: exportableAssets(a, unlocked),
      }));
    return NextResponse.json({ items: saveItems({ ads } as Parameters<typeof saveItems>[0]) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return adsErrorResponse(error);
  }
}

const Body = z.object({
  event: z.enum(["opened", "saved"]),
  /** share = the phone's own save sheet finished; said_so = they told us after press-and-hold. */
  method: z.enum(["share", "said_so"]).optional(),
  canShare: z.boolean().optional(),
  files: z.number().int().min(0).max(200).optional(),
}).strict();
const MAX_PER_DAY = 40;

/** Did the save work, and how? Counts as a download only once the pictures were saved. */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const { id } = await params;
    const { user, workspace } = await requireWorkspaceMember({ runId: id });
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AdsHttpError(400, "invalid_input", "Invalid request");
    const { event, ...rest } = parsed.data;
    const name = event === "saved" ? "export_downloaded" as const : "save_screen_opened" as const;
    const today = await prisma.adsEvent.count({ where: { runId: id, name, createdAt: { gte: new Date(Date.now() - 86_400_000) } } });
    if (today < MAX_PER_DAY) await trackAdsEvent(name, { workspaceId: workspace.id, userId: user.id, runId: id, props: { ...(event === "saved" ? { kind: "phone" } : {}), ...rest } });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
