// The owner's OWN business in a workspace (Captain context, business_memory, my_creative, the team's lead-form follow-up link).
// An owner's workspace also holds prospects' sites (Kly / Gift packs are kind "gift"; demo packs are one-off "standard" runs),
// so "the newest brand profile" is often someone else's business. Rule: src/lib/captain/contracts.ts pickOwnBusiness.
import { CAPTAIN_MEMORY_EVENT, foldMemory, ownWebsiteFromMemory, pickOwnBusiness, type OwnBusinessSource } from "../../../src/lib/captain/contracts";
import type { Db } from "../db";

export interface OwnBusiness {
  source: OwnBusinessSource;
  domain: string;
  brand: { id: string; name: string | null; url: string; domain: string; landingPage: string | null; mainOffer: string | null; audience: string | null; voice: string | null; facts: unknown; updatedAt: Date } | null;
}

const NOT_OWN = ["gift"];

export async function ownBusiness(db: Db, workspaceId: string): Promise<OwnBusiness | null> {
  const [memRows, growth, stats] = await Promise.all([
    db.adsEvent.findMany({ where: { workspaceId, name: CAPTAIN_MEMORY_EVENT }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 500, select: { props: true } }),
    db.growthService.findUnique({ where: { workspaceId }, select: { brandProfileId: true, briefConfirmedAt: true } }).catch(() => null),
    db.adRun.groupBy({
      by: ["brandProfileId"],
      where: { workspaceId, brandProfileId: { not: null }, kind: { notIn: NOT_OWN } },
      _count: { _all: true },
      _max: { createdAt: true },
    }),
  ]);
  const memoryDomain = ownWebsiteFromMemory(foldMemory(memRows));
  // A workspace can hold 1000+ prospects' sites, so the likely own brands are asked for by name; "newest" alone would miss them.
  const top = [...stats].sort((a, b) => b._count._all - a._count._all || (b._max.createdAt?.getTime() ?? 0) - (a._max.createdAt?.getTime() ?? 0)).slice(0, 20);
  const ids = [...top.map((s) => s.brandProfileId), growth?.brandProfileId].filter((x): x is string => !!x);
  const bare = memoryDomain?.toLowerCase().replace(/^www\./, "");
  const select = { id: true, name: true, url: true, domain: true, landingPage: true, mainOffer: true, audience: true, voice: true, facts: true, updatedAt: true } as const;
  const [likely, newest] = await Promise.all([
    ids.length || bare
      ? db.brandProfile.findMany({
          where: { workspaceId, OR: [...(ids.length ? [{ id: { in: ids } }] : []), ...(bare ? [bare, `www.${bare}`].map((d) => ({ domain: { equals: d, mode: "insensitive" as const } })) : [])] },
          orderBy: { updatedAt: "desc" }, select,
        })
      : Promise.resolve([]),
    db.brandProfile.findMany({ where: { workspaceId }, orderBy: { updatedAt: "desc" }, take: 1, select }),
  ]);
  const brands = [...likely, ...newest.filter((n) => !likely.some((l) => l.id === n.id))];
  const byBrand = new Map(stats.flatMap((s) => (s.brandProfileId ? [[s.brandProfileId, { ownRuns: s._count._all, lastOwnRunAt: s._max.createdAt ?? null }]] : [])));
  const pick = pickOwnBusiness({
    memoryDomain,
    briefBrandProfileId: growth?.briefConfirmedAt ? growth.brandProfileId : null,
    brands: brands.map((b) => {
      const s = byBrand.get(b.id);
      return { id: b.id, domain: b.domain, ownRuns: s?.ownRuns ?? 0, lastOwnRunAt: s?.lastOwnRunAt ?? null, updatedAt: b.updatedAt };
    }),
  });
  if (!pick) return null;
  const b = pick.brandId ? brands.find((x) => x.id === pick.brandId) : undefined;
  return {
    source: pick.source, domain: pick.domain,
    brand: b ? { id: b.id, name: b.name, url: b.url, domain: b.domain, landingPage: b.landingPage, mainOffer: b.mainOffer, audience: b.audience, voice: b.voice, facts: b.facts, updatedAt: b.updatedAt } : null,
  };
}

/** A growth brief counts only when it was written for the owner's own business: a workspace can hold one for a client or prospect. */
export function briefIsOwn(briefDomain: string | null, own: { domain: string } | null): boolean {
  const bare = (d: string) => d.toLowerCase().replace(/^www\./, "");
  return !briefDomain || !own || bare(briefDomain) === bare(own.domain);
}

/** The claims read from a brand's website, as plain lines. */
export const siteFacts = (facts: unknown): string[] =>
  (Array.isArray(facts) ? facts : []).flatMap((f) => (typeof (f as { claim?: unknown } | null)?.claim === "string" ? [(f as { claim: string }).claim.trim()] : [])).filter(Boolean).slice(0, 12);

/** Run filter for "the owner's own ads": runs of the own brand, or (no brand row) runs whose URL is on the own domain. */
export function ownRunWhere(own: OwnBusiness | null): Record<string, unknown> {
  if (!own) return { kind: { notIn: NOT_OWN } };
  const d = own.domain.replace(/^www\./, "");
  const byUrl = [{ url: { contains: `//${d}`, mode: "insensitive" } }, { url: { contains: `.${d}`, mode: "insensitive" } }];
  return { kind: { notIn: NOT_OWN }, OR: [...(own.brand ? [{ brandProfileId: own.brand.id }] : []), ...byUrl] };
}
