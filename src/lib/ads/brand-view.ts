import type { BrandProfile } from "@prisma/client";
import { logoUrlFor } from "./brand-logo";
import type { BrandSummary } from "./run-types";

function colorsOf(value: unknown): { hex: string; role: string }[] {
  if (!Array.isArray(value)) return [];
  return value.filter((c): c is { hex: string; role: string } => typeof c?.hex === "string" && typeof c?.role === "string");
}

/** `lastReadAt`: from lastReadByBrand (brand-refresh-server.ts); null/absent = unknown, shown as nothing. */
export function brandSummary(b: BrandProfile, lastReadAt: string | null = null): BrandSummary {
  return {
    id: b.id,
    domain: b.domain,
    name: b.name,
    url: b.url,
    colors: colorsOf(b.colors),
    updatedAt: b.updatedAt.toISOString(),
    logoUrl: b.logoKey ? logoUrlFor(`/api/ads/brands/${b.id}/logo`, b.logoKey) : null,
    lastReadAt,
  };
}

/** Full editable profile for /ads/brands/[id]. */
export function brandDetail(b: BrandProfile, lastReadAt: string | null = null) {
  return {
    ...brandSummary(b, lastReadAt),
    fonts: Array.isArray(b.fonts) ? b.fonts : [],
    audience: b.audience ?? "",
    mainOffer: b.mainOffer ?? "",
    landingPage: b.landingPage ?? b.url,
    voice: b.voice ?? "",
    pains: Array.isArray(b.pains) ? b.pains : [],
    proof: Array.isArray(b.proof) ? b.proof : [],
    facts: Array.isArray(b.facts) ? b.facts : [],
    userEdited: b.userEdited && typeof b.userEdited === "object" ? b.userEdited : {},
  };
}
export type BrandDetail = ReturnType<typeof brandDetail>;
