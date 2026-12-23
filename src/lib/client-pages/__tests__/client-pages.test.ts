import { beforeEach, describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ first: vi.fn(), create: vi.fn(), mail: vi.fn(), limit: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { adsEvent: { findFirst: h.first, create: h.create } } }));
vi.mock("@/lib/ads/mailer", () => ({ sendAdsMail: h.mail }));
vi.mock("@/lib/ads/abuse", () => ({ rateLimit: h.limit }));
vi.mock("@/lib/growth/organic/brand-preview-server", () => ({ fetchSiteHtml: vi.fn() }));
import { POST } from "@/app/api/lp/[slug]/route";
import { ClientPage, contrast, inkOn, videoEmbed } from "../contract";
import { checkedWords, shortName } from "../generate";
import { renderClientPage } from "../render";

const page = ClientPage.parse({ slug: "acme", name: "Acme", siteUrl: "https://acme.com/", color: "#ffd400", leadEmail: "owner@acme.com", who: "Homeowners:", promise: "A new roof", cta: "Get a quote" });
const row = (status: string) => ({ createdAt: new Date(), props: { slug: "acme", status, page } });
const lead = { name: "Jo Lee", phone: "5551234567", email: "jo@x.com" };
const post = (b: object) => POST(new Request("https://x.co", { method: "POST", body: JSON.stringify(b) }), { params: Promise.resolve({ slug: "acme" }) });

describe("client landing pages", () => {
  beforeEach(() => { h.first.mockReset().mockResolvedValue(row("live")); h.create.mockReset().mockResolvedValue({}); h.mail.mockReset().mockResolvedValue("sent"); h.limit.mockReset().mockResolvedValue(true); });

  it("carries no Komendly branding or tracking, and only the client's pixel", () => {
    const html = renderClientPage({ ...page, pixelId: "123456789012" });
    expect(html).not.toMatch(/komendly|gtag|2076490092891007/i);
    expect(html).toContain("123456789012");
    expect(renderClientPage({ ...page, pixelId: "123456789012" }, { preview: true })).not.toContain("fbevents");
  });
  it("escapes everything a person or the AI typed", () => {
    const x = `"><script>alert(1)</script>`;
    const html = renderClientPage({ ...page, name: x, promise: x, pains: [x], steps: [{ title: x, detail: x }], reviews: [{ quote: x, name: x }], faqs: [{ q: x, a: x }] });
    expect(html).not.toContain("<script>alert");
  });
  it("refuses unknown video hosts and script links", () => {
    expect(videoEmbed("https://youtu.be/dQw4w9WgXcQ")?.src).toContain("youtube-nocookie.com/embed/dQw4w9WgXcQ");
    expect(videoEmbed("https://vimeo.com/1252037135/abc123")?.src).toBe("https://player.vimeo.com/video/1252037135?h=abc123");
    expect(videoEmbed("https://evil.com/embed/1")).toBeNull();
    expect(ClientPage.safeParse({ ...page, privacyUrl: "javascript:alert(1)" }).success).toBe(false);
  });
  it("keeps button text readable on any brand colour", () => {
    for (const c of ["#ffd400", "#0b2a6b", "#808080", "#ff0000", "#ffffff"]) expect(contrast(c, inkOn(c))).toBeGreaterThanOrEqual(4.5);
  });
  it("drops prices the website never mentioned", () => {
    const w = checkedWords({ who: "a", promise: "Only $99 today", intro: "From $37", painTitle: "", pains: ["50% off", "Too slow"], steps: [], includes: [], faqs: [], cta: "Book", videoScript: "" }, "Delivery from $37");
    expect(w.promise).toBe(""); expect(w.intro).toBe("From $37"); expect(w.pains).toEqual(["Too slow"]);
  });
  it("shortens a name taken from a page title", () => {
    expect(shortName("Bringit | Luggage Delivery", "bringit.cool")).toBe("Bringit");
    expect(shortName("Coca-Cola", "x.com")).toBe("Coca-Cola");
  });
  it("saves a lead, then emails the client and Nolan", async () => {
    expect((await post(lead)).status).toBe(200);
    expect(h.create).toHaveBeenCalledOnce();
    expect(h.mail.mock.calls.map((c) => c[0].to)).toEqual(["owner@acme.com", "nolan@prestyj.com"]);
    h.mail.mockRejectedValue(new Error("smtp")); expect((await post(lead)).status).toBe(200);
  });
  it("saves nothing for bots, floods, bad input or a page that is down", async () => {
    expect((await post({ ...lead, company: "x" })).status).toBe(200);
    expect((await post({ ...lead, phone: "" })).status).toBe(400);
    h.limit.mockResolvedValueOnce(false); expect((await post(lead)).status).toBe(429);
    h.first.mockResolvedValue(row("off")); expect((await post(lead)).status).toBe(404);
    expect(h.create).not.toHaveBeenCalled(); expect(h.mail).not.toHaveBeenCalled();
  });
  it("tells the visitor when a lead could not be saved", async () => {
    h.create.mockRejectedValue(new Error("db")); expect((await post(lead)).status).toBe(500);
  });
});
