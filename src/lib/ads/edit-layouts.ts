// Layouts the editor offers. Pure (client-safe). The ids are a COPY of the engine registry
// (engine/src/render/static/layout.ts TEMPLATE_IDS / IMAGE_TEMPLATE_IDS): the web app never imports engine code.
// src/lib/ads/__tests__/edit-layouts.test.ts reads that engine file as text and fails if these lists drift.

/** Every template id the engine renderer knows (copy of TEMPLATE_IDS, same order). */
export const ENGINE_TEMPLATE_IDS = [
  "quote_thought",
  "hero_product",
  "before_after",
  "ui_card",
  "chat_moment",
  "notification",
  "pain_list",
  "testimonial",
  "offer_card",
  "problem_scene",
  "stat_card",
  "founder_note",
  "minimal_type",
  "photo_fullbleed",
  "photo_split",
  "product_spotlight",
  "photo_collage",
  "screenshot_device",
  "photo_caption",
  "photo_before_after",
] as const;
export type EditLayoutId = (typeof ENGINE_TEMPLATE_IDS)[number];

/** Layouts that need a real photo (copy of IMAGE_TEMPLATE_IDS). */
export const ENGINE_IMAGE_TEMPLATE_IDS = [
  "photo_fullbleed",
  "photo_split",
  "product_spotlight",
  "photo_collage",
  "screenshot_device",
  "photo_caption",
  "photo_before_after",
] as const satisfies ReadonlyArray<EditLayoutId>;

/** Ids the renderer draws exactly like `quote_thought` (matchTemplate folds them), so offering them would show the same picture twice. */
export const HIDDEN_LAYOUT_IDS = ["chat_moment", "notification"] as const satisfies ReadonlyArray<EditLayoutId>;

export interface EditLayout {
  id: EditLayoutId;
  /** Plain name the customer sees. */
  name: string;
  /** Needs a photo to look right. */
  photo: boolean;
}

const NAMES: Record<Exclude<EditLayoutId, (typeof HIDDEN_LAYOUT_IDS)[number]>, string> = {
  quote_thought: "Big quote",
  hero_product: "Product front and centre",
  before_after: "Before and after",
  ui_card: "App screen card",
  pain_list: "Checklist",
  testimonial: "Quote from your site",
  offer_card: "Offer card",
  problem_scene: "Scene",
  stat_card: "Big number",
  founder_note: "Personal note",
  minimal_type: "Plain words",
  photo_fullbleed: "Full photo",
  photo_split: "Photo and words",
  product_spotlight: "Product spotlight",
  photo_collage: "Photo collage",
  screenshot_device: "Screen on a device",
  photo_caption: "Photo with caption",
  photo_before_after: "Photo before and after",
};

/** The layouts the picker shows, in engine order. */
export const EDIT_LAYOUTS: readonly EditLayout[] = ENGINE_TEMPLATE_IDS.filter((id): id is keyof typeof NAMES => id in NAMES).map((id) => ({
  id,
  name: NAMES[id],
  photo: (ENGINE_IMAGE_TEMPLATE_IDS as readonly string[]).includes(id),
}));

export function isEditLayoutId(id: string): id is EditLayoutId {
  return (ENGINE_TEMPLATE_IDS as readonly string[]).includes(id);
}

/** Friendly name for any id (hidden aliases read as the layout they render as). Unknown ids get a tidied version of the id. */
export function layoutName(id: string): string {
  const key = id.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if ((HIDDEN_LAYOUT_IDS as readonly string[]).includes(key)) return NAMES.quote_thought;
  if (key in NAMES) return NAMES[key as keyof typeof NAMES];
  const tidy = key.replace(/_/g, " ").trim();
  return tidy ? tidy.charAt(0).toUpperCase() + tidy.slice(1) : "Automatic";
}

/**
 * The picker id for a stored layout: the template the renderer actually used (`render.template`) wins, else the spec's
 * `visual.layout` when it is an exact id. Hidden aliases map to `quote_thought`. Free-text layouts the engine resolves by
 * keyword (e.g. "split screen") return null: the picker then shows "Automatic" selected.
 */
export function currentLayoutId(visualBrief: unknown): EditLayoutId | null {
  const vb = (visualBrief ?? {}) as { render?: { template?: unknown }; spec?: { visual?: { layout?: unknown } } };
  for (const raw of [vb.render?.template, vb.spec?.visual?.layout]) {
    if (typeof raw !== "string") continue;
    const key = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
    if ((HIDDEN_LAYOUT_IDS as readonly string[]).includes(key)) return "quote_thought";
    if (isEditLayoutId(key)) return key;
  }
  return null;
}
