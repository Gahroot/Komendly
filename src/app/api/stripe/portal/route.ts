import { NextRequest, NextResponse } from "next/server";
import { safeCheckoutOrigin } from "@/lib/checkout-branding";
import { stripe } from "@/lib/stripe";
import { prisma } from "@/lib/prisma";
import { validateSession } from "@/lib/auth";
import { refuseIfShopifyBilled } from "@/lib/shopify/billing-mode";

export async function POST(request: NextRequest) {
  try {
    // Validate user is authenticated
    const sessionToken = request.cookies.get("session_token")?.value;
    if (!sessionToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const sessionData = await validateSession(sessionToken);
    if (!sessionData) {
      return NextResponse.json({ error: "Invalid session" }, { status: 401 });
    }

    const shopifyBilled = await refuseIfShopifyBilled({ userId: sessionData.user.id });
    if (shopifyBilled) return shopifyBilled;

    // Get user
    const user = await prisma.user.findUnique({
      where: { id: sessionData.user.id },
    });

    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    if (!user.stripeCustomerId) {
      return NextResponse.json(
        { error: "No billing information found" },
        { status: 400 }
      );
    }

    // Get the base URL (validated against allowlist)
    const origin = safeCheckoutOrigin(request);

    // Create Stripe billing portal session
    const portalSession = await stripe.billingPortal.sessions.create({
      customer: user.stripeCustomerId,
      return_url: `${origin}/dashboard/billing`,
    });

    return NextResponse.json({
      url: portalSession.url,
    });
  } catch (error) {
    console.error("Error creating portal session:", error);
    return NextResponse.json(
      { error: "Failed to create billing portal session" },
      { status: 500 }
    );
  }
}
