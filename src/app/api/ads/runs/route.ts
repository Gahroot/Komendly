import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { DEVICE_COOKIE, fingerprintFrom } from "@/lib/ads/run";
import { startRun, StartRunSchema } from "@/lib/ads/run-start";
import { pickRunThumbs, RUN_THUMBS_RUNS } from "@/lib/ads/run-thumbs";
import type { RunSummary } from "@/lib/ads/run-types";
import { isWeeklyRun, weeklyDropTitle } from "@/lib/ads/weekly-drop";
import { adsErrorResponse, AdsHttpError, getOrCreateWorkspace, requireUser } from "@/lib/ads/workspace";
import { TRADE_COOKIE } from "@/lib/ads/trade";
import { tagWorkspaceTrade } from "@/lib/ads/trade-server";

/** `?thumbs=1` (the home screen) adds up to 3 preview URLs per pack: one extra query for the newest packs, none per pack. */
export async function GET(request: Request) {
  try {
    const user = await requireUser();
    const workspace = await getOrCreateWorkspace(user);
    const runs = await prisma.adRun.findMany({
      where: { workspaceId: workspace.id, kind: { notIn: ["gift", "nurture"] } }, // gift packs live on /ads/gifts; nurture runs (monthly locked fresh ad) only via their email link
      orderBy: { createdAt: "desc" },
      take: 20,
      include: { ads: { select: { status: true } } },
    });
    const wantThumbs = new URL(request.url).searchParams.get("thumbs") === "1";
    const thumbRunIds = wantThumbs ? runs.slice(0, RUN_THUMBS_RUNS).map((r) => r.id) : [];
    const thumbs = thumbRunIds.length
      ? pickRunThumbs(await prisma.ad.findMany({
        where: { runId: { in: thumbRunIds }, status: "ready", kind: "static" },
        orderBy: { index: "asc" },
        select: { runId: true, index: true, visualBrief: true, assets: { orderBy: { createdAt: "asc" }, select: { id: true, ratio: true, mime: true } } },
      }))
      : new Map<string, string[]>();
    const items: RunSummary[] = runs.map((r) => ({
      id: r.id,
      url: r.url,
      status: r.status,
      isTrial: r.isTrial,
      createdAt: r.createdAt.toISOString(),
      readyCount: r.ads.filter((a) => a.status === "ready").length,
      totalCount: r.staticCount + r.motionCount,
      ...(isWeeklyRun(r) ? { title: weeklyDropTitle(r.createdAt) } : {}),
      ...(wantThumbs ? { thumbs: thumbs.get(r.id) ?? [] } : {}),
    }));
    return NextResponse.json({ runs: items });
  } catch (error) {
    return adsErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireUser();
    const parsed = StartRunSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AdsHttpError(400, "invalid_input", "Enter a valid website URL.");
    const workspace = await getOrCreateWorkspace(user);
    const result = await startRun(parsed.data, { user, workspace, fp: fingerprintFrom(request) });
    // Signed-in owner who came in through a trade page (kmd_trade): tag the workspace once. Never throws.
    const tradeCookie = request.cookies.get(TRADE_COOKIE)?.value;
    if (tradeCookie) await tagWorkspaceTrade(workspace.id, tradeCookie, { userId: user.id, via: "run_start" });
    const response = NextResponse.json(result, { status: result.resumed ? 200 : 201 });
    if (!request.cookies.get(DEVICE_COOKIE)) {
      response.cookies.set(DEVICE_COOKIE, crypto.randomUUID(), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 365 });
    }
    return response;
  } catch (error) {
    return adsErrorResponse(error);
  }
}
