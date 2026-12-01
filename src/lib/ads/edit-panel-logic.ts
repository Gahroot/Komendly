// Pure logic of the Edit panel (no React, no server imports): form <-> patch, limits, and the polling rules.
// The component (src/components/ads/edit-ad-panel.tsx) only wires these to inputs, so they can be tested without a browser.
import { AdEditPatchSchema, describePatch, type AdEditPatch } from "./edit-contract";
import { EDIT_LIMITS, type EditJobStatusView, type EditOptionsView, type EditTheme } from "./edit-view";

/** What the customer has chosen for the photo. */
export type PhotoChoice = { mode: "keep" } | { mode: "none" } | { mode: "pick"; key: string };

export interface EditForm {
  headline: string;
  body: string;
  cta: string;
  /** Layout id chosen, or null = leave as it is. */
  layout: string | null;
  /** Accent colour chosen (#RRGGBB), or null = leave as it is. */
  accent: string | null;
  theme: EditTheme | null;
  logo: "show" | "hide" | null;
  photo: PhotoChoice;
}

/** The form for an ad as it is now (nothing changed yet). */
export function formFromOptions(o: Pick<EditOptionsView, "spec">): EditForm {
  return { headline: o.spec.headline, body: o.spec.body ?? "", cta: o.spec.cta ?? "", layout: null, accent: null, theme: null, logo: null, photo: { mode: "keep" } };
}

const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").trim() === (b ?? "").trim();

export type PatchResult = { ok: true; patch: AdEditPatch } | { ok: false; error: string } | { ok: "empty" };

/** Everything that differs from the ad as it is now (no limit checks). Shared by the patch and the tab dots so they can't disagree. */
function diffOf(o: Pick<EditOptionsView, "spec">, f: EditForm): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  const headline = f.headline.trim();
  if (!same(headline, o.spec.headline)) patch.headline = headline;
  if (!same(f.body, o.spec.body)) patch.body = f.body.trim() || null;
  if (!same(f.cta, o.spec.cta)) patch.cta = f.cta.trim() || null;
  if (f.layout && f.layout !== o.spec.layout) patch.layout = f.layout;
  if (f.accent && f.accent.toUpperCase() !== (o.spec.overrides.accent ?? "").toUpperCase()) patch.accent = f.accent;
  if (f.theme && f.theme !== o.spec.overrides.theme) patch.theme = f.theme;
  if (f.logo && f.logo !== o.spec.overrides.logo) patch.logo = f.logo;
  const hadPhoto = o.spec.imageKeys.length > 0;
  if (f.photo.mode === "pick" && !(o.spec.imageKeys.length === 1 && o.spec.imageKeys[0] === f.photo.key)) patch.imageKey = f.photo.key;
  if (f.photo.mode === "none" && hadPhoto) patch.imageKey = null;
  return patch;
}

/** Only what differs from the ad as it is now. `empty` = nothing to apply yet; `ok:false` = something to fix first (plain words). */
export function patchFromForm(o: Pick<EditOptionsView, "spec">, f: EditForm): PatchResult {
  const headline = f.headline.trim();
  if (!headline) return { ok: false, error: "Add a headline. It can't be empty." };
  if (headline.length > EDIT_LIMITS.headline) return { ok: false, error: `Shorten the headline to ${EDIT_LIMITS.headline} characters or fewer.` };
  if (f.body.trim().length > EDIT_LIMITS.body) return { ok: false, error: `Shorten the body text to ${EDIT_LIMITS.body} characters or fewer.` };
  if (f.cta.trim().length > EDIT_LIMITS.cta) return { ok: false, error: `Shorten the button text to ${EDIT_LIMITS.cta} characters or fewer.` };
  const patch = diffOf(o, f);
  if (Object.keys(patch).length === 0) return { ok: "empty" };
  const parsed = AdEditPatchSchema.safeParse(patch);
  return parsed.success ? { ok: true, patch: parsed.data } : { ok: false, error: "Check your changes and try again." };
}

/** The four groups of controls, in the order the panel shows them. Plain words, no jargon. */
export const EDIT_TABS = [
  { id: "words", label: "Words" },
  { id: "look", label: "Look" },
  { id: "photo", label: "Photo & logo" },
  { id: "ask", label: "Ask Ozzy" },
] as const;
export type EditTab = (typeof EDIT_TABS)[number]["id"];

const TAB_OF_FIELD: Record<string, EditTab> = { headline: "words", body: "words", cta: "words", layout: "look", accent: "look", theme: "look", imageKey: "photo", logo: "photo" };

/** Which tabs hold an unsaved change (drives the small dot on a tab). "Ask Ozzy" has no controls of its own, so it never has one. */
export function touchedTabs(o: Pick<EditOptionsView, "spec">, f: EditForm): Record<EditTab, boolean> {
  const out: Record<EditTab, boolean> = { words: false, look: false, photo: false, ask: false };
  for (const key of Object.keys(diffOf(o, f))) out[TAB_OF_FIELD[key] ?? "words"] = true;
  return out;
}

/** Fill the form from a patch (a chat proposal). Fields the patch doesn't mention keep what the customer already typed. */
export function applyPatchToForm(f: EditForm, p: AdEditPatch): EditForm {
  return {
    headline: p.headline ?? f.headline,
    body: p.body === undefined ? f.body : (p.body ?? ""),
    cta: p.cta === undefined ? f.cta : (p.cta ?? ""),
    layout: p.layout ?? f.layout,
    accent: p.accent ?? f.accent,
    theme: p.theme ?? f.theme,
    logo: p.logo ?? f.logo,
    photo: p.imageKey === undefined ? f.photo : p.imageKey === null ? { mode: "none" } : { mode: "pick", key: p.imageKey },
  };
}

/** The sentence under a proposal or the pending change (same deterministic text the contract builds). */
export function summaryOf(r: PatchResult): string | null {
  return r.ok === true ? describePatch(r.patch) : null;
}

/** "42 / 90" counter text and whether it is over. */
export function counter(text: string, limit: number): { label: string; over: boolean } {
  const n = text.trim().length;
  return { label: `${n} / ${limit}`, over: n > limit };
}

// ---------------------------------------------------------------------------
// Polling: every 1.5 s for up to 90 s, then a calm "still working" state.

export const POLL_INTERVAL_MS = 1500;
export const POLL_MAX_MS = 90_000;

export type PollDecision = "wait" | "done" | "failed" | "timeout";

/** What to do after one status answer (`null` = the request itself failed, e.g. a blip: keep going until the time is up). */
export function pollDecision(status: Pick<EditJobStatusView, "state"> | null, elapsedMs: number): PollDecision {
  if (status?.state === "done") return "done";
  if (status?.state === "failed") return "failed";
  return elapsedMs >= POLL_MAX_MS ? "timeout" : "wait";
}

/** Browser-side pre-check of an upload for instant feedback (the server checks the real file again). */
export function precheckUpload(file: { type: string; size: number }, maxBytes: number): string | null {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) return "Choose a JPG, PNG or WebP photo.";
  if (file.size > maxBytes) return `That photo is too big. Keep it under ${Math.round(maxBytes / (1024 * 1024))} MB.`;
  return null;
}

/**
 * Does this card/lightbox show the Edit button? Ready still ads only ("live" = editable, "redo" = the panel explains why not).
 * Motion, unfinished, locked and bonus ads never get one (the run view leaves `editMode` off for them). Free workspaces
 * still see the button: the panel opens locked, which is where the upgrade card lives.
 */
export function showEditButton(ad: { kind: string; status: string; editMode?: "live" | "redo"; locked?: boolean; restoring?: boolean }): boolean {
  if (ad.kind === "motion" || ad.status !== "ready" || ad.locked || ad.restoring) return false;
  return ad.editMode === "live" || ad.editMode === "redo";
}
