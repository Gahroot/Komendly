import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { resolveFonts } from "../src/modules/ezmotion/fonts";
import { lockedPreview, storyFrame } from "../src/jobs/bonus";
import { crispLogo } from "../src/render/composed/logo-source";
import { sendWeeklyDigests } from "../src/jobs/follow-up-live";
import { LIVE } from "../../src/lib/follow-up/live";

describe("ezmotion resolveFonts", () => {
  it("fetches Google Font woff2 files in parallel, preserves g0/g1 order, and cancels non-ok bodies", async () => {
    const dir = await mkdtemp(join(tmpdir(), "komendly-fonts-"));
    const cancel = vi.fn(async () => {});
    let inFlight = 0;
    let maxInFlight = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL) => {
      const url = String(input);
      if (url.includes("fonts.googleapis.com")) {
        const css = [
          "/* latin */",
          "@font-face { font-family: 'Test Sans'; src: url(https://fonts.gstatic.com/a.woff2) format('woff2'); font-weight: 400; }",
          "/* latin */",
          "@font-face { font-family: 'Test Sans'; src: url(https://fonts.gstatic.com/b.woff2) format('woff2'); font-weight: 700; }",
        ].join("\n");
        return new Response(css, { status: 200 });
      }
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 25));
      inFlight--;
      return new Response(url.endsWith("a.woff2") ? "FONT_A" : "FONT_B", { status: 200 });
    }) as typeof fetch;
    try {
      const res = await resolveFonts([{ family: "Test Sans", role: "heading" }], dir, AbortSignal.timeout(5000), true);
      expect(res.sources["Test Sans"]).toBe("google");
      expect(maxInFlight).toBe(2);
      expect(res.css).toContain("fonts/test-sans-g0.woff2");
      expect(res.css).toContain("fonts/test-sans-g1.woff2");
      expect(await readFile(join(dir, "fonts", "test-sans-g0.woff2"), "utf8")).toBe("FONT_A");
      expect(await readFile(join(dir, "fonts", "test-sans-g1.woff2"), "utf8")).toBe("FONT_B");

      // Non-ok response cancels body cleanly and falls back.
      globalThis.fetch = (async () => ({ ok: false, body: { cancel } }) as unknown as Response) as typeof fetch;
      const fb = await resolveFonts([{ family: "Missing Font", role: "heading" }], dir, AbortSignal.timeout(5000), true);
      expect(fb.sources["Missing Font"]).toBe("fallback");
      expect(cancel).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = origFetch;
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("sharp resolveWithObject helpers", () => {
  it("produces expected dimensions for storyFrame, lockedPreview, and crispLogo", async () => {
    const src = await sharp({ create: { width: 400, height: 500, channels: 4, background: { r: 20, g: 80, b: 200, alpha: 1 } } }).png().toBuffer();
    const story = await storyFrame(src, 360, 640);
    const storyMeta = await sharp(story).metadata();
    expect(storyMeta.width).toBe(360);
    expect(storyMeta.height).toBe(640);

    const preview = await lockedPreview(src, 200);
    expect(preview.width).toBe(200);
    expect(preview.height).toBe(250);
    expect(preview.jpg.length).toBeGreaterThan(0);

    const dir = await mkdtemp(join(tmpdir(), "komendly-logo-"));
    try {
      const logoPath = join(dir, "brand-logo.png");
      await sharp({ create: { width: 320, height: 120, channels: 4, background: { r: 10, g: 10, b: 10, alpha: 1 } } }).png().toFile(logoPath);
      const logo = await crispLogo(logoPath);
      expect(logo?.vector).toBe(false);
      expect(logo?.png.length).toBeGreaterThan(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("sendWeeklyDigests", () => {
  it("batches workspace/owner/unsubscribe lookups and runs weekly rows and 92-day history queries concurrently", async () => {
    let active = 0;
    let maxActive = 0;
    let wsBatchCalls = 0;
    let userBatchCalls = 0;
    const sent: Array<{ to: string; subject: string }> = [];
    const db = {
      adsFeatureFlag: { findUnique: async () => ({ enabled: true }) },
      adsEvent: {
        findMany: async (args: { where: { name?: unknown } }) => {
          if (args.where.name === LIVE.STATE) {
            return [
              { workspaceId: "ws1", props: { revision: 1, status: "active", shopDomain: "a.myshopify.com", activatedAt: 0, rules: {}, sync: { lastAttemptAt: null, lastOkAt: null, failingStep: null, error: null } } },
              { workspaceId: "ws2", props: { revision: 1, status: "active", shopDomain: "b.myshopify.com", activatedAt: 0, rules: {}, sync: { lastAttemptAt: null, lastOkAt: null, failingStep: null, error: null } } },
            ];
          }
          if (args.where.name === "email_unsubscribed") return [{ userId: "u2" }];
          active++;
          maxActive = Math.max(maxActive, active);
          await new Promise((r) => setTimeout(r, 20));
          active--;
          return [];
        },
        createMany: async () => ({ count: 1 }),
      },
      adsWorkspace: {
        findMany: async () => {
          wsBatchCalls++;
          return [{ id: "ws1", ownerId: "u1" }, { id: "ws2", ownerId: "u2" }];
        },
      },
      user: {
        findMany: async () => {
          userBatchCalls++;
          return [{ id: "u1", email: "owner@example.com" }, { id: "u2", email: "unsub@example.com" }];
        },
      },
    };
    const count = await sendWeeklyDigests(db as never, { now: () => Date.UTC(2026, 11, 21), send: async (m) => { sent.push({ to: m.to, subject: m.subject }); } });
    expect(count).toBe(1);
    expect(wsBatchCalls).toBe(1);
    expect(userBatchCalls).toBe(1);
    expect(maxActive).toBe(2);
    expect(sent[0]?.to).toBe("owner@example.com");
  });
});
