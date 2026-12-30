import { NextRequest, NextResponse } from "next/server";
import { recordWebhookFailure } from "@/lib/ops/webhook-failure";
import { prisma } from "@/lib/prisma";
import { opsRerouteActive } from "@/lib/ops/agent/reroute-server";
import { buildReplyForward, headerValue, htmlToText, parseAddress, replyForwardTo, stripQuotedReply, verifySvixSignature } from "@/lib/ads/inbound";
import { sendAdsMail } from "@/lib/ads/mailer";
import { handleAutoReply } from "@/lib/ads/auto-reply-server";
import { autoReplyReason } from "@/lib/ads/lifecycle/auto-reply-detect";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Resend inbound webhook (email.received): replies to Nolan's emails land in /admin/ads/inbox as `email_replied`
 * AdsEvents. Not forwarded to Meta CAPI (written directly, not via trackAdsEvent). Svix-signed; no secret = 503.
 */
export async function POST(request: NextRequest) {
  const body = await request.text();
  const secret = process.env.RESEND_INBOUND_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "Inbound webhook not configured" }, { status: 503 });
  const ok = verifySvixSignature(secret, {
    id: request.headers.get("svix-id"),
    timestamp: request.headers.get("svix-timestamp"),
    signature: request.headers.get("svix-signature"),
  }, body);
  if (!ok) return NextResponse.json({ error: "Invalid signature" }, { status: 401 });

  let event: { type?: string; data?: Record<string, unknown> };
  try {
    event = JSON.parse(body);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (event.type !== "email.received") return NextResponse.json({ ignored: true });
  const data = event.data ?? {};
  const emailId = typeof data.email_id === "string" ? data.email_id : null;
  if (!emailId) return NextResponse.json({ ignored: true, reason: "no email_id" });

  try {
    const dup = await prisma.adsEvent.findFirst({ where: { name: "email_replied", props: { path: ["emailId"], equals: emailId } }, select: { id: true } });
    if (dup) return NextResponse.json({ ok: true, duplicate: true });

    const claimedId = `email_replied:${emailId}`;
    const initialFrom = parseAddress(str(data.from) ?? "");
    const initialTo = Array.isArray(data.to) ? data.to.map(String) : data.to ? [String(data.to)] : [];
    try {
      await prisma.adsEvent.create({
        data: {
          id: claimedId,
          name: "email_replied",
          props: {
            emailId,
            from: initialFrom.email,
            fromName: initialFrom.name,
            to: initialTo,
            subject: str(data.subject) ?? "",
            text: "",
            receivedAt: str(data.created_at) ?? new Date().toISOString(),
            fetched: false,
            pending: true,
          },
        },
      });
    } catch (e) {
      if ((e as { code?: string })?.code === "P2002") return NextResponse.json({ ok: true, duplicate: true });
      throw e;
    }

    const full = await fetchReceivedEmail(emailId);
    const fromRaw = str(full?.from) ?? str(data.from) ?? "";
    const { email: fromEmail, name: fromName } = parseAddress(fromRaw);
    const rawText = str(full?.text) ?? (str(full?.html) ? htmlToText(str(full?.html)!) : "");
    const to = full?.to ?? data.to ?? null;

    const user = fromEmail
      ? await prisma.user.findFirst({ where: { email: { equals: fromEmail, mode: "insensitive" } }, select: { id: true } })
      : null;
    const member = user
      ? await prisma.adsWorkspaceMember.findFirst({ where: { userId: user.id }, orderBy: { createdAt: "asc" }, select: { workspaceId: true } })
      : null;

    const subject = str(full?.subject) ?? str(data.subject) ?? "";
    const text = stripQuotedReply(rawText);
    const toList = Array.isArray(to) ? to.map(String) : to ? [String(to)] : [];
    const hdrs = full?.headers;
    const headers = Object.fromEntries(["auto-submitted", "precedence", "x-autoreply", "x-autorespond", "x-auto-response-suppress", "list-unsubscribe", "list-id", "x-komendly-auto"].map((k) => [k, headerValue(hdrs, k)]));
    // Out-of-office / auto-responders are detected BEFORE the reply is finalized: props.auto=true never stops the drips (lifecycle load.ts).
    const autoReason = autoReplyReason({ subject, text: rawText, headers });
    await prisma.adsEvent.update({
      where: { id: claimedId },
      data: {
        userId: user?.id ?? null,
        workspaceId: member?.workspaceId ?? null,
        props: {
          emailId,
          from: fromEmail,
          fromName,
          to: toList,
          subject,
          text,
          receivedAt: str(full?.created_at) ?? str(data.created_at) ?? new Date().toISOString(),
          inReplyTo: headerValue(full?.headers, "in-reply-to"),
          fetched: Boolean(full),
          ...(autoReason ? { auto: true, autoReason } : {}),
        },
      },
    });
    // A person must read replies: forward to the founder's inbox (Reply-To = the sender). Best effort: the reply is stored.
    // Auto-responder (fails closed, never throws): answers safe categories as Nolan, flags the rest.
    // Ops agent re-routed: the agent reads this reply (email_replied) and answers it; no auto-reply, no forward to Nolan.
    if (await opsRerouteActive()) return NextResponse.json({ ok: true, routed: "ops-agent" });
    const auto = await handleAutoReply({
      emailId, from: fromEmail, fromName, subject, text, userId: user?.id ?? null, workspaceId: member?.workspaceId ?? null, forwardTo: replyForwardTo(),
      headers,
    });
    const fwd = buildReplyForward({ from: fromEmail, fromName, to: toList, subject, text }, undefined, { category: auto.category, replied: auto.replied, flagged: auto.flagged });
    if (fwd) await sendAdsMail(fwd).catch((err) => console.error("[inbound/resend] forward", err));
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[inbound/resend]", err);
    await recordWebhookFailure("resend", "inbound", err);
    return NextResponse.json({ error: "Failed" }, { status: 500 });
  }
}

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** Full received email (text/html/headers); null if the API key is missing or the fetch fails (metadata is still stored). */
async function fetchReceivedEmail(id: string): Promise<Record<string, unknown> | null> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return null;
  try {
    const res = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      console.error("[inbound/resend] fetch", id, res.status);
      return null;
    }
    return (await res.json()) as Record<string, unknown>;
  } catch (err) {
    console.error("[inbound/resend] fetch", id, err);
    return null;
  }
}
