import { NextRequest, NextResponse } from "next/server";
import { createSession, getCookieUser, setSessionCookie } from "@/lib/auth";
import { rateLimit } from "@/lib/ads/abuse";
import { getAdsStripe } from "@/lib/ads/billing-stripe";
import { fingerprintFrom } from "@/lib/ads/run";
import { prisma } from "@/lib/prisma";
import { isReferenceLibraryStripeObject } from "@/lib/reference-library/billing-stripe";

const SESSION_ID_RE = /^cs_(test|live)_\w+$/;
const MAX_SESSION_AGE_SEC = 3600;

// This endpoint is called after successful subscription checkout to create a session.
// Requires the paid Stripe Checkout sessionId belonging to userId, within 1 hour, single-use.
export async function POST(request: NextRequest) {
  try {
    const ip = fingerprintFrom(request).ip ?? "unknown";
    if (!(await rateLimit(`login_after_payment:${ip}`, 15, 600))) {
      return NextResponse.json({ error: "Too many attempts. Please sign in normally." }, { status: 429 });
    }
    const body = (await request.json().catch(() => null)) as { userId?: unknown; sessionId?: unknown } | null;
    const userId = typeof body?.userId === "string" ? body.userId : "";
    const sessionId = typeof body?.sessionId === "string" ? body.sessionId : "";

    if (!userId || !SESSION_ID_RE.test(sessionId)) {
      return NextResponse.json(
        { error: "Valid user ID and checkout session ID are required" },
        { status: 400 }
      );
    }

    const existingCookieUser = await getCookieUser();
    const stripe = getAdsStripe();
    if (!stripe) {
      return NextResponse.json({ error: "Billing is not configured" }, { status: 503 });
    }

    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (
      isReferenceLibraryStripeObject(session) ||
      session.mode !== "subscription" ||
      session.payment_status !== "paid" ||
      session.metadata?.userId !== userId
    ) {
      return NextResponse.json({ error: "Invalid checkout session" }, { status: 403 });
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (existingCookieUser?.id !== userId && nowSec - session.created > MAX_SESSION_AGE_SEC) {
      return NextResponse.json({ error: "Checkout link expired. Please sign in with your email and password." }, { status: 403 });
    }

    // Get user and verify they have an active subscription
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        name: true,
        plan: true,
        subscriptionStatus: true,
      },
    });

    if (!user) {
      return NextResponse.json(
        { error: "User not found" },
        { status: 404 }
      );
    }

    // Verify user has completed payment (active subscription)
    const validStatuses = ["active", "trialing"];
    if (!validStatuses.includes(user.subscriptionStatus)) {
      return NextResponse.json(
        { error: "Payment not completed. Please complete checkout first." },
        { status: 403 }
      );
    }

    // Verify user has a valid plan (not pending)
    if (user.plan === "pending") {
      return NextResponse.json(
        { error: "Subscription not active. Please select a plan." },
        { status: 403 }
      );
    }

    // If not already signed in as this user, atomically claim the session ID so it can only mint one session cookie.
    if (existingCookieUser?.id !== userId) {
      try {
        await prisma.adsEvent.create({
          data: { id: `login_after_payment:${sessionId}`, name: "login_after_payment", userId: user.id, props: { product: "testimonials" } },
        });
      } catch (e) {
        if ((e as { code?: string })?.code === "P2002") {
          return NextResponse.json({ error: "Checkout link already used. Please sign in with your email and password." }, { status: 403 });
        }
        throw e;
      }
      const token = await createSession(userId);
      await setSessionCookie(token);
    }

    return NextResponse.json({
      success: true,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        plan: user.plan,
      },
    });
  } catch (error) {
    console.error("Login after payment error:", error);
    return NextResponse.json(
      { error: "Failed to create session" },
      { status: 500 }
    );
  }
}
