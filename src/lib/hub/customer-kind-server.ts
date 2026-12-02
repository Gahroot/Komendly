// Server side of the ads-vs-testimonial rule (customer-kind.ts has the rule and its comment). Looks up the one fact the
// account row can't tell (has this person made a testimonial video?) only when everything else says "ads only", so
// people with testimonials never pay for the extra lookups.
import { cache } from "react";
import { redirect } from "next/navigation";
import type { AdsWorkspace, User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getOrCreateWorkspace } from "@/lib/ads/workspace";
import { ADS_HOME, customerKind, isAdsOnly, type CustomerKind } from "./customer-kind";
import { isPaidOzzyPlan } from "./summary";

/** Same answer for the layout and the page of one request: one pair of tiny lookups. */
const madeTestimonialVideos = cache(async (userId: string): Promise<boolean> => {
  const [a, b] = await Promise.all([
    prisma.generatedVideo.findFirst({ where: { userId }, select: { id: true } }),
    prisma.falCompositeVideo.findFirst({ where: { userId }, select: { id: true } }),
  ]);
  return Boolean(a || b);
});

/** Any connected agent (API key or connected app) the person may still want to manage on /dashboard/api. */
const hasAgentAccess = cache(async (userId: string): Promise<boolean> => {
  const [key, grant] = await Promise.all([
    prisma.agentApiKey.findFirst({ where: { userId, revokedAt: null }, select: { id: true } }),
    prisma.oAuthGrant.findFirst({ where: { userId, revokedAt: null }, select: { id: true } }),
  ]);
  return Boolean(key || grant);
});

/** The kind for this person. A failed lookup is "unknown" (the old pages stay: never lock anyone out). */
export async function getCustomerKind(user: User, ws: AdsWorkspace | null): Promise<CustomerKind> {
  try {
    const facts = { hasAdsWorkspace: Boolean(ws), user, paidOzzyPlan: ws ? isPaidOzzyPlan(ws) : false, madeTestimonialVideos: false };
    const first = customerKind(facts);
    if (first !== "ads") return first;
    return customerKind({ ...facts, madeTestimonialVideos: await madeTestimonialVideos(user.id) });
  } catch {
    return "unknown";
  }
}

/**
 * Call from the layout of a video-only page: an ads-only customer goes to their ads instead of an empty video screen.
 * `keepIfAgentConnected` (the /dashboard/api page): someone with a connected agent keeps the page to manage it.
 * Signed-out visitors and everyone unsure fall through to the page, which has its own sign-in handling.
 */
export async function redirectAdsCustomersToAds(opts: { keepIfAgentConnected?: boolean; to?: string } = {}): Promise<void> {
  let away = false;
  try {
    const user = await getCurrentUser();
    if (!user) return;
    const kind = await getCustomerKind(user, await getOrCreateWorkspace(user));
    away = isAdsOnly(kind) && !(opts.keepIfAgentConnected && (await hasAgentAccess(user.id)));
  } catch {
    away = false;
  }
  if (away) redirect(opts.to ?? ADS_HOME);
}
