import { NextRequest, NextResponse } from "next/server";
import { readResetToken, RESET_COOKIE, RESET_TTL_SECONDS } from "@/lib/ads/password-reset";

/**
 * Where the emailed "Choose a new password" link lands. It does not trust or check the token (the reset page and the reset route
 * do, against the database): it only moves it out of the address bar into a short-lived HttpOnly cookie and redirects to the clean
 * page, so the token never reaches the analytics scripts that read page URLs. A link with no usable token still lands on the page,
 * which then shows the "expired or already used" state.
 */
export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token") ?? "";
  const res = NextResponse.redirect(new URL("/ads/reset-password", request.nextUrl.origin), 303);
  res.headers.set("Cache-Control", "private, no-store");
  res.headers.set("Referrer-Policy", "no-referrer");
  if (readResetToken(token)) {
    res.cookies.set(RESET_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: RESET_TTL_SECONDS });
  }
  return res;
}
