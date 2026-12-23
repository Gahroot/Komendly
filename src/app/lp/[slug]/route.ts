// A done-for-you client's landing page (their brand, not ours). ?preview=1 shows an admin the newest saved version.
import { getAdminUser } from "@/lib/ads/billing-auth";
import { renderClientPage } from "@/lib/client-pages/render";
import { livePage, newestPage } from "@/lib/client-pages/server";

export const dynamic = "force-dynamic";
const html = (body: string, status = 200) => new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", "x-robots-tag": "noindex", "cache-control": "private, no-store" } });

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (new URL(request.url).searchParams.get("preview") === "1" && (await getAdminUser())) {
    const s = await newestPage(slug);
    if (s) return html(renderClientPage(s.page, { preview: true }));
  }
  const page = await livePage(slug);
  return page ? html(renderClientPage(page)) : html('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Page not found</title><p style="font:1.2rem system-ui;padding:2rem">This page is not available.</p>', 404);
}
