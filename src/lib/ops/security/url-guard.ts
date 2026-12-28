// SSRF guard for server-side fetches of user-influenced URLs in the web app (the engine has its own in engine/src/net/ssrf.ts).
// Pure except for the injectable DNS resolver. https only, no credentials, standard ports, every resolved address public.
import net from "node:net";

const V4_BLOCKS: Array<[string, number]> = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4],
];
const v4ToInt = (ip: string) => ip.split(".").reduce((a, o) => (a << 8) + Number(o), 0) >>> 0;

function expandIPv6(ip: string): number[] | null {
  const clean = ip.toLowerCase().split("%")[0]!;
  const halves = clean.split("::");
  if (halves.length > 2) return null;
  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const parts = side.split(":");
    const out: number[] = [];
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      if (part.includes(".")) {
        if (i !== parts.length - 1 || !net.isIPv4(part)) return null;
        const octets = part.split(".").map(Number);
        out.push((octets[0]! << 8) | octets[1]!, (octets[2]! << 8) | octets[3]!);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
        out.push(parseInt(part, 16));
      }
    }
    return out;
  };
  const left = parseSide(halves[0]!);
  if (!left) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;
  const right = parseSide(halves[1]!);
  if (!right) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

export function isBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const n = v4ToInt(ip);
    return V4_BLOCKS.some(([base, bits]) => {
      const mask = (~0 << (32 - bits)) >>> 0;
      return (n & mask) === (v4ToInt(base) & mask);
    });
  }
  if (net.isIPv6(ip)) {
    const h = expandIPv6(ip);
    if (!h) return true;
    const leadZero = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0;
    if (leadZero && h[5] === 0xffff) {
      const v4 = `${h[6]! >> 8}.${h[6]! & 0xff}.${h[7]! >> 8}.${h[7]! & 0xff}`;
      return isBlockedIp(v4);
    }
    // ::/96 (covers ::, ::1, and deprecated IPv4-compatible addresses)
    if (leadZero && h[5] === 0) return true;
    // 2002::/16 (6to4 embeds IPv4), fc00::/7 (ULA), fe80::/10 (link-local), fec0::/10 (site-local), ff00::/8 (multicast)
    if (h[0] === 0x2002) return true;
    if ((h[0]! & 0xfe00) === 0xfc00) return true;
    if ((h[0]! & 0xffc0) === 0xfe80 || (h[0]! & 0xffc0) === 0xfec0) return true;
    if ((h[0]! & 0xff00) === 0xff00) return true;
    // 64:ff9b::/96 and 64:ff9b:1::/48 (NAT64), 2001:db8::/32 (documentation)
    if (h[0] === 0x0064 && h[1] === 0xff9b && ((h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) || h[2] === 1)) return true;
    if (h[0] === 0x2001 && h[1] === 0x0db8) return true;
    return false;
  }
  return true;
}

const BLOCKED_HOSTS = /(^|\.)(localhost|internal|local|localdomain|railway\.internal|metadata\.google\.internal)$/i;

export type Resolver = (host: string) => Promise<string[]>;

export class BlockedUrlError extends Error {}

/** Throws BlockedUrlError unless `raw` is a public https URL. Returns the parsed URL. */
export async function assertPublicHttpsUrl(raw: string, resolve: Resolver): Promise<URL> {
  let u: URL;
  try { u = new URL(raw); } catch { throw new BlockedUrlError("invalid URL"); }
  if (u.protocol !== "https:") throw new BlockedUrlError("https only");
  if (u.username || u.password) throw new BlockedUrlError("credentials in URL");
  if (u.port && u.port !== "443") throw new BlockedUrlError("blocked port");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (BLOCKED_HOSTS.test(host)) throw new BlockedUrlError("blocked host");
  const ips = net.isIP(host) ? [host] : await resolve(host).catch(() => { throw new BlockedUrlError("DNS failed"); });
  if (ips.length === 0 || ips.some(isBlockedIp)) throw new BlockedUrlError("blocked address");
  return u;
}

/** A header-safe download filename (no quotes, CR/LF or path separators). */
export function safeDownloadName(name: string | null | undefined, fallback = "video.mp4"): string {
  const s = (name ?? "").replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^[-.]+/, "").slice(0, 120);
  return s || fallback;
}
