import { describe, expect, it, vi } from "vitest";
import { classifyInbound } from "../../src/lib/ads/outbound/inbound.js";
import { checkEmail, createVerifyRuntime, verifyTick } from "../src/verify.js";
import { assignLeads, outboundEnv } from "../src/sender.js";
import { sendVoiceGifts } from "../src/voice.js";
import { fakeDb } from "./fakes.js";

const now = new Date("2026-12-29T15:00:00Z");

describe("inbound parsing fixes", () => {
  it("decodes contiguous quoted-printable UTF-8 byte sequences", () => {
    const raw = [
      "From: Owner <owner@acme.test>",
      "To: ozzy@getkomendly.com",
      "Subject: Re: Your free ad",
      "In-Reply-To: <orig-1@getkomendly.com>",
      "Content-Type: text/plain; charset=utf-8",
      "Content-Transfer-Encoding: quoted-printable",
      "",
      "It=E2=80=99s a caf=C3=A9, let=E2=80=99s talk!",
    ].join("\r\n");
    const c = classifyInbound(raw);
    expect(c.kind).toBe("reply");
    expect(c.snippet).toContain("It\u2019s a caf\u00e9, let\u2019s talk!");
  });

  it("extracts a sole embedded Message-ID from body when outer headers lack one", () => {
    const raw = [
      "From: MAILER-DAEMON@mx.example.com",
      "Subject: Delivery Status Notification (Failure)",
      "Content-Type: multipart/report; report-type=delivery-status; boundary=b",
      "",
      "--b",
      "Content-Type: message/rfc822",
      "",
      "Message-ID: <embedded-only@getkomendly.com>",
      "From: ozzy@getkomendly.com",
      "",
      "Original body",
      "--b--",
    ].join("\r\n");
    const c = classifyInbound(raw);
    expect(c.kind).toBe("bounce");
    expect(c.refs).toEqual(["<embedded-only@getkomendly.com>"]);
  });

  it("does not treat an outer Message-ID as a reply ref when body has none", () => {
    const raw = [
      "From: person@acme.test",
      "Subject: Hello",
      "Message-ID: <outer-only@acme.test>",
      "",
      "Just saying hi.",
    ].join("\r\n");
    const c = classifyInbound(raw);
    expect(c.refs).toEqual([]);
    expect(c.kind).toBe("other");
  });
});

describe("verify hardening", () => {
  it("rejects CR/LF and angle brackets before DNS lookup", async () => {
    const resolveMx = vi.fn(async () => [{ exchange: "mx.example.com", priority: 10 }]);
    for (const bad of ["a@b.com\r\nDATA", "a@b.com\nQUIT", "a<b>@c.com"]) {
      const r = await checkEmail(bad, { resolveMx });
      expect(r.result).toBe("invalid");
      expect(r.detail).toBe("invalid characters");
    }
    expect(resolveMx).not.toHaveBeenCalled();
  });

  it("chunks invalid lead row updates to at most 5 concurrent writes", async () => {
    let active = 0;
    let peak = 0;
    const leads = Array.from({ length: 12 }, (_, i) => ({
      id: `L${i}`,
      email: `bad${i}@nowhere.test`,
      emailCheck: null,
    }));
    const f = fakeDb({
      outboundLead: {
        findMany: () => leads,
        updateMany: () => ({ count: 0 }),
        update: async () => {
          active++;
          peak = Math.max(peak, active);
          await new Promise((r) => setTimeout(r, 5));
          active--;
          return {};
        },
      },
    });
    const res = await verifyTick(f.db, createVerifyRuntime(), now, async () => ({
      result: "invalid",
      detail: "no MX",
    }));
    expect(res?.invalid).toBe(12);
    expect(peak).toBeLessThanOrEqual(5);
    expect(f.of("outboundLead", "update")).toHaveLength(12);
  });
});

describe("sender & voice starvation fixes", () => {
  it("filters un-due step 1 follow-ups directly in assignLeads query", async () => {
    const f = fakeDb({
      outboundLead: { findMany: () => [] },
      outboundSuppression: { findMany: () => [] },
    });
    await assignLeads(f.db, ["m1"], now, 4, 2);
    const findCalls = f.of("outboundLead", "findMany") as Array<{
      where: { OR?: Array<Record<string, unknown>> };
    }>;
    const step1 = findCalls[0]?.where.OR?.[1];
    expect(step1).toMatchObject({
      status: "sent",
      step: 1,
      mailboxId: { in: ["m1"] },
      clickedAt: null,
      repliedAt: null,
      lastSentAt: { lte: new Date(now.getTime() - 4 * 86_400_000) },
      OR: [{ nextSendAt: null }, { nextSendAt: { lte: now } }],
    });
  });

  it("queries only voiceDeliveredVia: null and marks expired no-email SMS sms_failed without setting voiceDeliveredAt", async () => {
    const failedAt = new Date(now.getTime() - 86_400_001);
    const leadRow = {
      id: "V1",
      domain: "acme.test",
      email: "",
      emailCheck: null,
      businessName: "Acme",
      adId: "A1",
      voiceStatus: "gift_yes",
      voiceDelivery: "sms",
      voiceSmsPhone: "+17205551234",
      voiceDeliveredAt: null,
      voiceDeliveredVia: null,
      voiceSmsFailedAt: failedAt,
      giftId: "G1",
      giftToken: "tok",
      status: "ad_made",
      mailboxId: null,
      claimToken: "c1",
      unsubToken: "u1",
      armIds: [],
      qualityNotes: null,
    };
    const f = fakeDb({
      outboundLead: { findMany: () => [leadRow], update: () => leadRow },
      outboundVoiceEvent: { findMany: () => [] },
      outboundSend: { findMany: () => [] },
    });
    const env = {
      OUTBOUND_ENABLED: "1",
      TRIBUNAL_BRIDGE_URL: "https://tribunal.test/api/v1/komendly-bridge",
      KOMENDLY_BRIDGE_TOKEN: "k",
      OUTBOUND_MAILBOXES: "[]",
    };
    const fetch = vi.fn(async () => ({ ok: false, status: 409, json: async () => ({}) }));
    await sendVoiceGifts(
      { db: f.db, settings: { minLeadScore: 0 } as never, killSwitch: null, sendingLive: true, env, fetch },
      outboundEnv(env),
      now,
    );
    const where = (f.of("outboundLead", "findMany")[0] as { where: Record<string, unknown> }).where;
    expect(where).toMatchObject({ voiceDeliveredAt: null, voiceDeliveredVia: null });
    expect((where.status as { notIn: string[] }).notIn).toContain("failed");
    expect(f.of("outboundLead", "update")[0]).toEqual({
      where: { id: "V1" },
      data: { voiceDeliveredVia: "sms_failed" },
    });
  });
});
