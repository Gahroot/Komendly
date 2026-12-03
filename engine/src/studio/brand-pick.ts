// Ozzy Studio: which brand profile a chat is about. Agencies keep hundreds of brand profiles in one workspace, so
// "the latest updated profile" is wrong whenever another brand was touched just before (a hype ad "for my website:
// Komendly.com" once came out in another client's green). The brand is the website/domain the conversation names as
// the advertised business; other named sites (a customer in a testimonial) are content, not the look.

/** File extensions that look like a TLD in "clip.mp4" style names: never a website. */
const NOT_TLD = new Set(["mp4", "mov", "m4v", "webm", "mkv", "avi", "mp3", "wav", "m4a", "aac", "ogg", "png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "heic", "pdf", "md", "txt", "json", "html", "htm", "css", "js", "ts", "tsx", "csv", "zip", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "srt", "vtt", "psd", "ai", "sh", "py", "id", "eg", "ie", "ok", "vs"]);

/** Host of a URL or bare domain, lower-case, without www. Null when it isn't one. */
export function siteHost(u: string | null | undefined): string | null {
  const s = String(u ?? "").trim();
  if (!s) return null;
  try {
    const h = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`).hostname.replace(/^www\./, "").toLowerCase();
    const tld = h.split(".").pop() ?? "";
    return h.includes(".") && /^[a-z]{2,24}$/.test(tld) && !NOT_TLD.has(tld) ? h : null;
  } catch {
    return null;
  }
}

export interface NamedSite { host: string; index: number }

/** Pure: every website/domain named in the text (URLs and bare "Komendly.com"), first mention order, no duplicates. */
export function namedSites(text: string): NamedSite[] {
  const out: NamedSite[] = [];
  const seen = new Set<string>();
  const re = /(?:https?:\/\/)?((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24})(?![a-z0-9-])/gi;
  for (const m of text.matchAll(re)) {
    const before = text[(m.index ?? 0) - 1] ?? "";
    if (/[@a-z0-9_/.-]/i.test(before)) continue; // emails, paths ("a/b.com"), parts of a longer token
    const host = siteHost(m[1]); // file names ("max testimonial komendly.mp4") fail here (NOT_TLD)
    if (!host || seen.has(host)) continue;
    seen.add(host);
    out.push({ host, index: m.index ?? 0 });
  }
  return out;
}

/** The first label of a host ("komendly" for komendly.com, "maxteriorslighting" for maxteriorslighting.com). */
function label(host: string): string {
  const parts = host.split(".");
  return (parts.length > 2 && parts[0] !== "www" ? parts[parts.length - 2] : parts[0]) ?? host;
}

/** Pure: how strongly the text says this site is the advertised business (0 = only mentioned). */
export function brandScore(text: string, host: string): number {
  const lower = text.toLowerCase();
  const name = label(host);
  let s = 0;
  for (let i = lower.indexOf(name); i >= 0; i = lower.indexOf(name, i + 1)) {
    const before = lower.slice(Math.max(0, i - 48), i);
    const after = lower.slice(i, i + name.length + 40);
    if (/\b(my|our)\s+(own\s+)?(website|site|web ?page|business|brand|company|store|shop|app|product|landing page)\b[^.\n]{0,24}$/.test(before)) s += 4;
    if (/\b(brand(ing)?|logo|mascot|colou?rs|look)\b/.test(after.slice(name.length)) || /\b(brand(ing)?|logo)\s*(:|of|from|is)?\s*\/?$/.test(before)) s += 3;
    if (/\b(promo|promotional|ad|advert|video|commercial|reel|spot|launch)\s+(video\s+)?(for|about)\s+(https?:\/\/)?(www\.)?$/.test(before)) s += 3;
    if (/\b(at|visit|go to|head to|check out|sign up at|try)\s+(https?:\/\/)?(www\.)?$/.test(before)) s += 2;
  }
  return s;
}

/** Pure: the advertised site's host. The best-scoring named site wins; with no signal, the first named site; null when none. */
export function pickBrandHost(text: string): string | null {
  const sites = namedSites(text);
  if (!sites.length) return null;
  const scored = sites.map((x) => ({ ...x, s: brandScore(text, x.host) }));
  scored.sort((a, b) => b.s - a.s || a.index - b.index);
  return scored[0]?.host ?? null;
}

export interface ProfileRef { id: string; url: string; updatedAt: Date; name?: string | null }

const norm = (s: string) => s.toLowerCase().replace(/\(from [^)]*\)/g, " ").replace(/[^a-z0-9]+/g, " ").trim();

/** Pure: the profile whose business name the text says ("a promo for Pro Team Carpet Care"); longest name wins. */
export function profileByName(text: string, profiles: readonly ProfileRef[]): ProfileRef | null {
  const t = ` ${norm(text)} `;
  let best: { p: ProfileRef; n: number } | null = null;
  for (const p of profiles) {
    const n = p.name ? norm(p.name) : "";
    if (n.length < 4 || !t.includes(` ${n} `)) continue;
    if (!best || n.length > best.n || (n.length === best.n && p.updatedAt > best.p.updatedAt)) best = { p, n: n.length };
  }
  return best?.p ?? null;
}

export type BrandChoice =
  /** A named site with a profile on file. */
  | { kind: "named"; profileId: string; host: string; content: Array<{ host: string; profileId: string | null }> }
  /** A site is named but there's no profile for it: never another brand's look. */
  | { kind: "missing"; host: string; content: Array<{ host: string; profileId: string | null }> }
  /** No site named: the workspace's latest profile (their own brand, the usual single-brand case). */
  | { kind: "latest"; profileId: string | null; content: [] }
  /** No site named, but a profile's business name is. */
  | { kind: "by-name"; profileId: string; content: [] };

/** Pure: the brand profile for this conversation, plus the other named sites (content: testimonial customers...). */
export function chooseBrandProfile(text: string, profiles: readonly ProfileRef[]): BrandChoice {
  const byHost = new Map<string, ProfileRef>();
  for (const p of profiles) {
    const h = siteHost(p.url);
    if (!h) continue;
    const cur = byHost.get(h);
    if (!cur || p.updatedAt > cur.updatedAt) byHost.set(h, p);
  }
  const brandHost = pickBrandHost(text);
  if (!brandHost) {
    const named = profileByName(text, profiles);
    if (named) return { kind: "by-name", profileId: named.id, content: [] };
    const latest = [...profiles].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0];
    return { kind: "latest", profileId: latest?.id ?? null, content: [] };
  }
  const content = namedSites(text).filter((s) => s.host !== brandHost).map((s) => ({ host: s.host, profileId: byHost.get(s.host)?.id ?? null }));
  const p = byHost.get(brandHost);
  return p ? { kind: "named", profileId: p.id, host: brandHost, content } : { kind: "missing", host: brandHost, content };
}

export interface StudioBrand {
  /** The profile to brand the video with; null = brandless. */
  profileId: string | null;
  /** The site named as the business when it has no profile (the brief tells the agent to use its look only if it can see it). */
  missingHost: string | null;
  /** Other named sites: content (a testimonial's customer...), never the look. */
  contentHosts: string[];
}

/** Pure: the brand for a studio turn. A launch video is about the launched site only; a named site with no profile
 * goes brandless (never another brand); "for a client" drops only the latest-profile fallback (their own brand). */
export function studioBrandPick(o: { text: string; profiles: readonly ProfileRef[]; launchUrl?: string | null; forClient?: boolean }): StudioBrand {
  const launchHost = o.launchUrl ? siteHost(o.launchUrl) : null;
  if (launchHost) {
    const p = o.profiles.filter((x) => siteHost(x.url) === launchHost).sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0];
    return { profileId: p?.id ?? null, missingHost: p ? null : launchHost, contentHosts: [] };
  }
  const c = chooseBrandProfile(o.text, o.profiles);
  const contentHosts = c.content.map((x) => x.host);
  switch (c.kind) {
    case "named": return { profileId: c.profileId, missingHost: null, contentHosts };
    case "missing": return { profileId: null, missingHost: c.host, contentHosts };
    case "by-name": return { profileId: c.profileId, missingHost: null, contentHosts: [] };
    case "latest": return { profileId: o.forClient ? null : c.profileId, missingHost: null, contentHosts: [] };
  }
}
