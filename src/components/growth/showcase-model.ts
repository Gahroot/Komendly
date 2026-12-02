// Pure rules and words for the showcase flow (no React). The limits mirror saveShowcase() in src/lib/growth/creative-hubs-server.ts:
// a business name (slug of at least 3 letters or numbers), at least one of your own finished ads, at most 12 ads, a 300-character line.

/** saveShowcase keeps at most 12 ads (`adIds.slice(0, 12)`). */
export const SHOWCASE_MAX_ADS = 12;
export const SHOWCASE_NAME_MAX = 80;
export const SHOWCASE_BLURB_MAX = 300;

/** What goes public, in plain words. Shown right above the Publish button. */
export const SHOWCASE_PERMISSION = {
  title: "Before you publish",
  shown: "Anyone with the link can see your business name, your one line (if you add one) and the ads you picked. It is also listed on Komendly's customer showcase page.",
  removable: "You can take it down any time from this page.",
} as const;

export const SHOWCASE_OPEN_ERROR = "We couldn't reach Komendly. Check your connection and try again.";

/** Same slug rule as creative-hubs.ts (slugify + isShowcaseSlug), copied here because that file uses node:crypto. */
const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
const isSlug = (s: string) => /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/.test(s);

export interface ShowcaseErrors {
  name?: string;
  ads?: string;
  form?: string;
}

/** Checks before anything is sent. `hasSlug` = this business already has its public address (then the name can't break it). */
export function validateShowcase(v: { title: string; adIds: readonly string[]; hasSlug: boolean }): ShowcaseErrors {
  const errors: ShowcaseErrors = {};
  const title = v.title.trim();
  if (!title) errors.name = "Add your business name.";
  else if (!v.hasSlug && !isSlug(slugify(title))) errors.name = "Use a name with at least 3 letters or numbers.";
  if (v.adIds.length === 0) errors.ads = "Pick at least one ad to show.";
  return errors;
}

/** Puts the server's answer next to the field it is about. */
export function showcaseServerError(status: number, message: string | undefined): ShowcaseErrors {
  const text = message && message.trim() ? message.trim() : "Something went wrong. Please try again.";
  if (status === 409 || /business name/i.test(text)) return { name: text };
  if (/at least one/i.test(text)) return { ads: text };
  return { form: text };
}

/** Tick or untick one ad. Ticking past the limit changes nothing. */
export function toggleAd(selected: readonly string[], id: string, max: number = SHOWCASE_MAX_ADS): string[] {
  if (selected.includes(id)) return selected.filter((x) => x !== id);
  return selected.length >= max ? [...selected] : [...selected, id];
}

export function pickedText(count: number, max: number = SHOWCASE_MAX_ADS): string {
  return `${count} of ${max} picked`;
}

export function showcaseLink(baseUrl: string, slug: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/showcase/${slug}`;
}
