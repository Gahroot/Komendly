import { describe, expect, it } from "vitest";
import { retrofitZone } from "./plate";

const W = 64, H = 80;
const make = (busy: (x: number, y: number) => boolean) => {
  const g = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) g[y * W + x] = busy(x, y) ? ((x * 7 + y * 13) % 2 ? 40 : 220) : 235;
  return g;
};

describe("retrofitZone", () => {
  it("keeps the side the old copy sat on when the erased plate is calm there", () => {
    const g = make((_x, y) => y < H * 0.5); // busy top, calm bottom
    const z = retrofitZone([{ x: 0.08, y: 0.62, w: 0.8, h: 0.2 }, { x: 0.08, y: 0.86, w: 0.4, h: 0.05 }], g, W, H, true);
    expect(z.meta.zone).toBe("bottom");
    expect(z.from).toBe("text");
  });
  it("moves to the calm side when the old text sat next to a product (split layout)", () => {
    const g = make((_x, y) => y > H * 0.45 && y < H * 0.85); // product band in the lower half, calm top
    const z = retrofitZone([{ x: 0.2, y: 0.13, w: 0.7, h: 0.25 }, { x: 0.07, y: 0.87, w: 0.8, h: 0.07 }], g, W, H, true);
    expect(z.meta.zone).toBe("top");
    expect(z.from).toBe("calm");
  });
  it("no boxes -> falls back to the calmest side", () => {
    const g = make((_x, y) => y > H * 0.5);
    expect(retrofitZone([], g, W, H, true).meta.zone).toBe("top");
  });
});
