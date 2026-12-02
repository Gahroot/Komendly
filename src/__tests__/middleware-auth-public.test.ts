// The password-reset pages and API are reachable signed out (no redirect to sign-in, no 401).
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { middleware } from "../middleware";

const get = (path: string, method = "GET") => middleware(new NextRequest(`https://www.komendly.com${path}`, { method }));

describe("middleware: auth pages and endpoints are public", () => {
  it("lets signed-out visitors open the forgot and reset pages", async () => {
    for (const path of ["/ads/forgot-password", "/ads/reset-password?token=abc.def"]) {
      const res = await get(path);
      expect(res.status, path).toBe(200);
      expect(res.headers.get("location"), path).toBeNull();
    }
  });
  it("lets signed-out callers reach the forgot and reset endpoints (no 401)", async () => {
    for (const path of ["/api/ads/auth/forgot", "/api/ads/auth/reset", "/api/ads/auth/login", "/api/ads/auth/signup"]) {
      const res = await get(path, "POST");
      expect(res.status, path).not.toBe(401);
      expect(res.headers.get("location"), path).toBeNull();
    }
  });
  it("still protects the rest of the ads API", async () => {
    expect((await get("/api/ads/runs", "POST")).status).toBe(401);
  });
});
