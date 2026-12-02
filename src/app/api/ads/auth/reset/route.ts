import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createSession, setSessionCookie } from "@/lib/auth";
import { rateLimit } from "@/lib/ads/abuse";
import { fingerprintFrom } from "@/lib/ads/run";
import { passwordProblem, passwordSchema } from "@/lib/ads/password-rules";
import { RESET_COOKIE, RESET_LINK_DEAD_MESSAGE, RESET_UNAVAILABLE_MESSAGE, ResetUnavailableError, resetSecret } from "@/lib/ads/password-reset";
import { completePasswordReset } from "@/lib/ads/password-reset-server";
import { adsErrorResponse, AdsHttpError } from "@/lib/ads/workspace";

// The token normally comes from the HttpOnly cookie set by /api/ads/auth/reset-link; a body token is still accepted.
const BodySchema = z.object({ token: z.string().max(1000).optional(), password: z.string().max(1000) });

const RESETS_PER_IP = 20;

/** Set a new password from an emailed link, then sign the person in. The link works once and for one hour. */
export async function POST(request: NextRequest) {
  try {
    if (!resetSecret()) throw new AdsHttpError(503, "reset_unavailable", RESET_UNAVAILABLE_MESSAGE);
    const ip = fingerprintFrom(request).ip ?? "unknown";
    if (!(await rateLimit(`ads-reset-ip:${ip}`, RESETS_PER_IP, 600))) {
      throw new AdsHttpError(429, "rate_limited", "Too many tries. Please wait a few minutes and try again.");
    }
    const parsed = BodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AdsHttpError(400, "invalid_token", RESET_LINK_DEAD_MESSAGE);
    // The same rule as sign-up (passwordSchema), checked first so a weak password is told its problem in plain words.
    if (!passwordSchema.safeParse(parsed.data.password).success) {
      throw new AdsHttpError(400, "weak_password", passwordProblem(parsed.data.password) ?? "Choose a different password.");
    }
    const token = parsed.data.token || request.cookies.get(RESET_COOKIE)?.value || "";
    if (!token) throw new AdsHttpError(400, "invalid_token", RESET_LINK_DEAD_MESSAGE);
    const result = await completePasswordReset(token, parsed.data.password);
    if (result.status === "expired") throw new AdsHttpError(410, "expired_token", RESET_LINK_DEAD_MESSAGE);
    if (result.status !== "ok") throw new AdsHttpError(400, "invalid_token", RESET_LINK_DEAD_MESSAGE);
    await setSessionCookie(await createSession(result.userId));
    const res = NextResponse.json({ ok: true });
    res.cookies.set(RESET_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 }); // single use: the cookie goes too
    return res;
  } catch (error) {
    if (error instanceof ResetUnavailableError) return adsErrorResponse(new AdsHttpError(503, "reset_unavailable", RESET_UNAVAILABLE_MESSAGE));
    return adsErrorResponse(error);
  }
}
