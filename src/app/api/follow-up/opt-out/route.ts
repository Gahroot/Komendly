// Public, signed one-click opt-out for buyers who received an Ozzy follow-up on behalf of a merchant.
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { LIVE, optOutId, verifyOptOut } from "@/lib/follow-up/live";

export const dynamic = "force-dynamic";

async function optOut(token: string | null) {
  const v = token ? verifyOptOut(token, process.env.LIFECYCLE_EMAIL_SECRET ?? "") : null;
  if (!v) return false;
  const ws = await prisma.adsWorkspace.findUnique({ where: { id: v.workspaceId }, select: { id: true } });
  if (!ws) return false;
  await prisma.adsEvent.createMany({ data: [{ id: optOutId(v.workspaceId, v.customerRef), name: LIVE.OPT_OUT, workspaceId: v.workspaceId, props: { customerRef: v.customerRef, at: Date.now() } }], skipDuplicates: true });
  return true;
}
const page = (ok: boolean) => new NextResponse(`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${ok ? "Unsubscribed" : "Link expired"}</title></head><body style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;max-width:520px;margin:15vh auto;padding:0 24px;color:#1a1530"><h1 style="font-size:22px">${ok ? "You're unsubscribed" : "This link didn't work"}</h1><p style="font-size:16px;line-height:1.6">${ok ? "You won't get any more follow-up emails from this store through Komendly." : "Reply to the email you received and ask the store to stop emailing you."}</p></body></html>`, { status: ok ? 200 : 400, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });

export async function GET(req: NextRequest) { return page(await optOut(req.nextUrl.searchParams.get("t"))); }
// RFC 8058 one-click (List-Unsubscribe-Post).
export async function POST(req: NextRequest) { return (await optOut(req.nextUrl.searchParams.get("t"))) ? new NextResponse(null, { status: 200 }) : new NextResponse(null, { status: 400 }); }
