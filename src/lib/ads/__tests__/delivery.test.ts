import { describe, expect, it, vi } from "vitest";
import { adsNeedingRestore, hasNoFiles, isMissingObjectError, isTransientStorageError, missingFilesNote, RESTORE_PRIORITY, RESTORE_REASON, withRetry } from "../delivery";
import { retrySrc } from "../media-retry";

const ad = (id: string, status: string, ratios: string[], visualBrief: unknown = {}) => ({ id, status, visualBrief, assets: ratios.map((ratio) => ({ ratio })) });

describe("adsNeedingRestore", () => {
  it("picks ready ads with no files (a preview poster alone doesn't count)", () => {
    const ads = [ad("a", "ready", ["4:5", "1:1"]), ad("b", "ready", []), ad("c", "ready", ["preview"]), ad("d", "rendering", []), ad("e", "failed", [])];
    expect(adsNeedingRestore(ads)).toEqual(["b", "c"]);
    expect(hasNoFiles(ads[2]!)).toBe(true);
  });

  it("adds ads whose objects 404'd, but never unsettled ones", () => {
    const ads = [ad("a", "ready", ["4:5"]), ad("b", "planned", ["4:5"])];
    expect(adsNeedingRestore(ads, new Set(["a", "b"]))).toEqual(["a"]);
  });

  it("holds a bonus story until the ad it is framed from has files again (engine rule)", () => {
    const story = ad("s", "ready", [], { locked: true, bonusKind: "story", bonusOf: "a" });
    expect(adsNeedingRestore([ad("a", "ready", []), story])).toEqual(["a"]);
    expect(adsNeedingRestore([ad("a", "ready", ["4:5"]), story])).toEqual(["s"]);
  });

  it("uses the engine's restore reason and paid priority", () => {
    expect(RESTORE_REASON).toBe("assets_expired_restore");
    expect(RESTORE_PRIORITY).toBe(120);
  });
});

describe("S3 error classes", () => {
  it("missing objects are not retried; 5xx, throttling and network errors are", () => {
    expect(isMissingObjectError({ name: "NoSuchKey" })).toBe(true);
    expect(isMissingObjectError({ name: "NotFound", $metadata: { httpStatusCode: 404 } })).toBe(true);
    expect(isTransientStorageError({ name: "NoSuchKey" })).toBe(false);
    expect(isTransientStorageError({ name: "AccessDenied", $metadata: { httpStatusCode: 403 } })).toBe(false);
    expect(isTransientStorageError({ name: "AbortError" })).toBe(false);
    expect(isTransientStorageError(new Error("Missing env S3_BUCKET"))).toBe(false);
    expect(isTransientStorageError({ name: "InternalError", $metadata: { httpStatusCode: 503 } })).toBe(true);
    expect(isTransientStorageError({ name: "SlowDown", $metadata: { httpStatusCode: 429 } })).toBe(true);
    expect(isTransientStorageError(new Error("socket hang up"))).toBe(true);
  });
});

describe("withRetry", () => {
  const sleep = vi.fn(async () => undefined);
  it("retries transient errors and returns the first success", async () => {
    let n = 0;
    const out = await withRetry(async () => {
      n++;
      if (n < 3) throw Object.assign(new Error("503"), { $metadata: { httpStatusCode: 503 } });
      return "ok";
    }, { sleep });
    expect(out).toBe("ok");
    expect(n).toBe(3);
  });

  it("gives up at once on a missing object, and after the last attempt otherwise", async () => {
    let n = 0;
    await expect(withRetry(async () => { n++; throw { name: "NoSuchKey" }; }, { sleep })).rejects.toEqual({ name: "NoSuchKey" });
    expect(n).toBe(1);
    n = 0;
    await expect(withRetry(async () => { n++; throw new Error("reset"); }, { sleep, attempts: 2 })).rejects.toThrow("reset");
    expect(n).toBe(2);
  });
});

describe("missingFilesNote / retrySrc", () => {
  it("lists what's missing and says it is being re-created (no dead 'no assets')", () => {
    const note = missingFilesNote(["ad-01-x-4x5.png"], 1);
    expect(note).toContain("- ad-01-x-4x5.png");
    expect(note).toMatch(/re-creating/);
    expect(note).not.toMatch(/no assets|verif/i);
  });

  it("retries the preview through ?check=1", () => {
    expect(retrySrc("/api/ads/assets/a/preview", 0)).toBe("/api/ads/assets/a/preview");
    expect(retrySrc("/api/ads/assets/a/preview", 1)).toBe("/api/ads/assets/a/preview?check=1");
    expect(retrySrc("/api/ads/assets/a/preview?blur=1", 1)).toBe("/api/ads/assets/a/preview?blur=1&check=1");
  });
});
