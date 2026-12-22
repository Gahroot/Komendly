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
  const [memRows, growth, brands] = await Promise.all([
    db.adsEvent.findMany({ where: { workspaceId, name: CAPTAIN_MEMORY_EVENT }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 500, select: { props: true } }),
    db.growthService.findUnique({ where: { workspaceId }, select: { brandProfileId: true, briefConfirmedAt: true } }).catch(() => null),
    db.brandProfile.findMany({
      where: { workspaceId }, orderBy: { updatedAt: "desc" }, take: 200,
      select: { id: true, name: true, url: true, domain: true, landingPage: true, mainOffer: true, audience: true, voice: true, facts: true, updatedAt: true },
    }),
  ]);
  const stats = brands.length
    ? await db.adRun.groupBy({
        by: ["brandProfileId"],
        where: { workspaceId, brandProfileId: { in: brands.map((b) => b.id) }, kind: { notIn: NOT_OWN } },
        _count: { _all: true },
        _max: { createdAt: true },
      })
    : [];
  const byBrand = new Map(stats.flatMap((s) => (s.brandProfileId ? [[s.brandProfileId, { ownRuns: s._count._all, lastOwnRunAt: s._max.createdAt ?? null }]] : [])));
  const pick = pickOwnBusiness({
    memoryDomain: ownWebsiteFromMemory(foldMemory(memRows)),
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
