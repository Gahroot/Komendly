// A visitor's request on a client's landing page: saved first, then emailed to the client and to Nolan, so a mail outage loses nothing.
import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/ads/abuse";
import { sendAdsMail } from "@/lib/ads/mailer";
import { ClientPageLead, LEAD_EVENT } from "@/lib/client-pages/contract";
import { esc } from "@/lib/client-pages/render";
import { livePage } from "@/lib/client-pages/server";
import { prisma } from "@/lib/prisma";

const NOTIFY = "nolan@prestyj.com";

export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const parsed = ClientPageLead.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Please check the form." }, { status: 400 });
  const { company, ...lead } = parsed.data;
  if (company) return NextResponse.json({ ok: true }); // a bot filled the hidden box
  const { slug } = await params;
  const ip = request.headers.get("x-real-ip")?.trim() || request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "unknown";
  if (!(await rateLimit(`${LEAD_EVENT}:${slug}:${ip}`, 5, 3600))) return NextResponse.json({ error: "That's a lot of messages. Please try again in an hour." }, { status: 429 });
  const page = await livePage(slug);
  if (!page) return NextResponse.json({ error: "This page is no longer available." }, { status: 404 });
  try {
    await prisma.adsEvent.create({ data: { name: LEAD_EVENT, props: { slug, ...lead } } });
  } catch (error) {
    console.error("[client-page] could not save a lead", error);
    return NextResponse.json({ error: "That did not send. Please try again." }, { status: 500 });
  }
  const lines = [`Name: ${lead.name}`, `Phone: ${lead.phone}`, `Email: ${lead.email}`, ...(lead.note ? [`Note: ${lead.note}`] : [])];
  const mail = { subject: `New lead for ${page.name}: ${lead.name}`.replace(/[\r\n]+/g, " "), text: lines.join("\n"), html: lines.map((l) => `<p>${esc(l)}</p>`).join(""), replyTo: lead.email };
  const sent = await Promise.allSettled([...new Set([page.leadEmail, NOTIFY])].map((to) => sendAdsMail({ to, ...mail })));
  for (const s of sent) if (s.status === "rejected") console.error("[client-page] lead saved, but an email failed", s.reason);
  return NextResponse.json({ ok: true });
}
