import { lookup } from "node:dns";
import { request } from "node:https";
import { isIP } from "node:net";
import { isBlockedIp } from "../net/ssrf";
import { httpsUrl } from "../../../src/lib/reference-library/contracts";

/** Only public IPv4 on configured HTTPS origins, no retries or redirects. DNS is checked in the socket lookup, not in a separate preflight. */
export async function readPublisherUrl(raw: string, approved: readonly string[], maxBytes: number, signal: AbortSignal): Promise<{ body: Buffer; contentType: string }> {
  const url = new URL(httpsUrl.parse(raw));
  if (isIP(url.hostname) || !approved.includes(url.origin)) throw new Error("unapproved_origin");
  return new Promise((resolve, reject) => {
    const response = request(url, {
      method: "GET", agent: false, family: 4, signal,
      lookup(host, _options, done) {
        lookup(host, { all: true, family: 4 }, (error, addresses) => {
          if (error || !addresses.length || addresses.some(({ address }) => isBlockedIp(address) || address.startsWith("192.0.0."))) {
            done(new Error("publisher_dns_unavailable"), "", 4);
          } else {
            done(null, addresses[0]!.address, 4);
          }
        });
      },
      headers: { "User-Agent": "KomendlyReferenceLibrary/1.0", "Accept-Encoding": "identity" },
    }, (res) => {
      if (res.statusCode !== 200) { res.destroy(); reject(new Error(`publisher_http_${res.statusCode ?? "unknown"}`)); return; }
      if (Number(res.headers["content-length"] ?? 0) > maxBytes) { res.destroy(); reject(new Error("publisher_response_too_large")); return; }
      const chunks: Buffer[] = [];
      let bytes = 0;
      res.on("error", reject);
      res.on("data", (part: Buffer) => {
        bytes += part.length;
        if (bytes > maxBytes) { res.destroy(new Error("publisher_response_too_large")); return; }
        chunks.push(part);
      });
      res.on("end", () => resolve({ body: Buffer.concat(chunks), contentType: (res.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase() }));
    });
    response.on("error", reject);
    response.end();
  });
}
