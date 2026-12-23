import { NextResponse } from "next/server";
import { z } from "zod";
import { openWorkspace } from "@/lib/ads/client-workspaces-server";
import { AdsHttpError, adsErrorResponse, requireUser } from "@/lib/ads/workspace";

/** Pick the client to work in (this browser). */
export async function POST(request: Request) {
  try {
    const user = await requireUser();
    if (request.headers.get("sec-fetch-site") === "cross-site") throw new AdsHttpError(403, "cross_site", "Not allowed.");
    const p = z.object({ id: z.string().min(1).max(60) }).safeParse(await request.json().catch(() => null));
    if (!p.success) throw new AdsHttpError(400, "invalid", "Pick a client.");
    await openWorkspace(user, p.data.id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
