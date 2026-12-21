import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createSession, getUserByEmail, setSessionCookie, verifyPassword } from "@/lib/auth";
import { rateLimit } from "@/lib/ads/abuse";
import { adsErrorResponse, AdsHttpError, getOrCreateWorkspace } from "@/lib/ads/workspace";
import { GIVEAWAY_COOKIE } from "@/lib/ads/giveaway-config";
import { claimGiveawayEntryFromCookie } from "@/lib/ads/giveaway-server";

const BodySchema = z.object({ email: z.string().trim().email().max(254), password: z.string().min(1).max(200) });

/** /ads sign-in: unlike /api/auth/login it doesn't require a video plan. */
export async function POST(request: NextRequest) {
  try {
    const parsed = BodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AdsHttpError(400, "invalid_input", "Enter your email and password.");
    if (!(await rateLimit(`ads-login:${parsed.data.email.toLowerCase()}`, 10, 600))) {
      throw new AdsHttpError(429, "rate_limited", "Too many attempts. Try again in a few minutes.");
    }
    const user = await getUserByEmail(parsed.data.email);
    if (!user || !(await verifyPassword(parsed.data.password, user.passwordHash))) {
      throw new AdsHttpError(401, "invalid_credentials", "Wrong email or password.");
    }
    // Giveaway (/giveaway form set kmd_gw, then "Sign in" instead of sign-up): record the entry. Never blocks signing in.
    if (request.cookies.get(GIVEAWAY_COOKIE)?.value) await getOrCreateWorkspace(user).then((ws) => claimGiveawayEntryFromCookie(user, ws, (n) => request.cookies.get(n)?.value, "login")).catch(() => null);
    await setSessionCookie(await createSession(user.id));
    return NextResponse.json({ ok: true });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
