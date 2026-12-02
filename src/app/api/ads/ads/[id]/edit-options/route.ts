import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { effectiveLogoKey } from "@/lib/ads/brand-logo";
import { canEditAds } from "@/lib/ads/edit-access";
import { editModeOf } from "@/lib/ads/edit-contract";
import { EDIT_LAYOUTS } from "@/lib/ads/edit-layouts";
import { adSnapshot, editIdOfPayload, findPendingEditJob, isOwnImageKey, requireAdMember } from "@/lib/ads/edit-server";
import { currentSpecFields, EDIT_LIMITS, editIdsOf, latestEditId, overridesOf, type EditBrandPhoto, type EditOptionsView } from "@/lib/ads/edit-view";
import { parseExtraction } from "@/lib/ads/run-confirm";
import { presignGet } from "@/lib/ads/storage";
import { adsErrorResponse } from "@/lib/ads/workspace";

const MAX_PHOTOS = 24;
const MAX_COLORS = 8;

/** "#abc" and "#aabbcc" -> "#AABBCC"; anything else null (the edit only accepts 6-digit hex). */
function normHex(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const h = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(h)) return h.toUpperCase();
  const m = /^#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$/.exec(h);
  return m ? `#${m[1]}${m[1]}${m[2]}${m[2]}${m[3]}${m[3]}`.toUpperCase() : null;
}

function colorsOf(value: unknown): { hex: string; role: string }[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: { hex: string; role: string }[] = [];
  for (const c of value as Array<{ hex?: unknown; role?: unknown }>) {
    const hex = normHex(c?.hex);
    if (!hex || seen.has(hex)) continue;
    seen.add(hex);
    out.push({ hex, role: typeof c?.role === "string" ? c.role : "brand" });
    if (out.length >= MAX_COLORS) break;
  }
  return out;
}

interface RawPhoto { key: string; kind: string; width: number; height: number }
function photosOf(value: unknown): RawPhoto[] {
  if (!Array.isArray(value)) return [];
  return (value as Array<Record<string, unknown>>)
    .filter((a) => a && typeof a.key === "string" && a.kind !== "icon")
    .map((a) => ({ key: a.key as string, kind: typeof a.kind === "string" ? a.kind : "photo", width: Number(a.width) || 0, height: Number(a.height) || 0 }));
}

/** Everything the Edit panel needs in one read: current fields, layouts, brand colours + photos, history, and whether this workspace may edit. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { workspace, ad } = await requireAdMember(id);
    const [access, run, assets, pendingJob] = await Promise.all([
      canEditAds(workspace.id),
      prisma.adRun.findUnique({ where: { id: ad.runId }, select: { extraction: true, brandProfile: { select: { id: true, colors: true, assets: true, logoKey: true } } } }),
      prisma.adAsset.findMany({ where: { adId: ad.id }, select: { id: true, ratio: true, mime: true, width: true, height: true } }),
      findPendingEditJob(prisma, ad.id),
    ]);
    const extraction = parseExtraction(run?.extraction);
    const brand = run?.brandProfile ?? null;
    const colors = colorsOf(brand?.colors ?? extraction?.colors);
    const spec = currentSpecFields(ad);
    const current = new Set(spec.imageKeys);
    const raw = [...photosOf(brand?.assets ?? extraction?.assets)];
    for (const key of spec.imageKeys) if (!raw.some((p) => p.key === key)) raw.push({ key, kind: "photo", width: 0, height: 0 });
    // Only this workspace's own files, current photos first, signed for the few minutes the panel is open.
    const own = raw.filter((p) => isOwnImageKey(workspace.id, p.key)).sort((a, b) => Number(current.has(b.key)) - Number(current.has(a.key))).slice(0, MAX_PHOTOS);
    const photos: EditBrandPhoto[] = [];
    for (const p of own) {
      try {
        photos.push({ ...p, url: await presignGet(p.key, { seconds: 600 }), current: current.has(p.key) });
      } catch {
        // one unsignable key never hides the rest
      }
    }
    const ids = editIdsOf(ad.visualBrief);
    const view: EditOptionsView = {
      adId: ad.id,
      runId: ad.runId,
      workspaceId: workspace.id,
      editMode: editModeOf(ad),
      status: ad.status,
      access,
      spec: { ...spec, overrides: overridesOf(ad.visualBrief) },
      layouts: [...EDIT_LAYOUTS],
      limits: EDIT_LIMITS,
      brand: { colors, photos, hasLogo: Boolean(effectiveLogoKey(brand?.logoKey, extraction?.logoKey)), ...(brand ? { id: brand.id } : {}) },
      history: { count: ids.length, latestEditId: latestEditId(ad.visualBrief), canUndo: ids.length > 0 },
      pending: pendingJob ? { jobId: pendingJob.id, editId: editIdOfPayload(pendingJob.payload) ?? "" } : null,
      ad: adSnapshot({ ...ad, assets }),
    };
    return NextResponse.json(view, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
