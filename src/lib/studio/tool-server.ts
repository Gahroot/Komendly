// Server side of /tools/animated-video-ad: daily cap count, Studio queue check, website reachability.
// Never queues a job itself: the Studio session starts after sign-up through /api/studio/sessions.
import { prisma } from "@/lib/prisma";
import { assertSafeTargetUrl } from "@/lib/ads/abuse";
import { startOfUtcDay } from "@/lib/growth/free-tools";
import { STUDIO_TURN_JOB_TYPE } from "./contracts";
import { STUDIO_TOOL_BUSY_QUEUE, STUDIO_TOOL_STARTER_ID, studioToolDailyCap } from "./tool";

/** Free Studio sessions opened from the tool page today (UTC) and the cap (env read here, at call time). */
export async function studioToolCapState(now: Date = new Date()): Promise<{ used: number; cap: number; full: boolean }> {
  const cap = studioToolDailyCap(process.env);
  const used = await prisma.studioSession.count({ where: { starterId: STUDIO_TOOL_STARTER_ID, freeVideo: true, createdAt: { gte: startOfUtcDay(now) } } });
  return { used, cap, full: used >= cap };
}

/** Studio queue backed up (many studio_turn jobs waiting). */
export async function studioQueueBusy(): Promise<boolean> {
  const queued = await prisma.adJob.count({ where: { type: STUDIO_TURN_JOB_TYPE, status: "queued" } });
  return queued >= STUDIO_TOOL_BUSY_QUEUE;
}

/**
 * Can we open the site? Safe-URL check on every hop (no private addresses), 3 redirects max, 6s timeout.
 * Bot walls (401/403/429) count as readable: the site exists and the Studio reads it with a real browser.
 */
export async function siteReadable(url: string): Promise<boolean> {
  let current = url;
  try {
    for (let hop = 0; hop < 4; hop++) {
      await assertSafeTargetUrl(current);
      const res = await fetch(current, { redirect: "manual", signal: AbortSignal.timeout(6000), headers: { "user-agent": "Mozilla/5.0 (compatible; KomendlyBot/1.0; +https://www.komendly.com)" } });
      await res.body?.cancel().catch(() => undefined);
      const loc = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && loc) {
        current = new URL(loc, current).href;
        continue;
      }
      return res.status < 400 || [401, 403, 429].includes(res.status);
    }
    return false;
  } catch {
    return false;
  }
}
