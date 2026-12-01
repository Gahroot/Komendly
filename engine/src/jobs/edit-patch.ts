// Pure: apply a customer's AdEditPatch to an ad's stored layout spec (job `edit_static`). No I/O, no AI.
// Layout feasibility is the planner's own rule (layouts.ts layoutFeasible), so an edit can only pick a layout the brand's assets support.
import type { AdSpec } from "../../../src/lib/ads/contracts";
import type { AdEditPatch, EditErrorCode } from "../../../src/lib/ads/edit-contract";
import { extractNumber } from "../render/static/layout";
import type { StyleOverrides } from "../render/static/overrides";
import { layoutFeasible } from "./layouts";

export interface PatchAsset { key: string; kind: string; hasFace: boolean; width: number; height: number }
export type PatchResult = { ok: true; spec: AdSpec; overrides: StyleOverrides | undefined } | { ok: false; code: EditErrorCode };

export function applyEditPatch(input: { spec: AdSpec; overrides?: StyleOverrides; patch: AdEditPatch; assets: PatchAsset[]; templates: readonly string[] }): PatchResult {
  const { spec, patch, assets, templates } = input;
  let next: AdSpec = { ...spec, visual: { ...spec.visual, assetKeys: [...spec.visual.assetKeys] } };
  if (patch.headline !== undefined) next.headline = patch.headline.slice(0, 90);
  if (patch.body !== undefined) next = patch.body === null ? { ...next, body: undefined } : { ...next, body: patch.body.slice(0, 220) };
  if (patch.cta !== undefined) next = patch.cta === null ? { ...next, cta: undefined } : { ...next, cta: patch.cta.slice(0, 30) };
  if (patch.layout !== undefined) {
    if (!templates.includes(patch.layout)) return { ok: false, code: "layout_unsupported" };
    next.visual.layout = patch.layout;
  }
  if (patch.imageKey !== undefined) {
    if (patch.imageKey === null) next.visual.assetKeys = [];
    else {
      if (!assets.some((a) => a.key === patch.imageKey)) return { ok: false, code: "image_missing" };
      next.visual.assetKeys = [patch.imageKey, ...next.visual.assetKeys.filter((k) => k !== patch.imageKey)];
    }
  }
  if (patch.layout !== undefined || patch.imageKey !== undefined) {
    const layout = next.visual.layout;
    // The brand must have the assets this layout draws on (checked only when the edit touches layout/photo: a text-only edit never re-judges the original pick).
    if (!layoutFeasible(layout, assets)) return { ok: false, code: "layout_unsupported" };
    // "No photo" on a layout that is built on a photo.
    if (patch.imageKey === null && !layoutFeasible(layout, [])) return { ok: false, code: "layout_unsupported" };
    // A stat card is made from a real number in the ad's claims (the renderer would silently fall back to plain type).
    if (patch.layout !== undefined && layout === "stat_card" && !next.claims.some((c) => extractNumber(c.claim))) return { ok: false, code: "layout_unsupported" };
  }
  const o: StyleOverrides = { ...(input.overrides ?? {}) };
  if (patch.accent) o.accent = patch.accent.toUpperCase();
  if (patch.theme) o.theme = patch.theme;
  if (patch.logo === "hide") o.logo = "hide";
  if (patch.logo === "show") delete o.logo;
  return { ok: true, spec: next, overrides: Object.keys(o).length ? o : undefined };
}
