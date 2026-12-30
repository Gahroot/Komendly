// SSRF guard: only public http(s) hosts. DNS is resolved and every address checked
// (private, loopback, link-local, CGNAT, metadata, multicast, reserved, IPv6 ULA/mapped).
// Used for every navigation, sub-request and redirect hop.
import { lookup } from "node:dns/promises";
import net from "node:net";

export class BlockedUrlError extends Error {}

const V4_BLOCKS: Array<[string, number]> = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

function v4ToInt(ip: string): number {
  return ip.split(".").reduce((a, o) => (a << 8) + Number(o), 0) >>> 0;
}

function expandIpv6(ip: string): number[] | null {
  const s = ip.toLowerCase();
  const v4Tail = /:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  let work = s;
  if (v4Tail?.[1]) {
    if (!net.isIPv4(v4Tail[1])) return null;
    const octets = v4Tail[1].split(".").map(Number);
    const hi = ((octets[0]! << 8) | octets[1]!).toString(16);
    const lo = ((octets[2]! << 8) | octets[3]!).toString(16);
    work = s.slice(0, v4Tail.index + 1) + `${hi}:${lo}`;
  }
  const halves = work.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":").filter(Boolean) : [];
  const missing = halves.length === 2 ? 8 - left.length - right.length : 0;
  if (missing < 0 || (halves.length === 1 && left.length !== 8)) return null;
  const parts = [...left, ...Array<string>(missing).fill("0"), ...right];
  if (parts.length !== 8) return null;
  const nums = parts.map((p) => parseInt(p, 16));
  return nums.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff) ? nums : null;
}

function hextetsToIpv4(hi: number, lo: number): string {
  return `${hi >>> 8}.${hi & 0xff}.${lo >>> 8}.${lo & 0xff}`;
}

export function isBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const n = v4ToInt(ip);
    return V4_BLOCKS.some(([base, bits]) => {
      const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
      return (n & mask) === (v4ToInt(base) & mask);
    });
  }
  if (net.isIPv6(ip)) {
    const h = expandIpv6(ip);
    if (!h) return true;
    const isAllZero = (end: number) => h.slice(0, end).every((x) => x === 0);
    // :: (unspecified) and ::1 (loopback)
    if (isAllZero(7) && (h[7] === 0 || h[7] === 1)) return true;
    // ::ffff:0:0/96 (IPv4-mapped IPv6, decimal or hex)
    if (isAllZero(5) && h[5] === 0xffff) return isBlockedIp(hextetsToIpv4(h[6]!, h[7]!));
    // ::/96 (deprecated IPv4-compatible IPv6)
    if (isAllZero(6)) return isBlockedIp(hextetsToIpv4(h[6]!, h[7]!));
    // 64:ff9b::/96 and 64:ff9b:1::/48 (NAT64)
    if (h[0] === 0x64 && h[1] === 0xff9b) return true;
    // 2002::/16 (6to4 embedding IPv4) and 2001::/32 (Teredo) and 2001:db8::/32 (documentation)
    if (h[0] === 0x2002) return isBlockedIp(hextetsToIpv4(h[1]!, h[2]!));
    if (h[0] === 0x2001 && (h[1] === 0 || h[1] === 0x0db8)) return true;
    // ULA fc00::/7, link-local fe80::/10, multicast ff00::/8
    if ((h[0]! & 0xfe00) === 0xfc00) return true;
    if ((h[0]! & 0xffc0) === 0xfe80) return true;
    if ((h[0]! & 0xff00) === 0xff00) return true;
    return false;
  }
  return true;
}

const BLOCKED_HOSTS = /(^|\.)(localhost|internal|local|localdomain|railway\.internal|metadata\.google\.internal)$/i;

export type Resolver = (host: string) => Promise<string[]>;
const defaultResolver: Resolver = async (host) => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);

/** Throws BlockedUrlError unless the URL is http(s) on a standard port and resolves only to public IPs. */
export async function assertPublicUrl(raw: string, resolve: Resolver = defaultResolver): Promise<URL> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new BlockedUrlError(`invalid URL: ${raw}`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new BlockedUrlError(`blocked scheme ${u.protocol}`);
  if (u.username || u.password) throw new BlockedUrlError("credentials in URL");
  if (u.port && !["80", "443", "8080", "8443"].includes(u.port)) throw new BlockedUrlError(`blocked port ${u.port}`);
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (BLOCKED_HOSTS.test(host)) throw new BlockedUrlError(`blocked host ${host}`);
  const ips = net.isIP(host) ? [host] : await resolve(host).catch(() => {
    throw new BlockedUrlError(`DNS failed for ${host}`);
  });
  if (ips.length === 0) throw new BlockedUrlError(`no address for ${host}`);
  const bad = ips.find(isBlockedIp);
  if (bad) throw new BlockedUrlError(`blocked address ${bad} for ${host}`);
  return u;
}

/** fetch with SSRF checks on every redirect hop and size/time limits. */
export async function safeFetch(
  url: string,
  opts: { maxBytes?: number; timeoutMs?: number; maxRedirects?: number; resolve?: Resolver; signal?: AbortSignal; okOnly?: boolean } = {},
): Promise<{ url: string; status: number; contentType: string; body: Buffer }> {
  const maxBytes = opts.maxBytes ?? 10 * 1024 * 1024;
  const signal = AbortSignal.any([AbortSignal.timeout(opts.timeoutMs ?? 15_000), ...(opts.signal ? [opts.signal] : [])]);
  let current = url;
  for (let hop = 0; hop <= (opts.maxRedirects ?? 5); hop++) {
    await assertPublicUrl(current, opts.resolve);
    const res = await fetch(current, { redirect: "manual", signal, headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8", "Accept-Language": "en-US,en;q=0.9" } });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      await res.body?.cancel().catch(() => undefined);
      current = new URL(res.headers.get("location") ?? "", current).toString();
      continue;
    }
    if (opts.okOnly && (res.ok === false || res.status < 200 || res.status >= 300)) {
      await res.body?.cancel?.().catch(() => undefined);
      return { url: current, status: res.status ?? 500, contentType: res.headers?.get?.("content-type") ?? "", body: Buffer.alloc(0) };
    }
    const len = Number(res.headers.get("content-length") ?? 0);
    if (len > maxBytes) {
      await res.body?.cancel().catch(() => undefined);
      throw new BlockedUrlError(`response too large (${len})`);
    }
    const chunks: Buffer[] = [];
    let total = 0;
    if (res.body) {
      const reader = res.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => undefined);
            throw new BlockedUrlError("response too large");
          }
          chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
        }
      } finally {
        reader.releaseLock();
      }
    }
    return { url: current, status: res.status, contentType: res.headers.get("content-type") ?? "", body: Buffer.concat(chunks, total) };
  }
  throw new BlockedUrlError("too many redirects");
}

// Realistic desktop Chrome UA: many sites serve bots/headless a block page.
export const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
