// The one reminder after someone leaves the free-week card page: who gets it, once only, and what it says.
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  adsEvent: { findMany: vi.fn(), create: vi.fn(), delete: vi.fn() },
  adsWorkspace: { findUnique: vi.fn() }, user: { findUnique: vi.fn() }, adRun: { findFirst: vi.fn() }, adsFeatureFlag: { findUnique: vi.fn() },
}));
const m = vi.hoisted(() => ({ send: vi.fn(), open: true, shopify: null as unknown }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/ads/mailer", () => ({ sendAdsMail: m.send, appBaseUrl: () => "https://www.komendly.com" }));
vi.mock("@/lib/ads/week-trial-server", () => ({ getWeekTrialState: async () => ({ open: m.open, declined: true }) }));
vi.mock("@/lib/ads/save-link-server", () => ({ saveLinkPath: (id: string) => `/ads/save/tok-${id}` }));
vi.mock("@/lib/shopify/billing-mode", () => ({ shopifyBillingFor: async () => m.shopify }));

import { sendWeekTrialNudges } from "../week-trial-nudge";

const NOW = new Date("2026-12-27T19:00:00Z");
const ago = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
let mine: Array<{ id: string; name: string; createdAt: Date }> = [];
const run = () => sendWeekTrialNudges(NOW);

beforeEach(() => {
  vi.resetAllMocks();
  process.env.LIFECYCLE_EMAIL_SECRET = "s";
  Object.assign(m, { open: true, shopify: null });
  mine = [{ id: "e", name: "email_sent", createdAt: ago(14) }];
  db.adsFeatureFlag.findUnique.mockResolvedValue({ enabled: true });
  db.adsEvent.findMany.mockImplementation(async (q: { where: { name: unknown } }) => (q.where.name === "checkout_started" ? [{ id: "c1", workspaceId: "w1" }, { id: "c0", workspaceId: "w1" }] : mine));
  db.adsEvent.delete.mockResolvedValue({});
  db.adsWorkspace.findUnique.mockResolvedValue({ id: "w1", ownerId: "u1", suspendedAt: null, stripeSubscriptionId: null });
  db.user.findUnique.mockResolvedValue({ email: "a@shop.co" });
  db.adRun.findFirst.mockResolvedValue({ id: "r1" });
});

describe("free week left at the card page", () => {
  it("one email with the whole deal, an unsubscribe link and a no-sign-in button", async () => {
    expect(await run()).toEqual({ sent: 1, failed: 0 });
    const mail = m.send.mock.calls[0]![0];
    expect(mail.to).toBe("a@shop.co");
    for (const t of ["$0 today", "$97", "$197", "Cancel before day 8"]) expect(mail.text).toContain(t);
    expect(mail.text).toContain("/ads/save/tok-r1?offer=week");
    expect(mail.text).toContain("#run-them");
    expect(mail.headers["List-Unsubscribe"]).toContain("/api/ads/email-unsubscribe?t=");
    expect(db.adsEvent.create.mock.calls[0]![0].data).toMatchObject({ id: "week_nudge:w1", name: "recovery_email_sent", props: { checkoutKey: "c1", step: "week_trial" } });
  });
  it.each(["purchased", "paid_converted", "week_trial_started", "email_unsubscribed", "email_replied"])("never after %s", async (name) => {
    mine = [{ id: "x", name, createdAt: ago(200) }];
    expect((await run()).sent).toBe(0);
  });
  it("never twice, never within 6 hours of another email", async () => {
    mine = [{ id: "week_nudge:w1", name: "recovery_email_sent", createdAt: ago(30) }];
    expect((await run()).sent).toBe(0);
    mine = [{ id: "e", name: "email_sent", createdAt: ago(2) }];
    expect((await run()).sent).toBe(0);
    mine = [];
    db.adsEvent.create.mockRejectedValue({ code: "P2002" });
    expect(await run()).toEqual({ sent: 0, failed: 0 });
    expect(m.send).not.toHaveBeenCalled();
  });
  it("not when the free week is closed to them, recovery is off, it's a test address or Shopify bills them", async () => {
    m.open = false;
    expect((await run()).sent).toBe(0);
    m.open = true;
    m.shopify = {};
    expect((await run()).sent).toBe(0);
    m.shopify = null;
    db.user.findUnique.mockResolvedValue({ email: "qa@komendly.com" });
    expect((await run()).sent).toBe(0);
    db.adsFeatureFlag.findUnique.mockResolvedValue({ enabled: false });
    db.user.findUnique.mockResolvedValue({ email: "a@shop.co" });
    expect((await run()).sent).toBe(0);
  });
  it("a failed send gives the claim back", async () => {
    m.send.mockRejectedValue(new Error("smtp"));
    expect(await run()).toEqual({ sent: 0, failed: 1 });
    expect(db.adsEvent.delete).toHaveBeenCalledWith({ where: { id: "week_nudge:w1" } });
  });
});
