import { describe, expect, it, vi } from "vitest";
import { checkEmail } from "../src/verify";
import { politeFetch } from "../src/polite-fetch";
import { sendVoiceGifts, syncSuppressions } from "../src/voice";
import { upsertDaily } from "../src/settings";

describe("PR E kly reliability & query batching", () => {
  it("checkEmail retries on transient MX failures and invalidates on ENOTFOUND/ENODATA", async () => {
    const timeoutRes = await checkEmail("a@example.com", {
      resolveMx: async () => { throw new Error("mx timeout"); },
    });
    expect(timeoutRes.result).toBe("retry");

    const servfailRes = await checkEmail("a@example.com", {
      resolveMx: async () => { throw Object.assign(new Error("servfail"), { code: "ESERVFAIL" }); },
    });
    expect(servfailRes.result).toBe("retry");

    const notFoundRes = await checkEmail("a@example.com", {
      resolveMx: async () => { throw Object.assign(new Error("not found"), { code: "ENOTFOUND" }); },
    });
    expect(notFoundRes).toEqual({ result: "invalid", detail: "no MX" });

    const noDataRes = await checkEmail("a@example.com", {
      resolveMx: async () => { throw Object.assign(new Error("no data"), { code: "ENODATA" }); },
    });
    expect(noDataRes).toEqual({ result: "invalid", detail: "no MX" });
  });

  it("politeFetch blocks redirects to private IPs and caps streamed responses at 2 MB", async () => {
    const resolve = async (host: string) => host === "private.test" ? ["127.0.0.1"] : ["93.184.216.34"];
    const redirectFetch = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      if (s.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /", { status: 200 });
      return new Response(null, { status: 302, headers: { location: "https://private.test/secret" } });
    });
    const pfRedirect = politeFetch({ gapMs: 0, sleep: async () => {}, fetchImpl: redirectFetch, resolve });
    await expect(pfRedirect("https://public.test/page")).rejects.toThrow(/blocked address/i);

    let cancelled = false;
    let reads = 0;
    const hugeStream = new ReadableStream<Uint8Array>({
      pull(ctrl) {
        reads++;
        ctrl.enqueue(new Uint8Array(600_000).fill(65));
      },
      cancel() {
        cancelled = true;
      },
    });
    const bigFetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith("/robots.txt")) return new Response("", { status: 404 });
      return new Response(hugeStream, { status: 200 });
    });
    const pfBig = politeFetch({ gapMs: 0, sleep: async () => {}, fetchImpl: bigFetch, resolve });
    const res = await pfBig("https://public.test/big");
    expect(res.text.length).toBe(2_000_000);
    expect(cancelled).toBe(true);
    expect(reads).toBeLessThanOrEqual(5);
  });

  it("sendVoiceGifts continues past a per-lead SMTP error and cleans up the idempotency row", async () => {
    const deleted: string[] = [];
    const updated: string[] = [];
    let sendCount = 0;
    const db = {
      outboundVoiceEvent: {
        findMany: vi.fn(async () => [
          { leadId: "l1", email: null },
          { leadId: "l2", email: null },
        ]),
      },
      outboundLead: {
        findMany: vi.fn(async () => [
          {
            id: "l1", businessName: "One", email: "one@ok.test", emailCheck: "valid", domain: "one.test",
            claimToken: "c1", unsubToken: "u1", mailboxId: "m1", armIds: [], qualityNotes: null,
            adId: "ad-1", giftId: "g-1", status: "ad_made",
            voiceDelivery: "email", voiceSmsPhone: null, voiceSmsFailedAt: null, voiceDeliveredAt: null,
          },
          {
            id: "l2", businessName: "Two", email: "two@ok.test", emailCheck: "valid", domain: "two.test",
            claimToken: "c2", unsubToken: "u2", mailboxId: "m1", armIds: [], qualityNotes: null,
            adId: "ad-2", giftId: "g-2", status: "ad_made",
            voiceDelivery: "email", voiceSmsPhone: null, voiceSmsFailedAt: null, voiceDeliveredAt: null,
          },
        ]),
        update: vi.fn(async (a: { where: { id: string } }) => { updated.push(a.where.id); return {}; }),
      },
      outboundSend: {
        findMany: vi.fn(async () => []),
        create: vi.fn(async (a: { data: { leadId: string } }) => ({ id: `send-${a.data.leadId}` })),
        delete: vi.fn(async (a: { where: { id: string } }) => { deleted.push(a.where.id); return {}; }),
      },
      outboundSuppression: { findMany: vi.fn(async () => []) },
      outboundMailbox: { findMany: vi.fn(async () => [{ id: "m1", address: "ozzy@komendly.com" }]) },
    };
    const transport = () => async () => {
      sendCount++;
      if (sendCount === 1) throw new Error("smtp timeout");
      return { messageId: "ok" };
    };
    const cfg = { base: "https://komendly.com", postalAddress: "1 Main St", mailboxes: [{ name: "Ozzy", address: "ozzy@komendly.com", host: "h", port: 587, user: "u", pass: "p" }] } as never;
    const sent = await sendVoiceGifts(
      {
        db: db as never,
        settings: {} as never,
        killSwitch: null,
        sendingLive: true,
        transport: transport as never,
        env: {},
      },
      cfg,
      new Date("2026-12-28T00:00:00Z"),
    );
    expect(sent).toBe(1);
    expect(deleted).toEqual(["send-l1"]);
    expect(updated).toEqual(["l2"]);
  });

  it("syncSuppressions bounds concurrency to 5 and continues past failures", async () => {
    let active = 0;
    let maxActive = 0;
    const synced: string[] = [];
    const leads = Array.from({ length: 12 }, (_, i) => ({
      id: `l${i}`, phone: `+130355501${String(i).padStart(2, "0")}`, email: `u${i}@ok.test`, status: "unsubscribed",
    }));
    const db = {
      outboundLead: {
        findMany: vi.fn(async () => leads),
        update: vi.fn(async (a: { where: { id: string } }) => { synced.push(a.where.id); return {}; }),
      },
    };
    const fetchFn = vi.fn(async (_url: string, init?: { body?: string }) => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 15));
      active--;
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (body.external_id === "l0") return new Response("fail", { status: 500 });
      return new Response("{}", { status: 200 });
    });
    const n = await syncSuppressions(
      { db: db as never, settings: {} as never, killSwitch: null, sendingLive: false, fetch: fetchFn as never },
      { url: "https://voice.test", token: "tok" },
      new Date("2026-12-28T00:00:00Z"),
    );
    expect(maxActive).toBeLessThanOrEqual(5);
    expect(n).toBe(11);
    expect(synced).not.toContain("l0");
  });

  it("upsertDaily batches 11 counts into 3 $queryRaw calls and preserves Prisma fallback", async () => {
    const upserts: unknown[] = [];
    const queryRaw = vi.fn()
      .mockResolvedValueOnce([{ found: 10, qualified: 8, clicks: 3, replies: 2, positive: 1, signups: 1, paid: 0 }])
      .mockResolvedValueOnce([{ sent: 7 }])
      .mockResolvedValueOnce([{ calls: 4, gift_yes: 2, voice_opt_outs: 1 }]);
    const dbRaw = {
      $queryRaw: queryRaw,
      klyDaily: { upsert: vi.fn(async (a: unknown) => { upserts.push(a); return {}; }) },
    };
    await upsertDaily(dbRaw as never, new Date("2026-12-28T12:00:00Z"));
    expect(queryRaw).toHaveBeenCalledTimes(3);
    expect((upserts[0] as { update: Record<string, number> }).update).toEqual({
      found: 10, qualified: 8, sent: 7, clicks: 3, replies: 2, positive: 1, signups: 1, paid: 0, calls: 4, giftYes: 2, voiceOptOuts: 1,
    });

    const leadCount = vi.fn(async () => 2);
    const sendCount = vi.fn(async () => 3);
    const voiceCount = vi.fn(async () => 4);
    const dbFallback = {
      outboundLead: { count: leadCount },
      outboundSend: { count: sendCount },
      outboundVoiceEvent: { count: voiceCount },
      klyDaily: { upsert: vi.fn(async (a: unknown) => { upserts.push(a); return {}; }) },
    };
    await upsertDaily(dbFallback as never, new Date("2026-12-28T12:00:00Z"));
    expect(leadCount).toHaveBeenCalledTimes(7);
    expect(sendCount).toHaveBeenCalledTimes(1);
    expect(voiceCount).toHaveBeenCalledTimes(3);
    expect((upserts[1] as { update: Record<string, number> }).update.sent).toBe(3);
  });
});
