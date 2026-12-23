import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ create: vi.fn(), mail: vi.fn(), bot: vi.fn(), limit: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { adsEvent: { create: h.create } } }));
vi.mock("@/lib/ads/mailer", () => ({ sendAdsMail: h.mail }));
vi.mock("@/lib/ads/abuse", () => ({ rateLimit: h.limit }));
vi.mock("@/lib/bot-check/server", () => ({ botDetected: h.bot, BOT_BLOCKED_MESSAGE: "bot" }));
vi.mock("@/components/studio/fonts", () => ({ fraunces: { variable: "" } }));
import { POST } from "@/app/api/done-for-you/route";
import { metadata } from "@/app/done-for-you/page";
import { isManagedStripeObject, newYearOpen } from "../offer";

const good = { name: "Jo <b>Lee</b>", email: "jo@shop.com", phone: "5551234567", website: "shop.com", budget: "3-5k", goal: "More weekend bookings" };
const post = (body: unknown) => POST(new Request("https://x.co/api/done-for-you", { method: "POST", body: JSON.stringify(body) }) as never);

describe("done for you", () => {
  beforeEach(() => { h.create.mockReset().mockResolvedValue({}); h.mail.mockReset().mockResolvedValue("sent"); h.bot.mockReset().mockResolvedValue(false); h.limit.mockReset().mockResolvedValue(true); });
  it("saves, then emails Nolan with the html escaped", async () => {
    expect((await post(good)).status).toBe(200);
    expect(h.create).toHaveBeenCalledOnce();
    expect(h.mail.mock.calls[0]![0].html).toContain("&lt;b&gt;");
  });
  it("still succeeds when the email fails, because the request is saved", async () => {
    h.mail.mockRejectedValue(new Error("smtp"));
    expect((await post(good)).status).toBe(200);
  });
  it("refuses bad input, bots and floods without saving", async () => {
    expect((await post({ ...good, phone: "" })).status).toBe(400);
    h.bot.mockResolvedValueOnce(true); expect((await post(good)).status).toBe(403);
    h.limit.mockResolvedValueOnce(false); expect((await post(good)).status).toBe(429);
    expect(h.create).not.toHaveBeenCalled();
  });
  it("tells the person when it could not be saved", async () => {
    h.create.mockRejectedValue(new Error("db"));
    expect((await post(good)).status).toBe(500);
  });
  it("the New Year offer closes at the end of 15 January, Eastern", () => {
    expect(newYearOpen(new Date("2027-01-16T04:59:00Z"))).toBe(true);
    expect(newYearOpen(new Date("2027-01-16T05:00:00Z"))).toBe(false);
  });
  it("stays out of search and out of the product webhooks", () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(isManagedStripeObject({ metadata: { product: "managed" } })).toBe(true);
    expect(isManagedStripeObject({ parent: { subscription_details: { metadata: { product: "managed" } } } })).toBe(true);
    expect(isManagedStripeObject({ metadata: { product: "ads" } })).toBe(false);
  });
});
