// Robots-aware, rate-limited GET for the intent/signal fetchers. User-Agent identifies Komendly. A path disallowed for
// `*` or KomendlyBot in the host's robots.txt is NOT fetched (returns status 403 "robots"); robots.txt is cached per host.
import { assertPublicUrl, BlockedUrlError, type Resolver } from "../../engine/src/net/ssrf";
import { robotsAllows, UA, type SiteFetch } from "./site-signals";

const MAX_BODY_BYTES = 2_000_000;
const MAX_REDIRECTS = 5;

async function readCappedText(r: Response, maxBytes: number): Promise<string> {
  if (!r.body || typeof r.body.getReader !== "function") {
    return (await r.text()).slice(0, maxBytes);
  }
  const reader = r.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const room = maxBytes - total;
      if (value.byteLength >= room) {
        if (room > 0) chunks.push(value.subarray(0, room));
        total += room;
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total).toString("utf8");
}

export function politeFetch(o: { gapMs?: number; timeoutMs?: number; fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void>; resolve?: Resolver } = {}): SiteFetch {
  const f = o.fetchImpl ?? fetch;
  const checkPublic = !o.fetchImpl || Boolean(o.resolve);
  const gap = o.gapMs ?? 1500;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms)));
  const robots = new Map<string, string | null>();
  const get = async (url: string, onlyOk = false) => {
    const signal = AbortSignal.timeout(o.timeoutMs ?? 12_000);
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (checkPublic) await assertPublicUrl(current, o.resolve);
      const r = await f(current, { headers: { "user-agent": UA, accept: "application/json, application/rss+xml, text/html, */*" }, signal, redirect: "manual" });
      const loc = r.status >= 300 && r.status < 400 ? r.headers?.get?.("location") : null;
      if (loc) {
        void r.body?.cancel?.().catch(() => undefined);
        current = new URL(loc, current).toString();
        continue;
      }
      if (onlyOk && r.status !== 200) {
        void r.body?.cancel?.().catch(() => undefined);
        return { status: r.status, text: "" };
      }
      return { status: r.status, text: await readCappedText(r, MAX_BODY_BYTES) };
    }
    throw new BlockedUrlError("too many redirects");
  };
  return async (url) => {
    const u = new URL(url);
    if (u.pathname !== "/robots.txt" && !robots.has(u.origin)) {
      const r = await get(`${u.origin}/robots.txt`, true).catch(() => null);
      if (robots.size >= 500) {
        const oldest = robots.keys().next().value;
        if (oldest !== undefined) robots.delete(oldest);
      }
      robots.set(u.origin, r && r.status === 200 ? r.text : null);
      await sleep(gap);
    }
    if (u.pathname !== "/robots.txt" && !robotsAllows(robots.get(u.origin) ?? null, u.pathname + u.search)) return { status: 403, text: "robots" };
    const res = await get(url);
    await sleep(gap);
    return res;
  };
}
