// Invisible bot check (Vercel BotID, basic) for sign-up and checkout. Added 22 Dec 2026: a bot was registering strangers' email
// addresses, so we emailed people who never signed up. Fails OPEN: an outage of the check never blocks a customer.
// Off switch, no deploy: AdsFeatureFlag key "sys_bot_check" with enabled=false (no row = on).
import { checkBotId } from "botid/server";
import { prisma } from "@/lib/prisma";

export const BOT_CHECK_FLAG = "sys_bot_check";
export const BOT_BLOCKED_EVENT = "bot_blocked";
export const BOT_BLOCKED_MESSAGE = "We couldn't confirm this came from a person. Please refresh the page and try again.";

/** `userId` (checkout): someone who confirmed their email is a proven person and is never stopped from paying. */
export async function botDetected(request: Request, where: "signup" | "checkout" | "done_for_you" | "ozzy_check", userId?: string): Promise<boolean> {
  try {
    if (!(await checkBotId()).isBot) return false;
    const flag = await prisma.adsFeatureFlag.findUnique({ where: { key: BOT_CHECK_FLAG }, select: { enabled: true } }).catch(() => null);
    if (flag?.enabled === false) return false;
    if (userId && (await prisma.user.findUnique({ where: { id: userId }, select: { emailVerifiedAt: true } }))?.emailVerifiedAt) return false;
    // Direct write, not trackAdsEvent: a blocked bot must not reach Meta's pixel. No email is stored (it is a stranger's).
    await prisma.adsEvent.create({ data: { name: BOT_BLOCKED_EVENT, props: { where, ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null, ua: request.headers.get("user-agent")?.slice(0, 200) ?? null } } }).catch(() => null);
    return true;
  } catch (error) {
    console.error("[bot-check] failed open", error);
    return false;
  }
}
