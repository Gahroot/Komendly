import { after, NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getUserByEmail } from "@/lib/auth";
import { rateLimit } from "@/lib/ads/abuse";
import { fingerprintFrom } from "@/lib/ads/run";
import { RESET_UNAVAILABLE_MESSAGE, resetSecret } from "@/lib/ads/password-reset";
import { sendPasswordResetEmail } from "@/lib/ads/password-reset-server";
import { adsErrorResponse, AdsHttpError } from "@/lib/ads/workspace";

const BodySchema = z.object({ email: z.string().trim().email().max(254) });

const PER_EMAIL = 5;
const PER_IP = 10;
const WINDOW_SECONDS = 3600;

/**
 * "Forgot password?": always the same answer, whether or not the email has an account, so nobody can use it to find
 * out who is a customer. The email goes out after the response (same speed either way). Limited per email and per IP.
 */
export async function POST(request: NextRequest) {
  try {
    // No signing secret: fail closed for everyone (this says nothing about any account).
    if (!resetSecret()) throw new AdsHttpError(503, "reset_unavailable", RESET_UNAVAILABLE_MESSAGE);
    const parsed = BodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AdsHttpError(400, "invalid_input", "Enter a valid email address.");
    const email = parsed.data.email.toLowerCase();
    const tooMany = new AdsHttpError(429, "rate_limited", "Too many requests. Please wait a few minutes and try again.");
    const ip = fingerprintFrom(request).ip ?? "unknown";
    if (!(await rateLimit(`ads-forgot-ip:${ip}`, PER_IP, WINDOW_SECONDS))) throw tooMany;
    if (!(await rateLimit(`ads-forgot:${email}`, PER_EMAIL, WINDOW_SECONDS))) throw tooMany;
    const user = await getUserByEmail(email);
    if (user) {
      const origin = request.nextUrl.origin;
      after(async () => {
        try {
          await sendPasswordResetEmail(user, origin);
        } catch (error) {
          console.error("[ads] password reset email failed", error instanceof Error ? error.message : "unknown error");
        }
      });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
