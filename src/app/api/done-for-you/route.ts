// Contact form on /done-for-you. Saves the request first (AdsEvent), then emails Nolan, so a mail outage never loses a client.
import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/ads/abuse";
import { sendAdsMail } from "@/lib/ads/mailer";
import { BOT_BLOCKED_MESSAGE, botDetected } from "@/lib/bot-check/server";
import { MANAGED_BUDGETS, MANAGED_REQUEST_EVENT } from "@/lib/managed/offer";
import { ManagedRequest } from "@/lib/managed/request";
import { prisma } from "@/lib/prisma";

const NOTIFY = "nolan@prestyj.com";
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export async function POST(request: NextRequest) {
  const parsed = ManagedRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Please check the form." }, { status: 400 });
  if (await botDetected(request, "done_for_you")) return NextResponse.json({ error: BOT_BLOCKED_MESSAGE }, { status: 403 });
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!(await rateLimit(`${MANAGED_REQUEST_EVENT}:${ip}`, 5, 3600))) return NextResponse.json({ error: "That's a lot of messages. Please try again in an hour." }, { status: 429 });
  const d = parsed.data;
  try {
    await prisma.adsEvent.create({ data: { name: MANAGED_REQUEST_EVENT, props: { ...d } } });
  } catch (error) {
    console.error("[done-for-you] could not save the request", error);
    return NextResponse.json({ error: "That didn't send. Please try again, or email nolan@komendly.com." }, { status: 500 });
  }
  const lines = [`Name: ${d.name}`, `Phone: ${d.phone}`, `Email: ${d.email}`, `Website: ${d.website}`, `Ad budget: ${MANAGED_BUDGETS.find((b) => b.value === d.budget)?.label ?? d.budget}`, `Wants: ${d.goal}`];
  await sendAdsMail({ to: NOTIFY, subject: `Done-for-you request: ${d.name.replace(/[\r\n]+/g, " ")}`, text: lines.join("\n"), html: lines.map((l) => `<p>${esc(l)}</p>`).join("") })
    .catch((error) => console.error("[done-for-you] saved, but the email failed", error));
  return NextResponse.json({ ok: true });
}
