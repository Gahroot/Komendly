import { describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Limiter } from "../src/providers/limiter";
import { CodexAuth } from "../src/providers/codex-auth";
import { OpenAIProvider } from "../src/providers/openai";
import { renderWithRetries } from "../src/studio/render-retry";
import { falUpload } from "../src/testimonial/fal-queue";
import { realMedia } from "../src/testimonial/media";

describe("PR7 engine reliability guards", () => {
  it("Limiter.acquire aborts queued waiters immediately and rejects pre-aborted signals", async () => {
    const lim = new Limiter({ maxConcurrent: 1, maxPerWindow: 10, windowMs: 10_000 });
    let release!: () => void;
    const hold = lim.run(() => new Promise<void>((r) => { release = r; }));

    const ac = new AbortController();
    const queued = lim.run(async () => "should-not-run", ac.signal);
    ac.abort(new Error("cancelled"));
    await expect(queued).rejects.toThrow("cancelled");

    const pre = new AbortController();
    pre.abort(new Error("already-aborted"));
    await expect(lim.run(async () => "never", pre.signal)).rejects.toThrow("already-aborted");

    release();
    await hold;
    expect(await lim.run(async () => "ok")).toBe("ok");
  });

  it("CodexAuth validates refresh payload, clears lastError on adopt, and cancels error body", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "codex-auth-pr7-"));
    try {
      const storePath = path.join(dir, "auth.json");
      let cancelled = false;
      const badFetch = async () =>
        ({
          ok: false,
          status: 401,
          body: { cancel: async () => { cancelled = true; } },
        }) as unknown as Response;
      const auth = new CodexAuth({
        authJson: JSON.stringify({ accessToken: "a1", refreshToken: "r1", expiresAt: 1 }),
        tokenStore: storePath,
        fetchImpl: badFetch as unknown as typeof fetch,
        now: () => 1_000,
      });
      await expect(auth.refresh()).rejects.toThrow(/401/);
      expect(cancelled).toBe(true);
      expect((await auth.health()).ok).toBe(false);

      const adopted = await auth.adopt({ accessToken: "a2", refreshToken: "r2", expiresAt: 10_000_000 });
      expect(adopted).toBe(true);
      expect((await auth.health()).ok).toBe(true);
      expect(JSON.parse(readFileSync(storePath, "utf8")).refreshToken).toBe("r2");

      const invalidAuth = new CodexAuth({
        authJson: JSON.stringify({ accessToken: "a1", refreshToken: "r1", expiresAt: 1 }),
        fetchImpl: (async () => new Response(JSON.stringify({ access_token: "x" }), { status: 200 })) as unknown as typeof fetch,
        now: () => 1_000,
      });
      await expect(invalidAuth.refresh()).rejects.toThrow(/invalid payload/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("OpenAIProvider adds default timeout and pauses limiter on 429 for images/edits", async () => {
    const lim = new Limiter({ maxConcurrent: 2, maxPerWindow: 10, windowMs: 60_000 });
    const signals: Array<AbortSignal | null | undefined> = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (_u, init) => {
      signals.push(init?.signal);
      return new Response("rate limited", { status: 429 });
    }) as typeof fetch;
    try {
      const p = new OpenAIProvider({
        apiKey: "sk-test",
        textModel: "m-text",
        imageModel: "m-img",
        prices: {} as never,
        limiter: lim,
      });
      await expect(
        p.image({ prompt: "hi", size: "1024x1024", references: [{ mediaType: "image/png", base64: "AA==" }] }),
      ).rejects.toThrow(/rate limit/i);
      expect(signals[0]).toBeInstanceOf(AbortSignal);
      expect(lim.pausedUntilTs).toBeGreaterThan(Date.now());
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("renderWithRetries wakes immediately when aborted during retry backoff", async () => {
    const ac = new AbortController();
    const t0 = Date.now();
    let calls = 0;
    const out = await renderWithRetries(
      async () => {
        calls++;
        setTimeout(() => ac.abort(), 15);
        return { code: 1, stdout: "", stderr: "boom" };
      },
      { signal: ac.signal },
    );
    expect(calls).toBe(1);
    expect(out.code).toBe(1);
    expect(Date.now() - t0).toBeLessThan(1_000);
  });

  it("falUpload and realMedia.download cancel unread non-OK response bodies and attach timeout signals", async () => {
    let initCancelled = false;
    let initSignal: AbortSignal | undefined;
    await expect(
      falUpload(Buffer.from("x"), "image/png", "x.png", {
        env: { FAL_KEY: "k" },
        fetchImpl: (async (_u, init) => {
          initSignal = init?.signal ?? undefined;
          return { ok: false, status: 500, body: { cancel: async () => { initCancelled = true; } } } as unknown as Response;
        }) as typeof fetch,
      }),
    ).rejects.toThrow(/500/);
    expect(initCancelled).toBe(true);
    expect(initSignal).toBeInstanceOf(AbortSignal);

    let dlCancelled = false;
    let dlSignal: AbortSignal | undefined;
    const media = realMedia((async (_u, init) => {
      dlSignal = init?.signal ?? undefined;
      return { ok: false, status: 404, body: { cancel: async () => { dlCancelled = true; } } } as unknown as Response;
    }) as typeof fetch);
    await expect(media.download("https://example.com/v.mp4", "/tmp/unused-pr7.mp4")).rejects.toThrow(/404/);
    expect(dlCancelled).toBe(true);
    expect(dlSignal).toBeInstanceOf(AbortSignal);
  });
});
