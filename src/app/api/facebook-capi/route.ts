import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/ads/abuse";
import { sendPurchaseEvent, sendLeadEvent, sendSubscribeEvent } from "@/lib/facebook-capi";

export async function POST(request: NextRequest) {
  try {
    // Any cookie passes the middleware, so cap what an anonymous caller can push into Meta's purchase signal.
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    const ipAllowed = await rateLimit(`capi:${ip}`, 10, 3600).catch(() => null);
    if (ipAllowed === null) return NextResponse.json({ error: "service_unavailable" }, { status: 503 });
    if (!ipAllowed) return NextResponse.json({ error: "rate_limited" }, { status: 429 });
    const body = await request.json();
    const { eventType, ...eventData } = body;

    // S-08: revenue events must carry a real Stripe checkout session id, may be sent once per id,
    // and cannot carry an absurd value. (The browser caller sends sessionId as transactionId.)
    if (eventType === "Purchase" || eventType === "Subscribe") {
      const tx = eventData.transactionId;
      const value = Number(eventData.value);
      if (typeof tx !== "string" || !/^cs_[A-Za-z0-9_]{8,200}$/.test(tx)) return NextResponse.json({ error: "invalid_transaction" }, { status: 400 });
      if (!Number.isFinite(value) || value < 0 || value > 2000) return NextResponse.json({ error: "invalid_value" }, { status: 400 });
      const txAllowed = await rateLimit(`capi:tx:${tx}`, 1, 30 * 86400).catch(() => null);
      if (txAllowed === null) return NextResponse.json({ error: "service_unavailable" }, { status: 503 });
      if (!txAllowed) return NextResponse.json({ success: true, deduped: true });
    }

    // Get client IP and user agent from request headers
    const clientIpAddress = request.headers.get("x-forwarded-for")?.split(",")[0] ||
      request.headers.get("x-real-ip") ||
      "unknown";
    const clientUserAgent = request.headers.get("user-agent") || undefined;

    // Add client info to event data
    const enrichedData = {
      ...eventData,
      clientIpAddress,
      clientUserAgent,
    };

    let result;

    switch (eventType) {
      case "Purchase":
        result = await sendPurchaseEvent({
          email: enrichedData.email,
          value: enrichedData.value,
          currency: enrichedData.currency || "USD",
          transactionId: enrichedData.transactionId,
          contentName: enrichedData.contentName,
          sourceUrl: enrichedData.sourceUrl,
          clientIpAddress: enrichedData.clientIpAddress,
          clientUserAgent: enrichedData.clientUserAgent,
          fbc: enrichedData.fbc,
          fbp: enrichedData.fbp,
        });
        break;

      case "Lead":
        result = await sendLeadEvent({
          email: enrichedData.email,
          sourceUrl: enrichedData.sourceUrl,
          clientIpAddress: enrichedData.clientIpAddress,
          clientUserAgent: enrichedData.clientUserAgent,
          fbc: enrichedData.fbc,
          fbp: enrichedData.fbp,
        });
        break;

      case "Subscribe":
        result = await sendSubscribeEvent({
          email: enrichedData.email,
          value: enrichedData.value,
          currency: enrichedData.currency || "USD",
          planName: enrichedData.planName,
          transactionId: enrichedData.transactionId,
          sourceUrl: enrichedData.sourceUrl,
          clientIpAddress: enrichedData.clientIpAddress,
          clientUserAgent: enrichedData.clientUserAgent,
          fbc: enrichedData.fbc,
          fbp: enrichedData.fbp,
        });
        break;

      default:
        return NextResponse.json(
          { error: `Unknown event type: ${eventType}` },
          { status: 400 }
        );
    }

    if (result.success) {
      return NextResponse.json({
        success: true,
        eventId: result.eventId,
      });
    } else {
      return NextResponse.json(
        { error: result.error || "Failed to send event" },
        { status: 500 }
      );
    }
  } catch (error) {
    console.error("Facebook CAPI route error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal server error" },
      { status: 500 }
    );
  }
}
