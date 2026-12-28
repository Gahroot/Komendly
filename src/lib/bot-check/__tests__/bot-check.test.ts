import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ check: vi.fn(), flag: vi.fn(), create: vi.fn(), user: vi.fn() }));
vi.mock("botid/server", () => ({ checkBotId: h.check }));
vi.mock("@/lib/prisma", () => ({ prisma: { adsFeatureFlag: { findUnique: h.flag }, adsEvent: { create: h.create }, user: { findUnique: h.user } } }));
import { BOT_PROTECTED } from "../paths";
import { botDetected } from "../server";

const req = new Request("https://www.komendly.com/x", { method: "POST", headers: { "x-forwarded-for": "185.220.101.1, 10.0.0.1", "user-agent": "bot" } });

describe("botDetected", () => {
  beforeEach(() => { h.check.mockReset().mockResolvedValue({ isBot: true }); h.flag.mockReset().mockResolvedValue(null); h.create.mockReset().mockResolvedValue({}); });

  it("blocks a bot and records where, without an email", async () => {
    expect(await botDetected(req, "signup")).toBe(true);
    expect(h.create).toHaveBeenCalledWith({ data: { name: "bot_blocked", props: { where: "signup", ip: "185.220.101.1", ua: "bot" } } });
  });
  it("lets people through and records nothing", async () => {
    h.check.mockResolvedValue({ isBot: false });
    expect(await botDetected(req, "signup")).toBe(false);
    expect(h.create).not.toHaveBeenCalled();
  });
  it("fails open when the check errors, and when the off switch is set", async () => {
    h.check.mockRejectedValueOnce(new Error("down"));
    expect(await botDetected(req, "checkout")).toBe(false);
    h.flag.mockResolvedValue({ enabled: false });
    expect(await botDetected(req, "checkout")).toBe(false);
  });
  it("checkout: a confirmed email is never blocked, an unconfirmed one is", async () => {
    h.user.mockResolvedValueOnce({ emailVerifiedAt: new Date() }).mockResolvedValueOnce({ emailVerifiedAt: null });
    expect(await botDetected(req, "checkout", "u1")).toBe(false);
    expect(await botDetected(req, "checkout", "u1")).toBe(true);
  });
  it("every route that calls it is on the browser's protected list", () => {
    const shared = readFileSync("src/lib/ads/ads-checkout.ts", "utf8"); // both checkout routes run this
    expect(shared).toContain("await botDetected(request");
    for (const { path } of BOT_PROTECTED) expect(readFileSync(`src/app${path}/route.ts`, "utf8"), path).toMatch(/await (botDetected|adsCheckout)\(\s*request/);
  });
});
