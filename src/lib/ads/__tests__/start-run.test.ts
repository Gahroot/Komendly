import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { clearPendingRun, readPendingRun, savePendingRun } from "../run-client";
import { adsStartHref, loginRedirectHref, pendingStorageAction, readQueryPendingRun, resolvePendingRun, samePendingRun } from "../start-run";

const read = (f: string) => readFileSync(join(process.cwd(), f), "utf8");

function withFakeWindow(run: (store: Map<string, string>) => void) {
  const store = new Map<string, string>();
  const prev = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    },
  };
  try {
    run(store);
  } finally {
    if (prev === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = prev;
  }
}

describe("resolvePendingRun", () => {
  it("gives explicit ?url= precedence over stale localStorage", () => {
    const res = resolvePendingRun(
      new URLSearchParams("url=https%3A%2F%2Fnewstore.com%2Fp&goal=sales"),
      { url: "https://old-blocked.com", goal: "leads" },
    );
    expect(res).toEqual({ pending: { url: "https://newstore.com/p", goal: "sales" }, source: "query" });
  });

  it("ignores blank/whitespace ?url= and falls back cleanly", () => {
    expect(readQueryPendingRun(new URLSearchParams("url=%20%20&goal=auto"))).toBeNull();
    expect(resolvePendingRun(new URLSearchParams("url=  "), { url: "stored.com", goal: "auto" })).toEqual({
      pending: { url: "stored.com", goal: "auto" },
      source: "storage",
    });
    expect(resolvePendingRun(new URLSearchParams(), { url: "  " })).toEqual({ pending: null, source: "none" });
  });

  it("compares normalized pending runs reliably", () => {
    expect(samePendingRun({ url: " a.com ", goal: "auto" }, { url: "a.com", goal: "auto" })).toBe(true);
    expect(samePendingRun({ url: "a.com" }, { url: "b.com" })).toBe(false);
    expect(samePendingRun({ url: "a.com", goal: "leads" }, { url: "a.com", goal: "sales" })).toBe(false);
  });
});

describe("adsStartHref and loginRedirectHref", () => {
  it("preserves website and goal in /ads/start?url=...&goal=...", () => {
    expect(adsStartHref({ url: " https://shop.com/x?a=1 ", goal: "leads" })).toBe("/ads/start?url=https%3A%2F%2Fshop.com%2Fx%3Fa%3D1&goal=leads");
    expect(adsStartHref({ url: "shop.com" })).toBe("/ads/start?url=shop.com");
    expect(adsStartHref({ url: "  " })).toBe("/ads/start");
  });

  it("keeps ?url= and ?goal= across a 401 redirect to /ads/login", () => {
    const next = new URL(loginRedirectHref({ url: "https://shop.com", goal: "auto" }), "https://www.komendly.com").searchParams.get("next");
    expect(next).toBe("/ads/start?url=https%3A%2F%2Fshop.com&goal=auto");
  });
});

describe("pendingStorageAction", () => {
  it("keeps storage when resuming login, email verification, or transient 5xx/network retries", () => {
    expect(pendingStorageAction({ status: 401, code: "unauthorized" })).toBe("keep");
    expect(pendingStorageAction({ status: 403, code: "email_unverified" })).toBe("keep");
    expect(pendingStorageAction({ status: 400, code: "disposable_email" })).toBe("keep");
    expect(pendingStorageAction({ status: 402, code: "ip_used", data: { unlock: "verify_email" } })).toBe("keep");
    expect(pendingStorageAction({ status: 500, code: "server_error" })).toBe("keep");
    expect(pendingStorageAction({ status: 0, code: "network" })).toBe("keep");
  });

  it("clears storage on billing blocks, hard ip blocks, and deterministic 4xx validation errors", () => {
    for (const err of [
      { status: 402, code: "domain_used" },
      { status: 402, code: "device_used" },
      { status: 402, code: "trial_used" },
      { status: 402, code: "insufficient_credits" },
      { status: 402, code: "ip_used", data: {} },
      { status: 400, code: "invalid_url" },
      { status: 403, code: "suspended" },
      null,
    ]) {
      expect(pendingStorageAction(err)).toBe("clear");
    }
  });
});

describe("end-to-end customer pending-run journeys (with real localStorage adapter)", () => {
  it("direct link overrides un-cleared storage, and deterministic failure clears storage before Add a client or /verify-email", () => {
    withFakeWindow(() => {
      savePendingRun({ url: "https://old-site.com", goal: "leads" });
      const queryParams = new URLSearchParams("url=https%3A%2F%2Fshopify-store.com%2Fproducts%2Fsoap&goal=auto");
      const stored = readPendingRun();
      const resolved = resolvePendingRun(queryParams, stored);
      expect(resolved).toEqual({
        pending: { url: "https://shopify-store.com/products/soap", goal: "auto" },
        source: "query",
      });
      if (resolved.source === "query" && stored && !samePendingRun(stored, resolved.pending)) clearPendingRun();
      expect(readPendingRun()).toBeNull();

      // If /api/ads/runs rejects with email_unverified, pending run is saved so /verify-email resumes the exact URL:
      if (pendingStorageAction({ status: 403, code: "email_unverified" }) === "keep") savePendingRun(resolved.pending!);
      expect(adsStartHref(readPendingRun()!)).toBe("/ads/start?url=https%3A%2F%2Fshopify-store.com%2Fproducts%2Fsoap&goal=auto");

      // If /api/ads/runs then rejects with domain_used, storage clears so bare /ads/start ("Add a client") asks for a fresh site:
      if (pendingStorageAction({ status: 402, code: "domain_used" }) === "clear") clearPendingRun();
      expect(resolvePendingRun(new URLSearchParams(), readPendingRun())).toEqual({ pending: null, source: "none" });
    });
  });
});

describe("regression wiring across /ads/start, upsell, verify-email, and run describe", () => {
  it("StartRunRunner resolves query before storage, preserves URL on 401, syncs storage lifecycle, and renders an inline URL form when no run is pending", () => {
    const code = read("src/components/ads/start-run-runner.tsx");
    expect(code).toContain("resolvePendingRun");
    expect(code).not.toContain("readPendingRun() ?? fromQuery");
    expect(code).toContain("loginRedirectHref");
    expect(code).toContain("pendingStorageAction");
    expect(code).toContain("AdsUrlForm");
  });

  it("StartRunUpsell clears pending run on account switch and navigation away", () => {
    const code = read("src/components/ads/start-run-upsell.tsx");
    expect(code).toContain("clearPendingRun");
    expect(code.indexOf("clearPendingRun()")).toBeLessThan(code.indexOf('"/api/auth/logout"'));
    expect(code).toContain("onClick={() => clearPendingRun()}");
  });

  it("VerifyEmailConfirm passes explicit ?url= in /ads/start link when pending run exists", () => {
    const code = read("src/components/ads/verify-email-confirm.tsx");
    expect(code).toContain("adsStartHref");
  });

  it("RunDescribeForm preserves runId in 401 redirect next param", () => {
    const code = read("src/components/ads/run-describe-form.tsx");
    expect(code).toContain("/ads/runs/${runId}");
  });
});
