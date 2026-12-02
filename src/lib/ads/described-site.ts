// "Tell Ozzy in one sentence what you sell": the owner's own words stand in for a website the crawl couldn't read.
// Rides the extract job's payload as `described`. Pure TS + zod (copied into the engine: engine/Dockerfile).
// Web builds the payload with describedPayload(); the engine reads it with describedFrom() and turns it into a page with describedPage().
import { z } from "zod";

export const DESCRIBE_MIN = 10;
export const DESCRIBE_MAX = 300;

export const DescribedTextSchema = z
  .string()
  .trim()
  .min(DESCRIBE_MIN, "Add a few more words about what you sell.")
  .max(DESCRIBE_MAX, `That's a bit long. Keep it to ${DESCRIBE_MAX} letters.`);

/** The extract job payload fragment for a described business. Throws on text that is too short or too long. */
export function describedPayload(text: string): { described: { text: string } } {
  return { described: { text: DescribedTextSchema.parse(text) } };
}

/** The owner's words from an extract job payload; null when there are none (or they don't pass the same rules). */
export function describedFrom(payload: unknown): string | null {
  const p = payload && typeof payload === "object" ? (payload as Record<string, unknown>).described : undefined;
  const text = p && typeof p === "object" ? DescribedTextSchema.safeParse((p as Record<string, unknown>).text) : null;
  return text?.success ? text.data : null;
}

/** One page of "site text" holding the owner's words. The lead-in keeps it past the engine's "no readable text" floor even for a short sentence. */
export function describedPage(url: string, text: string): { url: string; title: string; description: string; og: Record<string, string>; text: string } {
  return { url, title: "", description: "", og: {}, text: `The owner of this business describes it in their own words: "${text}"` };
}

/** "mybakery.com" -> "Mybakery": a stand-in name when nothing was read from a site. The owner can change the name on the brand page. */
export function nameFromDomain(domain: string): string {
  const label = domain.replace(/^www\./i, "").split(".")[0] ?? "";
  const words = label.split(/[-_]+/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1));
  return words.join(" ") || domain;
}

/** Plain-words problem with what the owner typed, or null when it is fine to send. */
export function describedProblem(text: string): string | null {
  const r = DescribedTextSchema.safeParse(text);
  return r.success ? null : (r.error.issues[0]?.message ?? "Tell Ozzy what you sell in one sentence.");
}
