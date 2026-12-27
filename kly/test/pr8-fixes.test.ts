import { describe, expect, it, vi } from "vitest";
import { applyInbound, type InboundDeps } from "../src/imap";
import { handleReply, type ReplyDeps } from "../src/replies";
import { adlibSignalsFor } from "../src/adlib";
import { signalTick, type SignalRuntime } from "../src/signal-tick";

describe("PR E kly reliability & SQL optimizations", () => {
  it("applyInbound does not double-count bouncedTotal or daily bounces on retry", async () => {
    let bouncedCount = 0;
    const db = {
      outboundSend: {
        findFirst: vi.fn(async () => ({ id: "s1", lead: { id: "l1", email: "a@b.com", domain: "b.com", workspaceId: null } })),
        updateMany: vi.fn(async () => {
          bouncedCount++;
          return { count: bouncedCount === 1 ? 1 : 0 };
        }),
      },
      outboundLead: { findFirst: vi.fn(), update: vi.fn(async () => ({})) },
      outboundMailbox: { update: vi.fn(async () => ({})) },
      outboundSuppression: { upsert: vi.fn(async () => ({})) },
      klyDaily: { upsert: vi.fn(async () => ({})) },
      adsEvent: { create: vi.fn(async () => ({})) },
    };
    const deps: InboundDeps = {
      db: db as never,
      provider: null,
      alert: vi.fn(async () => undefined),
      autoReply: false,
      cfg: { base: "https://komendly.com", postalAddress: "1 Main St" } as never,
      transport: null,
      now: () => new Date("2026-12-26T12:00:00Z"),
    };
    const m = { address: "hi@sender.test", name: "Hi", smtpHost: "h", smtpPort: 465, imapHost: "h", imapPort: 993, user: "u", appPassword: "p" };
    const cls = { kind: "bounce" as const, fromAddress: "mailer-daemon@b.com", failedRecipient: "a@b.com", refs: ["<m1>"], subject: "Bounce", snippet: "550" };
    await applyInbound(deps, m, "mb1", cls, "<b1>");
    await applyInbound(deps, m, "mb1", cls, "<b2>");
    expect(db.outboundMailbox.update).toHaveBeenCalledTimes(1);
    expect(db.klyDaily.upsert).toHaveBeenCalledTimes(1);
  });

  it("handleReply does not double-count repliedTotal on retry", async () => {
    let repliedCount = 0;
    const db = {
      outboundSend: {
        count: vi.fn(async () => 0),
        updateMany: vi.fn(async () => {
          repliedCount++;
          return { count: repliedCount === 1 ? 1 : 0 };
        }),
      },
      outboundMailbox: { update: vi.fn(async () => ({})) },
      outboundLead: { update: vi.fn(async () => ({})) },
      adsEvent: { findFirst: vi.fn(async () => null), create: vi.fn(async () => ({})) },
    };
    const lead = { id: "l1", email: "a@b.com", domain: "b.com", businessName: "Biz", claimToken: "c", unsubToken: "u", status: "sent", repliedAt: null, systemData: null } as never;
    const c = { kind: "reply" as const, fromAddress: "a@b.com", failedRecipient: null, refs: [], subject: "Re: Hi", snippet: "Maybe later" };
    const deps: ReplyDeps = {
      db: db as never,
      provider: null,
      mailbox: null,
      transport: null,
      autoReply: false,
      alert: vi.fn(async () => undefined),
      cfg: { base: "https://komendly.com", postalAddress: "1 Main St" } as never,
      now: () => new Date("2026-12-26T12:00:00Z"),
    };
    await handleReply(deps, { lead, sendId: "s1", mailboxId: "mb1", c, inboundMessageId: "<r1>" });
    await handleReply(deps, { lead, sendId: "s1", mailboxId: "mb1", c, inboundMessageId: "<r2>" });
    expect(db.outboundMailbox.update).toHaveBeenCalledTimes(1);
  });

  it("adlibSignalsFor uses $queryRaw when available", async () => {
    const $queryRaw = vi.fn(async () => [{ domain: "acme.com", signals: [{ kind: "new_shopify_store", label: "New store", evidence: "x", observedAt: "2026-12-01" }] }]);
    const findMany = vi.fn();
    const out = await adlibSignalsFor({ $queryRaw, adsEvent: { findMany } } as never, ["acme.com", "acme.com"]);
    expect($queryRaw).toHaveBeenCalledTimes(1);
    expect(findMany).not.toHaveBeenCalled();
    expect(out.get("acme.com")).toHaveLength(1);
  });

  it("signalTick reuses cached politeFetch instances across ticks", async () => {
    const rt: SignalRuntime = { siteAt: 0, intentAt: 0 };
    const db = {
      klyPlace: { findMany: vi.fn(async () => []) },
      adsEvent: { findMany: vi.fn(async () => []), createMany: vi.fn(async () => ({})) },
    };
    const env = { KLY_SIGNALS_ENABLED: "1", KLY_INTENT_ENABLED: "0" };
    await signalTick({ db: db as never, env, now: new Date(10 * 3_600_000), rt });
    const first = rt.siteFetch;
    expect(typeof first).toBe("function");
    await signalTick({ db: db as never, env, now: new Date(20 * 3_600_000), rt });
    expect(rt.siteFetch).toBe(first);
  });
});
