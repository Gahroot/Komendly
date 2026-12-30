// Sending-domain health: periodic MX / SPF / DKIM (known selector) / DMARC checks plus DBL-style domain blocklists.
// A listed domain or broken DNS pauses the whole domain (OutboundDomain.paused gates every mailbox on it) with a
// KlyDecision; an auto pause lifts itself on the next clean check. Transient resolver errors never count as failures.
// Record logic adapted from warmbly/warmbly (Apache-2.0) internal/pkg/dnsauth/dnsauth.go (authoritative vs transient).
import { promises as dnsp } from "node:dns";
import { DEFAULT_DOMAIN_DAILY_CAP } from "../../src/lib/ads/outbound/policy";
import type { Db } from "./db";
import { log } from "./log";
import { mapPool } from "./mailboxes";

export const DOMAIN_CHECK_EVERY_MS = 6 * 3600_000;
export const DOMAINS_PER_TICK = 10;
/** Broken DNS must fail this many checks in a row before a pause (one odd answer is not a misconfiguration). */
export const DNS_FAIL_STREAK = 2;

export interface Resolver {
  resolveMx: (name: string) => Promise<Array<{ exchange: string }>>;
  resolveTxt: (name: string) => Promise<string[][]>;
  resolve4: (name: string) => Promise<string[]>;
}

/** DBL-style domain lists. `refused` = the list answered "won't serve you" (e.g. Spamhaus via a public resolver): skip.
 * `testName` is the list's permanent test entry: a lookup path that doesn't report it listed can't be trusted (Nov 15:
 * Railway's resolver returned NXDOMAIN even for dbltest.com, so a DBL-listed domain looked clean and was resumed). */
export const BLOCKLISTS: ReadonlyArray<{ name: string; zone: string; testName: string; refused: (ip: string) => boolean }> = [
  { name: "Spamhaus DBL", zone: "dbl.spamhaus.org", testName: "dbltest.com", refused: (ip) => ip.startsWith("127.255.255.") },
  { name: "SURBL", zone: "multi.surbl.org", testName: "test.surbl.org", refused: (ip) => ip === "127.0.0.1" },
  { name: "URIBL", zone: "multi.uribl.com", testName: "test.uribl.com", refused: (ip) => ip === "127.0.0.1" },
];

/** Blocklist lookups go to the list's own authoritative servers (public/cloud resolvers get refused or NXDOMAIN). */
const LIST_NS_TTL_MS = 6 * 3600_000;
const listServers = new Map<string, { at: number; ips: Promise<string[]>; resolver?: Promise<InstanceType<typeof dnsp.Resolver> | null> }>();
const DNS_TIMEOUT_MS = 6_000;
async function withDnsTimeout<T>(p: Promise<T>, label: string): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, rej) => {
        t = setTimeout(() => rej(new Error(`DNS timeout: ${label}`)), DNS_TIMEOUT_MS);
        t.unref?.();
      }),
    ]);
  } finally {
    if (t) clearTimeout(t);
  }
}

async function authoritativeIps(zone: string): Promise<string[]> {
  const ns = (await withDnsTimeout(dnsp.resolveNs(zone), `NS ${zone}`)).sort().slice(0, 4);
  const ips = await Promise.all(ns.map((h) => withDnsTimeout(dnsp.resolve4(h), `A ${h}`).then((a) => a[0] ?? null, () => null)));
  return ips.filter((x): x is string => Boolean(x));
}
async function listResolve4(zone: string, name: string): Promise<string[]> {
  let e = listServers.get(zone);
  if (!e || Date.now() - e.at > LIST_NS_TTL_MS) {
    const prev = e?.resolver;
    const ips = authoritativeIps(zone);
    const resolver = ips.then((list) => {
      if (!list.length) return null;
      const r = new dnsp.Resolver({ timeout: 5000, tries: 2 });
      r.setServers(list);
      return r;
    }, () => null);
    e = { at: Date.now(), ips, resolver };
    listServers.set(zone, e);
    if (prev) void prev.then((r) => r?.cancel?.()).catch(() => undefined);
  }
  const r = await e.resolver;
  if (!r) {
    listServers.delete(zone);
    return withDnsTimeout(dnsp.resolve4(name), `A ${name}`);
  }
  return r.resolve4(name);
}

export const systemResolver: Resolver = {
  resolveMx: (n) => withDnsTimeout(dnsp.resolveMx(n), `MX ${n}`),
  resolveTxt: (n) => withDnsTimeout(dnsp.resolveTxt(n), `TXT ${n}`),
  resolve4: (n) => {
    const list = BLOCKLISTS.find((b) => n.endsWith(`.${b.zone}`));
    return list ? listResolve4(list.zone, n) : withDnsTimeout(dnsp.resolve4(n), `A ${n}`);
  },
};

type Lookup<T> = { ok: true; value: T } | { ok: false; notFound: boolean };

function notFound(e: unknown): boolean {
  const code = (e as { code?: string } | null)?.code;
  return code === "ENOTFOUND" || code === "ENODATA" || code === "NXDOMAIN";
}

async function look<T>(f: () => Promise<T>): Promise<Lookup<T>> {
  try {
    return { ok: true, value: await f() };
  } catch (e) {
    return { ok: false, notFound: notFound(e) };
  }
}

export interface DomainCheck {
  mx: boolean | null;
  spf: boolean | null;
  dmarc: boolean | null;
  /** null = no selector known or lookup failed (advisory only). */
  dkim: boolean | null;
  listedOn: string[];
  skippedLists: string[];
  /** Set when the domain is a misspelling of the brand (blocklists treat those as phishing look-alikes). */
  lookalike?: string | null;
}

/** The brand the sending domains are named after (Nov 14: comendly.com + kommendly.com got Spamhaus DBL-listed). */
export const BRAND_MARK = "komendly";

function editDistance(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0] as number;
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = d[j] as number;
      d[j] = Math.min(cur + 1, (d[j - 1] as number) + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return d[b.length] as number;
}

/** A sending domain must spell the brand right with a real word around it (getkomendly, trykomendly). A misspelling
 * (comendly, kommendly) or a one/two-letter affix (kkomendly) reads as typosquatting: reason, else null. */
export function lookalikeReason(domain: string, brand = BRAND_MARK): string | null {
  const label = (domain.toLowerCase().split(".")[0] ?? "").replace(/-/g, "");
  if (!label || label === brand) return null;
  if (label.includes(brand)) return label.length - brand.length < 3 ? `look-alike of ${brand} (one/two-letter affix)` : null;
  return editDistance(label, brand) <= 2 ? `look-alike of ${brand} (misspelling)` : null;
}

const joinTxt = (rows: string[][]) => rows.map((r) => r.join(""));

export async function checkDomain(domain: string, dkimSelector: string | null, r: Resolver = systemResolver): Promise<DomainCheck> {
  const val = <T>(l: Lookup<T>, ok: (v: T) => boolean): boolean | null => (l.ok ? ok(l.value) : l.notFound ? false : null);
  const [mx, spf, dmarc, dkim] = await Promise.all([
    look(() => r.resolveMx(domain)),
    look(() => r.resolveTxt(domain)),
    look(() => r.resolveTxt(`_dmarc.${domain}`)),
    dkimSelector ? look(() => r.resolveTxt(`${dkimSelector}._domainkey.${domain}`)) : Promise.resolve(null),
  ]);
  const listedOn: string[] = [];
  const skippedLists: string[] = [];
  await Promise.all(
    BLOCKLISTS.map(async (b) => {
      // The lookup path must report the list's own test entry as listed, or "not found" means nothing.
      const t = await look(() => r.resolve4(`${b.testName}.${b.zone}`));
      if (!t.ok || t.value.some(b.refused) || !t.value.some((ip) => ip.startsWith("127."))) {
        skippedLists.push(b.name);
        return;
      }
      const a = await look(() => r.resolve4(`${domain}.${b.zone}`));
      if (!a.ok) {
        if (!a.notFound) skippedLists.push(b.name);
        return;
      }
      if (a.value.some(b.refused) || !a.value.some((ip) => ip.startsWith("127."))) skippedLists.push(b.name);
      else listedOn.push(b.name);
    }),
  );
  return {
    mx: val(mx, (v) => v.some((x) => x.exchange.length > 0)),
    spf: val(spf, (v) => joinTxt(v).some((t) => t.trim().toLowerCase().startsWith("v=spf1"))),
    dmarc: val(dmarc, (v) => joinTxt(v).some((t) => t.toLowerCase().includes("v=dmarc1"))),
    dkim: dkim ? val(dkim, (v) => joinTxt(v).some((t) => /(^|;)\s*p=[a-z0-9+/]/i.test(t))) : null,
    listedOn: listedOn.sort(),
    skippedLists: skippedLists.sort(),
    lookalike: lookalikeReason(domain),
  };
}

/** Why the domain must not send (blocklist at once; broken DNS after a streak), or null. DKIM only fails with a known selector. */
export function domainVerdict(c: DomainCheck, failStreak: number): { pause: string | null; dnsBroken: string[] } {
  const dnsBroken = [c.mx === false && "no MX record", c.spf === false && "no SPF record", c.dmarc === false && "no DMARC record", c.dkim === false && "DKIM key missing at its selector"].filter((x): x is string => Boolean(x));
  if (c.listedOn.length) return { pause: `listed on ${c.listedOn.join(", ")}`, dnsBroken };
  if (dnsBroken.length && failStreak + 1 >= DNS_FAIL_STREAK) return { pause: `broken DNS: ${dnsBroken.join(", ")}`, dnsBroken };
  return { pause: null, dnsBroken };
}

/** Make sure every mailbox domain has an OutboundDomain row (one createMany). */
export async function ensureDomains(db: Db, domains: readonly string[]): Promise<void> {
  const list = [...new Set(domains.filter(Boolean))].sort();
  if (list.length) await db.outboundDomain.createMany({ data: list.map((domain) => ({ domain, dailyCap: DEFAULT_DOMAIN_DAILY_CAP })), skipDuplicates: true });
}

/** Check the domains that are due (oldest first, at most DOMAINS_PER_TICK), pause/resume them. Returns what changed. */
export async function domainHealthTick(db: Db, domains: readonly string[], now: Date, r: Resolver = systemResolver, perTick = DOMAINS_PER_TICK): Promise<string[]> {
  await ensureDomains(db, domains);
  const due = await db.outboundDomain.findMany({ where: { domain: { in: [...domains] }, OR: [{ checkedAt: null }, { checkedAt: { lt: new Date(now.getTime() - DOMAIN_CHECK_EVERY_MS) } }] }, orderBy: [{ checkedAt: { sort: "asc", nulls: "first" } }, { domain: "asc" }], take: perTick });
  const results = await mapPool(due, 5, async (d): Promise<string | null> => {
    const c = await checkDomain(d.domain, d.dkimSelector, r);
    const v = domainVerdict(c, d.failStreak);
    const note = [c.lookalike ? `warning: ${c.lookalike}` : null, v.dnsBroken.length ? v.dnsBroken.join(", ") : null, c.skippedLists.length ? `not checked: ${c.skippedLists.join(", ")}` : null].filter(Boolean).join("; ") || null;
    const base = { mxOk: c.mx, spfOk: c.spf, dkimOk: c.dkim, dmarcOk: c.dmarc, listedOn: c.listedOn, failStreak: v.dnsBroken.length ? d.failStreak + 1 : 0, checkNote: note, checkedAt: now };
    if (v.pause && !d.paused) {
      await Promise.all([
        db.outboundDomain.update({ where: { domain: d.domain }, data: { ...base, paused: true, pausedReason: `auto: ${v.pause}` } }),
        db.klyDecision.create({ data: { kind: "pause", summary: `Paused every mailbox on ${d.domain}: ${v.pause}.`, data: { domain: d.domain, ...c } } }),
      ]);
      log("warn", "kly domain auto-paused", { domain: d.domain, reason: v.pause });
      return `${d.domain}: paused (${v.pause})`;
    }
    if (!v.pause && d.paused && d.pausedReason?.startsWith("auto:") && !v.dnsBroken.length && !(d.pausedReason.includes("listed on") && c.skippedLists.length)) {
      // A blocklist pause lifts only when every list actually answered (Spamhaus refuses public resolvers: no answer != clean).
      await Promise.all([
        db.outboundDomain.update({ where: { domain: d.domain }, data: { ...base, paused: false, pausedReason: null } }),
        db.klyDecision.create({ data: { kind: "resume", summary: `Resumed mailboxes on ${d.domain}: its DNS and blocklist checks are clean again (it was paused for: ${d.pausedReason.slice(6)}).`, data: { domain: d.domain } } }),
      ]);
      return `${d.domain}: resumed`;
    }
    await db.outboundDomain.update({ where: { domain: d.domain }, data: base });
    return null;
  });
  const firstErr = results.find((x): x is Error => x instanceof Error);
  if (firstErr) throw firstErr;
  return results.filter((x): x is string => typeof x === "string");
}
