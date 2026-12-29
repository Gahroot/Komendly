// "Send me the plan": saves the email + website against the finished check, mails the copy they asked for.
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { rateLimit } from "@/lib/ads/abuse";
import { checkOpen, loadCheck, saveCheckLead } from "@/lib/ads/ozzy-check-server";
import { fingerprintFrom } from "@/lib/ads/run";
import { firstTouchFrom } from "@/lib/ads/giveaway-server";
import { normalizePageUrl } from "@/lib/ads/url-submit";
import { BOT_BLOCKED_MESSAGE, botDetected } from "@/lib/bot-check/server";

const Body = z.object({ id: z.string(), email: z.string().trim().toLowerCase().email().max(254), website: z.string().trim().max(300).default(""), key: z.string().optional() });

export async function POST(request: NextRequest) {
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "That email doesn't look right. Check it and try again." }, { status: 400 });
  const { id, email, website, key } = parsed.data;
  if (!(await checkOpen(key))) return NextResponse.json({ error: "Not available." }, { status: 404 });
  const ip = fingerprintFrom(request).ip ?? "unknown";
  if (!(await rateLimit(`ozzy-check-lead:${ip}`, 5, 3600))) return NextResponse.json({ error: "That's a lot of tries. Please wait an hour and try again." }, { status: 429 });
  if (await botDetected(request, "ozzy_check")) return NextResponse.json({ error: BOT_BLOCKED_MESSAGE }, { status: 403 });
  const check = await loadCheck(id);
  if (!check) return NextResponse.json({ error: "We lost your answers. Please run the check again." }, { status: 404 });
  if (!(await rateLimit(`ozzy-check-lead:${email}`, 3, 86_400))) return NextResponse.json({ error: "That's a lot of tries. Please wait an hour and try again." }, { status: 429 });
  try {
    await saveCheckLead(check, { email, website: normalizePageUrl(website) ?? "" }, { firstTouch: firstTouchFrom((n) => request.cookies.get(n)?.value) });
  } catch (error) {
    console.error("[ozzy-check] could not save the lead", error);
    return NextResponse.json({ error: "That didn't send. Please try again." }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
