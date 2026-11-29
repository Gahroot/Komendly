// Public (no sign-up) step of /tools/animated-video-ad: checks the site, the daily cap and the Studio queue,
// logs free_tool_used and returns 2 sample videos + the Studio prompt. Queues nothing and calls no paid provider.
import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/ads/abuse";
import { trackAdsEvent } from "@/lib/ads/events";
import { freeToolsEnabled, hashIp } from "@/lib/growth/free-tools-server";
import { normalizeToolSite, pickToolSamples, STUDIO_TOOL_MESSAGES, STUDIO_TOOL_SLUG, studioToolPrompt, StudioToolInput, type StudioToolErrorCode } from "@/lib/studio/tool";
import { siteReadable, studioQueueBusy, studioToolCapState } from "@/lib/studio/tool-server";

export const dynamic = "force-dynamic";

const fail = (code: StudioToolErrorCode, status: number) => NextResponse.json({ error: STUDIO_TOOL_MESSAGES[code], code }, { status });

export async function POST(request: NextRequest) {
  try {
    const parsed = StudioToolInput.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return fail("invalid", 400);
    if (!(await freeToolsEnabled())) return fail("off", 503);
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
    if (!(await rateLimit(`studio_tool:${hashIp(ip)}`, 20, 3600))) return fail("rate_limited", 429);

    const { website, sentence } = parsed.data;
    let site: string | null = null;
    if (website) {
      site = normalizeToolSite(website);
      if (!site || !(await siteReadable(site))) return fail("site_unreadable", 422);
    }
    if ((await studioToolCapState()).full) return fail("cap_reached", 429);
    if (await studioQueueBusy()) return fail("busy", 503);

    await trackAdsEvent("free_tool_used", { props: { system: "free_tools", tool: STUDIO_TOOL_SLUG, hasSite: Boolean(site) } });
    return NextResponse.json({ prompt: studioToolPrompt({ sentence, site }), samples: pickToolSamples(sentence, site).map((e) => e.id) });
  } catch (error) {
    console.error("[studio-tool] check failed", error);
    return fail("internal", 500);
  }
}
