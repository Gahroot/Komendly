import { afterEach, describe, expect, it, vi } from "vitest";
import { assertPublicUrl, BlockedUrlError, isBlockedIp, safeFetch } from "../src/net/ssrf";

const pub = async () => ["93.184.216.34"];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ssrf guard", () => {
  it("blocks private/loopback/metadata ranges", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.5.4", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fe80::1", "fd00::1", "::ffff:127.0.0.1"]) {
      expect(isBlockedIp(ip), ip).toBe(true);
    }
    for (const ip of ["93.184.216.34", "8.8.8.8", "2606:4700::1111"]) expect(isBlockedIp(ip), ip).toBe(false);
  });
  it("rejects bad schemes, ports, credentials and hosts", async () => {
    for (const u of ["file:///etc/passwd", "http://x.com:22/", "http://a:b@x.com/", "http://localhost/", "http://foo.railway.internal/", "http://169.254.169.254/latest"]) {
      await expect(assertPublicUrl(u, pub), u).rejects.toBeInstanceOf(BlockedUrlError);
    }
  });
  it("rejects hosts resolving to private IPs (DNS rebinding style)", async () => {
    await expect(assertPublicUrl("https://evil.example/", async () => ["93.184.216.34", "10.0.0.5"])).rejects.toBeInstanceOf(BlockedUrlError);
  });
  it("allows public hosts", async () => {
    await expect(assertPublicUrl("https://example.com/pricing", pub)).resolves.toBeInstanceOf(URL);
  });
  it("cancels response bodies on redirects and oversize guards", async () => {
    const cancelRedirect = vi.fn(async () => undefined);
    const cancelHeader = vi.fn(async () => undefined);
    const cancelStream = vi.fn(async () => undefined);
    const redirectBody = new ReadableStream<Uint8Array>({ cancel: cancelRedirect });
    const headerBody = new ReadableStream<Uint8Array>({ cancel: cancelHeader });
    const streamBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3, 4]));
      },
      cancel: cancelStream,
    });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(redirectBody, { status: 302, headers: { location: "https://example.com/final" } }))
      .mockResolvedValueOnce(new Response("hello world", { status: 200, headers: { "content-type": "text/plain" } }))
      .mockResolvedValueOnce(new Response(headerBody, { status: 200, headers: { "content-length": "999" } }))
      .mockResolvedValueOnce(new Response(streamBody, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const ok = await safeFetch("https://example.com/start", { resolve: pub, maxBytes: 100 });
    expect(ok.url).toBe("https://example.com/final");
    expect(ok.body.toString("utf8")).toBe("hello world");
    expect(cancelRedirect).toHaveBeenCalledTimes(1);

    await expect(safeFetch("https://example.com/big-header", { resolve: pub, maxBytes: 10 })).rejects.toBeInstanceOf(BlockedUrlError);
    expect(cancelHeader).toHaveBeenCalledTimes(1);

    await expect(safeFetch("https://example.com/big-stream", { resolve: pub, maxBytes: 2 })).rejects.toBeInstanceOf(BlockedUrlError);
    expect(cancelStream).toHaveBeenCalledTimes(1);
  });
});
