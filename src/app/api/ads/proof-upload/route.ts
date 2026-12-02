// A short phone video straight to storage: hands back a one-time upload address (the file never passes through this
// server, so a normal phone clip is fine). Needs the cookie set by the check-in tap.
import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { rateLimit } from "@/lib/ads/abuse";
import { presignPut } from "@/lib/ads/storage";
import { proofPerson } from "@/lib/ads/proof-loop-server";
import { PROOF_VIDEO, videoExtension } from "@/lib/ads/proof-loop";
import { userIdFromCookie } from "@/lib/ads/proof-http";

export const dynamic = "force-dynamic";

const Body = z.object({ bytes: z.number().int().positive(), type: z.string().max(60) });

export async function POST(request: NextRequest) {
  const userId = userIdFromCookie(request);
  const person = userId ? await proofPerson(userId) : null;
  if (!person) return NextResponse.json({ error: "expired", message: "This link has expired. Reply to my email and I'll sort it out." }, { status: 401 });
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "invalid", message: "Something went wrong with the video. Please try again." }, { status: 400 });
  const { bytes, type } = body.data;
  if (!PROOF_VIDEO.types.includes(type)) return NextResponse.json({ error: "type", message: "Please send a normal phone video (MP4 or MOV)." }, { status: 400 });
  if (bytes > PROOF_VIDEO.maxBytes) return NextResponse.json({ error: "size", message: "That video is too big. Try a shorter one, around 20 seconds." }, { status: 400 });
  if (!(await rateLimit(`proof-upload:${person.workspaceId}`, 5, 24 * 3600))) return NextResponse.json({ error: "limit", message: "That's enough tries for today. Please come back tomorrow." }, { status: 429 });
  const key = `proof/${person.workspaceId}/${randomBytes(12).toString("hex")}.${videoExtension(type)}`;
  const url = await presignPut(key, { contentType: type, contentLength: bytes });
  return NextResponse.json({ url, key });
}
