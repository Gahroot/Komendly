import { NextResponse } from "next/server";
import { z } from "zod";
import { checkAdmin } from "@/lib/ads/billing-auth";
import { ClientPage, videoEmbed } from "@/lib/client-pages/contract";
import { generateClientPage } from "@/lib/client-pages/generate";
import { freeSlug, newestPage, savePage } from "@/lib/client-pages/server";
import { PreviewError } from "@/lib/growth/organic/brand-preview-server";

export const maxDuration = 150;

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), url: z.string().trim().min(4, "Add their website.").max(500), leadEmail: z.string().trim().email("Add the client's email."), note: z.string().trim().max(1000).default("") }),
  z.object({ action: z.literal("save"), page: ClientPage }),
  z.object({ action: z.literal("publish"), page: ClientPage, approved: z.literal(true, { message: "Tick the box once the client has approved the page." }) }),
  z.object({ action: z.literal("take_down"), slug: z.string().max(60) }),
]);

export async function POST(request: Request) {
  const admin = await checkAdmin();
  if (!admin.ok) return admin.response;
  const parsed = Body.safeParse(await request.json().catch(() => null));
  const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
  if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Please check the form.");
  const b = parsed.data;
  try {
    if (b.action === "create") {
      const { page, usedAi } = await generateClientPage(b.url, b.leadEmail, b.note);
      page.slug = await freeSlug(page.slug);
      await savePage(page, "draft");
      return NextResponse.json({ ok: true, slug: page.slug, usedAi });
    }
    if (b.action === "take_down") {
      const s = await newestPage(b.slug);
      if (!s) return bad("Page not found.", 404);
      await savePage(s.page, "off");
      return NextResponse.json({ ok: true });
    }
    if (b.page.videoUrl && !videoEmbed(b.page.videoUrl)) return bad("Use a YouTube, Vimeo or .mp4 link for the video.");
    if (!(await newestPage(b.page.slug))) return bad("Page not found.", 404);
    await savePage(b.page, b.action === "publish" ? "live" : "draft");
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof PreviewError) return bad(error.message);
    console.error("[admin/client-pages]", error);
    return bad("That didn't work. Please try again.", 500);
  }
}
