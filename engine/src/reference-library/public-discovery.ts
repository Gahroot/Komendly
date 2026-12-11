import { createHash } from "node:crypto";
import { PUBLIC_LEAD_TTL_MS } from "../../../src/lib/reference-library/contracts";
import type { Db } from "../db";
import { log } from "../log";
import { readPublisherUrl } from "./publisher-http";

export const PUBLIC_PREFIX = "public-index-";
const agentName = "komendlyreferencelibrary";
export type PublicSource = { id: string; credit: string; collection: string; prefix: string; contentClass: "paid_ad" | "organic_edit"; niche: string; format: string; suffix?: string };
export const publicSources: readonly PublicSource[] = [
  { id: "lemonlight", credit: "Lemonlight", collection: "https://www.lemonlight.com/portfolio/video-type/video-ad/", prefix: "/portfolio/", contentClass: "paid_ad", niche: "Advertising", format: "other" },
  { id: "grok", credit: "Grok", collection: "https://grok.com/news", prefix: "/news/", contentClass: "organic_edit", niche: "AI and software", format: "product_launch" },
  { id: "buck", credit: "BUCK", collection: "https://buck.co/work", prefix: "/work/", contentClass: "organic_edit", niche: "Motion design", format: "motion_design" },
  { id: "visionaery", credit: "Visionaery", collection: "https://www.visionaerypro.com/video-production-case-studies", prefix: "/", suffix: "-video-production-case-study", contentClass: "paid_ad", niche: "Local services and other campaigns", format: "other" },
];

// Match the most-specific rule for our bot. Stop if a fetched robots file cannot be read.
export function robotAllows(file: string, rawPath: string) {
  const groups: { agents: string[]; rules: { allowed: boolean; pattern: string }[] }[] = [];
  let group: (typeof groups)[number] | undefined;
  for (const line of file.split(/\r?\n/)) {
    const m = line.split("#", 1)[0]!.match(/^\s*(user-agent|allow|disallow)\s*:\s*(.*?)\s*$/i);
    if (!m) continue;
    const directive = m[1]!.toLowerCase();
    const value = m[2]!;
    if (directive === "user-agent") {
      if (!group || group.rules.length) { group = { agents: [], rules: [] }; groups.push(group); }
      group.agents.push(value.toLowerCase());
    } else if (group && value) group.rules.push({ allowed: directive === "allow", pattern: value });
  }
  const exact = groups.filter((g) => g.agents.includes(agentName));
  const rules = (exact.length ? exact : groups.filter((g) => g.agents.includes("*"))).flatMap((g) => g.rules).filter(({ pattern }) => pattern.length <= 200 && pattern.split("*").length <= 6).sort((a, b) => b.pattern.length - a.pattern.length || Number(b.allowed) - Number(a.allowed));
  for (const { allowed, pattern } of rules) {
    const matcher = pattern.replace(/\$$/, "").split("*").map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*");
    if (new RegExp(`^${matcher}${pattern.endsWith("$") ? "$" : ""}`).test(rawPath)) return allowed;
  }
  return true;
}

function entities(value: string) {
  return value.replace(/&(?:amp|quot|apos|#39|lt|gt|nbsp);/gi, (m) => ({ "&amp;": "&", "&quot;": '"', "&apos;": "'", "&#39;": "'", "&lt;": "<", "&gt;": ">", "&nbsp;": " " }[m.toLowerCase()] ?? m));
}

/** A deliberately narrow extractor: canonical page links only. Never fetch links, thumbnails, players or embedded media. */
export function publicLeads(html: string, source: PublicSource, allowed: (p: string) => boolean) {
  const root = new URL(source.collection);
  const result = new Map<string, string>();
  const clean = html.replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)\s*>/gi, "");
  for (const m of clean.matchAll(/<a\s[^>]{0,2000}?\bhref\s*=\s*(?:"([^"<>]{1,500})"|'([^'<>]{1,500})')[^>]{0,2000}>([\s\S]{0,4000}?)<\/a\s*>/gi)) {
    let url: URL;
    try { url = new URL(entities(m[1] ?? m[2]!), root); } catch { continue; }
    const canonicalPath = url.pathname.replace(/\/$/, "");
    const slug = canonicalPath.slice(source.prefix.length);
    if (url.origin !== root.origin || url.username || url.password || !url.pathname.startsWith(source.prefix) || !/^[a-z\d][a-z\d-]{1,140}$/i.test(slug) || (source.suffix && !slug.endsWith(source.suffix)) || !allowed(url.pathname) || !allowed(canonicalPath)) continue;
    const title = entities(m[3]!.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
    const display = title.length >= 6 && title.length <= 180 && !/^(learn more|read more|view (case study|project))$/i.test(title) ? title : slug.replaceAll("-", " ");
    result.set(`${url.origin}${canonicalPath}`, display);
    if (result.size === 20) break;
  }
  return result;
}

export async function discoverPublicSource({ db, retrieve = readPublisherUrl, now = () => new Date() }: { db: Db; retrieve?: typeof readPublisherUrl; now?: () => Date }, source: PublicSource, stop: AbortSignal) {
  const observedAt = now();
  const root = new URL(source.collection);
  const signal = AbortSignal.any([stop, AbortSignal.timeout(22_000)]);
  const origins = [root.origin];
  let robots = "";
  try {
    const response = await retrieve(`${root.origin}/robots.txt`, origins, 100_000, signal);
    if (response.contentType !== "text/plain") throw new Error("not_robots_txt");
    robots = response.body.toString("utf8");
  } catch (e) { if (!(e instanceof Error && e.message === "publisher_http_404")) throw e; }
  const publisherId = `${PUBLIC_PREFIX}${source.id}`;
  if (!robotAllows(robots, root.pathname)) {
    await db.referencePublisher.updateMany({ where: { id: publisherId, enabled: true }, data: { enabled: false } });
    return 0;
  }
  const response = await retrieve(source.collection, origins, 2 * 1024 * 1024, signal);
  if (response.contentType !== "text/html") throw new Error("not_public_html");
  const leads = publicLeads(response.body.toString("utf8"), source, (path) => robotAllows(robots, path));
  stop.throwIfAborted();
  const enabled = { enabled: true, credit: source.credit, expiresAt: new Date(+observedAt + PUBLIC_LEAD_TTL_MS), lastSuccessAt: observedAt };
  const config = { ...enabled, allowFrames: false, allowSound: false, allowAudio: false, allowPlanning: false };
  await db.$transaction(async (tx) => {
    await tx.referencePublisher.upsert({ where: { id: publisherId }, update: config, create: { id: publisherId, ...config } });
    const visible = await tx.libraryReference.findMany({ where: { publisherId, status: "limited", observedAt: { gt: new Date(+observedAt - PUBLIC_LEAD_TTL_MS) } }, select: { id: true, sourceUrl: true } });
    const blocked = visible.filter(({ sourceUrl }) => {
      try { const url = new URL(sourceUrl); return !robotAllows(robots, url.pathname + url.search); }
      catch { return true; }
    }).map(({ id }) => id);
    if (blocked.length) await tx.libraryReference.updateMany({ where: { id: { in: blocked }, publisherId, status: "limited", reason: "public_discovery" }, data: { status: "pending", reason: "public_discovery_robots_blocked" } });
    for (const [sourceUrl, title] of leads) {
      const sourceItemId = createHash("sha256").update(sourceUrl).digest("hex").slice(0, 32);
      const facts = { publisherId, sourceItemId, sourceUrl, title, niche: source.niche, format: source.format, contentClass: source.contentClass, revision: "public-link-v1", status: "limited", reason: "public_discovery", observedAt };
      // publishedAt is required by the existing catalog; it is not surfaced for public leads (only observedAt is).
      await tx.libraryReference.upsert({ where: { publisherId_sourceItemId: { publisherId, sourceItemId } }, create: { ...facts, publishedAt: observedAt }, update: {} });
      await tx.libraryReference.updateMany({ where: { publisherId, sourceItemId, OR: [
        { status: "limited", reason: "public_discovery" }, { status: "pending", reason: "public_discovery_robots_blocked" },
      ] }, data: { title, observedAt, status: "limited", reason: "public_discovery" } });
    }
  });
  return leads.size;
}

export function startPublicDiscovery(deps: { db: Db }, env: NodeJS.ProcessEnv = process.env) {
  const stop = new AbortController();
  const tick = async () => {
    if (env.REFLIB_PUBLIC_DISCOVERY === "0") {
      await deps.db.referencePublisher.updateMany({ where: { enabled: true, id: { startsWith: PUBLIC_PREFIX } }, data: { enabled: false } });
      return;
    }
    for (const source of publicSources) {
      if (stop.signal.aborted) return;
      try { log("info", "reference discovery refreshed", { publisher: source.id, leads: await discoverPublicSource(deps, source, stop.signal) }); }
      catch { if (!stop.signal.aborted) log("warn", "reference public discovery unavailable", { publisher: source.id }); }
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cycle = async () => {
    try { await tick(); } catch { if (!stop.signal.aborted) log("warn", "reference public discovery stopped this cycle"); }
    if (!stop.signal.aborted && env.REFLIB_PUBLIC_DISCOVERY !== "0") timer = setTimeout(() => void cycle(), 6 * 3_600_000);
  };
  void cycle();
  return () => { stop.abort(); clearTimeout(timer); };
}
