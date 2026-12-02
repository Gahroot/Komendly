// What the editor reads out of an Ad row (visualBrief) and the JSON shapes the edit routes return.
// Pure + client-safe (no Prisma/Next): the panel imports the types, run-view.ts and the routes import the readers.
import { currentLayoutId, layoutName, type EditLayout, type EditLayoutId } from "./edit-layouts";
import type { EditErrorCode, EditMode } from "./edit-contract";

/** Max characters per editable text field (mirrors AdEditPatchSchema; edit-contract.test/edit-view.test pin them to the schema). */
export const EDIT_LIMITS = { headline: 90, body: 220, cta: 30 } as const;

/** Largest image upload and the smallest short side we accept (the engine also checks what it can use). */
export const EDIT_IMAGE_LIMITS = { maxBytes: 8 * 1024 * 1024, minShortSide: 400, maxLongSide: 2400 } as const;

export type EditTheme = "accent" | "dark" | "page";

export interface EditOverridesView {
  accent: string | null;
  theme: EditTheme | null;
  logo: "show" | "hide" | null;
}

/** `Ad.visualBrief.edits` entries, read leniently (history is the engine's; here we only need ids and the count). */
export function editIdsOf(visualBrief: unknown): string[] {
  const edits = (visualBrief as { edits?: unknown } | null)?.edits;
  if (!Array.isArray(edits)) return [];
  return edits.map((e) => (e && typeof e === "object" ? (e as { id?: unknown }).id : null)).filter((id): id is string => typeof id === "string");
}

export function latestEditId(visualBrief: unknown): string | null {
  return editIdsOf(visualBrief).at(-1) ?? null;
}

/** `?v=<latest edit id>` so a browser/CDN can't hand back the pre-edit picture from the 5-minute preview redirect cache. Empty when never edited. */
export function versionQuery(visualBrief: unknown): string {
  const id = latestEditId(visualBrief);
  return id ? `?v=${encodeURIComponent(id)}` : "";
}

/** Accent/theme/logo overrides from `visualBrief.overrides` (shape written by the engine edit job; unknown values read as "no override"). */
export function overridesOf(visualBrief: unknown): EditOverridesView {
  const o = ((visualBrief as { overrides?: unknown } | null)?.overrides ?? {}) as Record<string, unknown>;
  const accent = typeof o.accent === "string" && /^#[0-9a-fA-F]{6}$/.test(o.accent) ? o.accent.toUpperCase() : null;
  const theme = o.theme === "accent" || o.theme === "dark" || o.theme === "page" ? o.theme : null;
  const logo = o.logo === "show" || o.logo === "hide" ? o.logo : o.logo === false ? "hide" : o.logo === true ? "show" : null;
  return { accent, theme, logo };
}

/** Current text + layout of an ad: the stored spec is what re-renders, so it wins over the Ad columns. */
export function currentSpecFields(ad: { headline: string; body: string | null; cta: string | null; visualBrief: unknown }): {
  headline: string;
  body: string | null;
  cta: string | null;
  layout: EditLayoutId | null;
  layoutName: string;
  imageKeys: string[];
} {
  const spec = ((ad.visualBrief as { spec?: unknown } | null)?.spec ?? {}) as { headline?: unknown; body?: unknown; cta?: unknown; visual?: { layout?: unknown; assetKeys?: unknown } };
  // A stored spec is the truth for what gets drawn (a cleared body/button is simply absent from it); the Ad columns only cover ads without one.
  const hasSpec = Boolean((ad.visualBrief as { spec?: unknown } | null)?.spec);
  const text = (v: unknown, fallback: string | null): string | null => (typeof v === "string" ? v : hasSpec ? null : fallback);
  const layout = currentLayoutId(ad.visualBrief);
  const rawLayout = typeof spec.visual?.layout === "string" ? spec.visual.layout : "";
  const keys = Array.isArray(spec.visual?.assetKeys) ? spec.visual.assetKeys.filter((k): k is string => typeof k === "string") : [];
  return {
    headline: text(spec.headline, ad.headline) ?? ad.headline,
    body: text(spec.body, ad.body),
    cta: text(spec.cta, ad.cta),
    layout,
    layoutName: layout ? layoutName(layout) : rawLayout ? layoutName(rawLayout) : "Automatic",
    imageKeys: keys,
  };
}

// ---------------------------------------------------------------------------
// JSON shapes (what the routes return and the panel consumes)

export interface EditAssetView {
  id: string;
  ratio: string;
  mime: string;
  width: number;
  height: number;
  previewUrl: string;
  downloadUrl: string;
}

/** The ad as the customer sees it right now. */
export interface EditAdSnapshot {
  headline: string;
  body: string | null;
  cta: string | null;
  assets: EditAssetView[];
}

export interface EditBrandPhoto {
  key: string;
  /** Short-lived signed URL (<= 10 min): fine for the open panel, re-fetch the options after that. */
  url: string;
  kind: string;
  width: number;
  height: number;
  /** Used by this ad right now. */
  current: boolean;
}

export interface EditOptionsView {
  adId: string;
  runId: string;
  workspaceId: string;
  editMode: EditMode;
  status: string;
  access: { allowed: boolean; reason: "subscription" | "pass" | "unlimited" | "none" };
  spec: ReturnType<typeof currentSpecFields> & { overrides: EditOverridesView };
  layouts: EditLayout[];
  limits: typeof EDIT_LIMITS;
  brand: { colors: { hex: string; role: string }[]; photos: EditBrandPhoto[]; hasLogo: boolean; id?: string };
  history: { count: number; latestEditId: string | null; canUndo: boolean };
  /** An edit that is queued or running right now (so a reopened panel can pick up where it left off). */
  pending: { jobId: string; editId: string } | null;
  ad: EditAdSnapshot;
}

export type EditJobState = "queued" | "running" | "done" | "failed";

export interface EditJobStatusView {
  state: EditJobState;
  /** Set when state is "done" or "failed" and the engine wrote a result. */
  result?: { ok: true; editId: string; version: number; ratios: string[] } | { ok: false; editId: string; code: EditErrorCode; message: string };
  /** Plain-words reason, set when state is "failed". */
  error?: string;
  /** Set when state is "done": the ad with its newest files. */
  ad?: EditAdSnapshot;
}

/** What the Look tab's style picker gets: small pictures of this ad in other layouts (or why it has none yet). */
export interface StylePreviewsView {
  /** none = nothing asked yet for the ad as it is now; pending = being made; ready = `tiles` are the pictures; failed = could not be made (plain names stay). */
  state: "none" | "pending" | "ready" | "failed";
  /** Ratio of the pictures, like "4:5". */
  ratio?: string;
  tiles: Array<{ layout: string; url: string }>;
}

export interface EditEnqueuedView {
  jobId: string;
  editId: string;
}
