// Ozzy's ad check: {step} = drop-off beacon, {answers} = finished check (saved first, then the AI extras; null when the AI is slow or off).
import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/ads/abuse";
import { CheckAnswers, OZZY_CHECK_COOKIE, OZZY_CHECK_EVENTS } from "@/lib/ads/ozzy-check";
import { checkExtras, checkOpen, saveCheck } from "@/lib/ads/ozzy-check-server";
import { dailyCap } from "@/lib/growth/free-tools";
import { fingerprintFrom } from "@/lib/ads/run";
import { firstTouchFrom } from "@/lib/ads/giveaway-server";
import { BOT_UA } from "@/lib/ads/pricing-funnel";
import { ANON_ID_COOKIE } from "@/lib/analytics/experiments";
import { prisma } from "@/lib/prisma";

export const maxDuration = 30;

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { step?: unknown; answers?: unknown; key?: unknown } | null;
  const open = await checkOpen(body?.key);
  if (!open) return NextResponse.json({ error: "Not available." }, { status: 404 });
  const ip = fingerprintFrom(request).ip ?? "unknown";
  const anonId = request.cookies.get(ANON_ID_COOKIE)?.value;
  const meta = { anonId, firstTouch: firstTouchFrom((n) => request.cookies.get(n)?.value), ...(open === "preview" ? { preview: true } : {}) };

  if (typeof body?.step === "number") {
    const step = Math.trunc(body.step);
    if (step >= 1 && step <= 9 && !BOT_UA.test(request.headers.get("user-agent") ?? "") && (await rateLimit(`ozzy-check-step:${ip}`, 120, 3600))) {
      await prisma.adsEvent.create({ data: { name: OZZY_CHECK_EVENTS.step, props: { step, ...meta } as object } }).catch(() => null);
    }
    return new NextResponse(null, { status: 204 });
  }

  const parsed = CheckAnswers.safeParse(body?.answers);
  if (!parsed.success) return NextResponse.json({ error: "Please answer every question." }, { status: 400 });
  // Over the limit the visitor still sees their answer (the page works it out itself); we only skip saving and the AI.
  if (!(await rateLimit(`ozzy-check:${ip}`, 10, 3600))) return NextResponse.json({ id: null, extras: null });
  const aiAllowed = await rateLimit("ozzy-check:daily", dailyCap(process.env), 86_400);
  const [id, extras] = await Promise.all([
    saveCheck(parsed.data, meta).catch((error) => { console.error("[ozzy-check] could not save", error); return null; }),
    aiAllowed ? checkExtras(parsed.data) : Promise.resolve(null),
  ]);
  const res = NextResponse.json({ id, extras });
  if (id) res.cookies.set(OZZY_CHECK_COOKIE, id, { path: "/", httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 60 * 60 * 24 * 30 });
  return res;
}
