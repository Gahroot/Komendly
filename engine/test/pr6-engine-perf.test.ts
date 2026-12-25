import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { successTick } from "../src/customersuccess/success";
import type { CsDeps } from "../src/customersuccess/loop";
import { pingIndexNow } from "../src/growth/industry-examples";
import { overlayLogo } from "../src/render/composed/logo-overlay";

describe("PR6 engine performance & reliability guards", () => {
  it("overlayLogo produces a valid placed chip logo without redundant decode on low-contrast backgrounds", async () => {
    const dir = mkdtempSync(join(tmpdir(), "logo-perf-"));
    try {
      const ad = await sharp({ create: { width: 1024, height: 1024, channels: 4, background: { r: 245, g: 245, b: 245, alpha: 1 } } }).png().toBuffer();
      const logo = await sharp({ create: { width: 220, height: 80, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } }).png().toBuffer();
      const lp = join(dir, "logo.png");
      writeFileSync(lp, logo);
      const res = await overlayLogo(ad, lp, { brandName: "Acme", textBoxes: [{ x: 0.05, y: 0.05, w: 0.7, h: 0.12 }] });
      expect(res.corner).toBe("bl");
      expect(res.chip).toBe(true);
      expect(res.kind).toBe("file");
      const meta = await sharp(res.png).metadata();
      expect(meta.width).toBe(1024);
      expect(meta.height).toBe(1024);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("pingIndexNow passes an AbortSignal timeout and cancels unread response bodies", async () => {
    let cancelled = 0;
    let sawSignal = false;
    const ok = await pingIndexNow(["https://www.komendly.com/ad-examples/roofing"], vi.fn(async (_url, init) => {
      sawSignal = init?.signal instanceof AbortSignal;
      return { ok: true, status: 200, body: { cancel: async () => { cancelled++; } } } as unknown as Response;
    }));
    expect(ok).toBe(true);
    expect(sawSignal).toBe(true);
    expect(cancelled).toBe(1);
  });

  it("successTick writes cluster findings concurrently alongside the run event", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const db = {
      adsEvent: {
        findFirst: async () => null,
        findMany: async () => [],
        create: async () => {
          inFlight++;
          maxInFlight = Math.max(maxInFlight, inFlight);
          await new Promise((r) => setTimeout(r, 10));
          inFlight--;
          return { id: "e" };
        },
      },
      adJob: {
        findMany: async () => [
          { id: "j1", type: "render", lastError: "stripe webhook error", updatedAt: new Date("2026-12-24T12:00:00Z") },
          { id: "j2", type: "render", lastError: "meta token expired", updatedAt: new Date("2026-12-24T12:00:00Z") },
        ],
      },
      adsRefund: { findMany: async () => [] },
    } as unknown as CsDeps["db"];
    const count = await successTick({ db, provider: null } as unknown as CsDeps, new Date("2026-12-25T05:00:00Z"));
    expect(count).toBeGreaterThanOrEqual(1);
    expect(maxInFlight).toBeGreaterThanOrEqual(2);
  });
});
