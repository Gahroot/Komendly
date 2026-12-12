// Reference library "explore": browse every entry and ask in plain English. Pure helpers (no Prisma/Next): the server side is
// explore-server.ts. The question is turned into search words + optional filters by the AI gateway (Codex); when that is
// off or slow the raw words are used, so search never stops working.
import { z } from "zod";
import { CONTENT_CLASSES, FORMATS, TECHNIQUES } from "./contracts";

export const exploreInput = z.object({
  question: z.string().trim().max(300).default(""),
  category: z.enum(TECHNIQUES).optional(),
  contentClass: z.enum(CONTENT_CLASSES).optional(),
  format: z.enum(FORMATS).optional(),
  niche: z.string().trim().max(70).optional(),
  offset: z.number().int().min(0).max(5000).default(0),
  limit: z.number().int().min(1).max(48).default(24),
});
export type ExploreInput = z.input<typeof exploreInput>;

/** What the AI reads out of a plain-English question. */
export const interpretation = z.object({
  words: z.array(z.string().trim().min(2).max(40)).max(24),
  category: z.enum(TECHNIQUES).nullish(),
  contentClass: z.enum(CONTENT_CLASSES).nullish(),
  format: z.enum(FORMATS).nullish(),
  summary: z.string().trim().max(160),
});
export type Interpretation = z.infer<typeof interpretation>;

export const INTERPRET_SYSTEM = `You turn a person's plain-English question about video ads and edits into a search over a reference library of professional edits. Each entry has a title, the publisher, a niche, a format, whether it is a paid ad or an organic edit, and editing notes (picture and cuts, motion graphics, story and structure, sound design).
Return JSON: "words": 6-16 lowercase search words and short phrases that such an entry's title or notes might contain: the literal terms in the question plus synonyms and the craft words an editor would use (e.g. "snappy cuts" -> whip, smash cut, jump cut, fast cut, punch-in; "bass hit" -> impact, sub, boom, low hit, thud; "kinetic text" -> kinetic typography, captions, text animation, word by word). Single words work best. "category": one of picture, motion_graphics, structure, sound_design when the question is clearly about one of them, else null. "contentClass": paid_ad or organic_edit only when asked, else null. "format": one of ${FORMATS.join(", ")} only when asked, else null. "summary": under 14 words, plainly what you are looking for ("Fast whip transitions with heavy bass hits").`;

export const SUGGESTIONS = [
  "Fast whip transitions with a heavy bass hit",
  "Kinetic typography that lands on the beat",
  "A hook that stops the scroll in the first second",
  "Smooth product reveal with a soft riser",
  "Explainers where one shape turns into the next",
  "Sound that goes quiet right before the drop",
] as const;

/** Pure: read the AI's JSON, drop anything off-schema. Null when it isn't usable. */
export function parseInterpretation(json: unknown): Interpretation | null {
  // Tolerant: drop unusable words instead of rejecting the whole answer.
  const tidy = json && typeof json === "object" && Array.isArray((json as { words?: unknown }).words)
    ? { ...(json as object), words: ((json as { words: unknown[] }).words).filter((w): w is string => typeof w === "string" && w.trim().length >= 2 && w.trim().length <= 40).slice(0, 24) }
    : json;
  const r = interpretation.safeParse(tidy);
  if (!r.success || !r.data.words.length) return null;
  const words = [...new Set(r.data.words.map((w) => w.toLowerCase().replace(/[^\p{L}\p{N} -]/gu, "").trim()).filter((w) => w.length >= 2))].slice(0, 24);
  return words.length ? { ...r.data, words } : null;
}

/** Pure: how well one entry's text matches the words (title counts double, whole-word hits count more). */
export function relevance(text: { title: string; niche: string; credit: string; notes: string }, words: readonly string[]): number {
  if (!words.length) return 0;
  const lower = { title: text.title.toLowerCase(), meta: `${text.niche} ${text.credit}`.toLowerCase(), notes: text.notes.toLowerCase() };
  let n = 0;
  for (const w of words) {
    const word = new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
    if (word.test(lower.title)) n += 3;
    else if (lower.title.includes(w)) n += 1;
    if (word.test(lower.meta)) n += 2;
    if (word.test(lower.notes)) n += 2;
    else if (lower.notes.includes(w)) n += 1;
  }
  return n;
}

/** Pure: a card's headline when the source title is junk ("View More"). */
export function displayTitle(title: string, credit: string, sourceUrl: string): string {
  const t = title.trim();
  if (t.length >= 8 && !/^(view|read|see|learn|watch|click)\b.*\b(more|here|all)\b/i.test(t) && !/^(home|menu|work|portfolio|case studies?)$/i.test(t)) return t;
  try {
    const slug = new URL(sourceUrl).pathname.split("/").filter(Boolean).pop() ?? "";
    const words = decodeURIComponent(slug).replace(/[-_]+/g, " ").replace(/\b(video production|case study)\b/gi, "").trim();
    if (words.length >= 3) return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
  } catch { /* fall through */ }
  return `${credit} work`;
}

export interface ExploreCard {
  id: string;
  title: string;
  credit: string;
  niche: string;
  format: string;
  contentClass: "paid_ad" | "organic_edit";
  /** inspectable = frames and editing notes in the library; link_only = a public link to the original. */
  availability: "inspectable" | "link_only";
  /** The original (link-only cards open it; inspectable ones open the inspector). */
  sourceUrl: string | null;
  durationMs: number | null;
  /** width / height of the video (for the thumbnail's shape). */
  aspect: number | null;
  thumb: string | null;
  match: { technique: string; text: string; startMs: number; category: string } | null;
}

export interface ExploreResult {
  items: ExploreCard[];
  total: number;
  nextOffset: number | null;
  facets: { niche: Array<{ value: string; count: number }>; format: Array<{ value: string; count: number }>; contentClass: Array<{ value: string; count: number }>; inspectable: number; linkOnly: number };
  /** How the question was read ("ai" = the gateway, "words" = the raw words, null = no question). */
  understood: { by: "ai" | "words"; summary: string; words: string[]; category: string | null; contentClass: string | null; format: string | null } | null;
}
