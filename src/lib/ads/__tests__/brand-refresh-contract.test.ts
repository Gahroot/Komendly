// "Update from my website" contract: payload, result shapes, plain-words labels and summary. Pure, no database.
import { describe, expect, it } from "vitest";
import {
  BRAND_REFRESH_ERROR_CODES,
  BRAND_REFRESH_FIELDS,
  BRAND_REFRESH_FIELD_LABELS,
  BRAND_REFRESH_JOB_PRIORITY,
  BRAND_REFRESH_JOB_TYPE,
  BRAND_REFRESH_MAX_ATTEMPTS,
  BRAND_REFRESH_RATE,
  BrandRefreshResultSchema,
  buildBrandRefreshPayload,
  changeLabel,
  parseBrandRefreshPayload,
  refreshErrorText,
  summarizeRefresh,
} from "../brand-refresh-contract";

describe("payload", () => {
  it("is {brandId, refreshId, requestedBy} and nothing about a run", () => {
    const p = buildBrandRefreshPayload({ brandId: "b1", refreshId: "r_1-A", requestedBy: "u1" });
    expect(p).toEqual({ brandId: "b1", refreshId: "r_1-A", requestedBy: "u1" });
    expect(parseBrandRefreshPayload(p)).toEqual(p);
    expect(BRAND_REFRESH_JOB_TYPE).toBe("brand_refresh");
  });
  it("refuses a missing brand, a missing requester, or an id that is not safe in a key", () => {
    expect(() => parseBrandRefreshPayload({ refreshId: "r1", requestedBy: "u" })).toThrow();
    expect(() => parseBrandRefreshPayload({ brandId: "b", refreshId: "r1" })).toThrow();
    expect(() => parseBrandRefreshPayload({ brandId: "b", refreshId: "a/b", requestedBy: "u" })).toThrow();
  });
});

describe("result", () => {
  const ok = { ok: true, refreshId: "r1", changed: [{ field: "logoKey", label: "logo" }], kept: [{ field: "mainOffer", label: "offer" }], unchanged: false, readAt: "2026-12-01T12:00:00.000Z" };
  it("accepts a finished read and a plain failure, nothing else", () => {
    expect(BrandRefreshResultSchema.safeParse(ok).success).toBe(true);
    for (const code of BRAND_REFRESH_ERROR_CODES) expect(BrandRefreshResultSchema.safeParse({ ok: false, refreshId: "r1", code, message: "m" }).success).toBe(true);
    expect(BrandRefreshResultSchema.safeParse({ ok: false, refreshId: "r1", code: "boom", message: "m" }).success).toBe(false);
    expect(BrandRefreshResultSchema.safeParse({ ...ok, changed: [{ field: "password", label: "x" }] }).success).toBe(false);
    expect(BrandRefreshResultSchema.safeParse({ ok: true, refreshId: "r1" }).success).toBe(false);
  });
  it("the failure codes are the three the brief names", () => {
    expect([...BRAND_REFRESH_ERROR_CODES]).toEqual(["site_unreachable", "nothing_found", "failed"]);
  });
});

describe("plain words", () => {
  it("every field a person sees has a label", () => {
    for (const f of BRAND_REFRESH_FIELDS) expect(BRAND_REFRESH_FIELD_LABELS[f].length).toBeGreaterThan(2);
    expect(BRAND_REFRESH_FIELD_LABELS.logoKey).toBe("logo");
    expect(BRAND_REFRESH_FIELD_LABELS.mainOffer).toBe("offer");
  });
  it("counts what is new, singular and plural", () => {
    expect(changeLabel("facts", 3)).toBe("3 new facts");
    expect(changeLabel("colors", 1)).toBe("1 new colour");
    expect(changeLabel("colors", 2)).toBe("2 new colours");
    expect(changeLabel("logoKey")).toBe("logo");
    expect(changeLabel("audience", 5)).toBe("audience"); // a text field has no count
    expect(changeLabel("facts", 0)).toBe("facts"); // reworded, nothing added
  });
  it("every failure says nothing was changed, names the site, and shows no technical words", () => {
    for (const code of BRAND_REFRESH_ERROR_CODES) {
      const t = refreshErrorText(code, "brightsmile.com");
      expect(t).toMatch(/as you left it/);
      expect(t).not.toMatch(/crawl|browser|timeout|error code|exception/i);
    }
    expect(refreshErrorText("site_unreachable", "brightsmile.com")).toContain("brightsmile.com");
    expect(refreshErrorText("nothing_found")).toContain("your website");
  });
  it("summarises as the brief words it", () => {
    const base = { ok: true as const, refreshId: "r", readAt: "x", unchanged: false };
    expect(summarizeRefresh({ ...base, changed: [{ field: "logoKey", label: "logo" }, { field: "colors", label: "2 new colours" }, { field: "facts", label: "3 new facts" }], kept: [{ field: "mainOffer", label: "offer" }, { field: "audience", label: "audience" }] })).toEqual({
      headline: "Updated: logo, 2 new colours, 3 new facts.",
      kept: "Kept what you edited: offer, audience.",
    });
    expect(summarizeRefresh({ ...base, unchanged: true, changed: [], kept: [] })).toEqual({ headline: "Nothing new on your site.", kept: null });
  });
});

describe("limits", () => {
  it("3 per website and 10 per workspace a day, two tries, below paid work", () => {
    expect(BRAND_REFRESH_RATE.perBrand).toEqual({ limit: 3, windowSeconds: 86400 });
    expect(BRAND_REFRESH_RATE.perWorkspace).toEqual({ limit: 10, windowSeconds: 86400 });
    expect(BRAND_REFRESH_MAX_ATTEMPTS).toBe(2);
    expect(BRAND_REFRESH_JOB_PRIORITY).toBeLessThan(10);
  });
  it("no copy promises results or mentions credits being spent", () => {
    const all = [...BRAND_REFRESH_ERROR_CODES.map((c) => refreshErrorText(c, "x.com")), ...Object.values(BRAND_REFRESH_FIELD_LABELS)].join(" ");
    expect(all).not.toMatch(/unlimited|leads|sales|ROI|watermark/i);
  });
});
