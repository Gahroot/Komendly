// Free lead-magnet tool /tools/animated-video-ad: one sentence + a website -> the visitor's first Ozzy Studio video.
// Studio needs an account, so the page shows 2 real sample videos for the trade, then sign-up opens the Studio with
// the sentence and website prefilled (the existing studioFreeVideos allowance pays for it). Pure TS + zod, client-safe.
import { z } from "zod";
import { STUDIO_EXAMPLES, type StudioExample } from "./examples";

export const STUDIO_TOOL_SLUG = "animated-video-ad";
/** StudioSession.starterId for sessions opened from the tool page (the daily cap counts these). */
export const STUDIO_TOOL_STARTER_ID = "tool_animated_video_ad";
export const STUDIO_TOOL_DEFAULT_CAP = 40;
/** Queued studio_turn jobs at or above this = "Ozzy is busy" on the tool page. */
export const STUDIO_TOOL_BUSY_QUEUE = 20;

/** Global daily cap on free Studio runs from the tool page: env STUDIO_TOOL_DAILY_CAP, default 40. */
export function studioToolDailyCap(env: Record<string, string | undefined>): number {
  const n = Number.parseInt(env.STUDIO_TOOL_DAILY_CAP ?? "", 10);
  return Number.isFinite(n) && n >= 0 ? n : STUDIO_TOOL_DEFAULT_CAP;
}

export const StudioToolInput = z.object({
  website: z.string().trim().max(300).default(""),
  sentence: z.string().trim().min(3).max(300),
});
export type StudioToolInput = z.infer<typeof StudioToolInput>;

/** "acme.com" -> "https://acme.com/"; null when it isn't a public-looking web address. */
export function normalizeToolSite(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes(".") || u.username || u.password) return null;
    return u.href;
  } catch {
    return null;
  }
}

export type StudioToolErrorCode = "invalid" | "site_unreadable" | "busy" | "cap_reached" | "rate_limited" | "off" | "internal";

/** Plain message per failure state (the page adds the next-step button). */
export const STUDIO_TOOL_MESSAGES: Record<StudioToolErrorCode, string> = {
  invalid: "Tell Ozzy what ad you want in one sentence.",
  site_unreadable: "We couldn't open that website. Check the address and try again. Or go on without it and Ozzy works from your sentence.",
  busy: "Ozzy is busy right now. Try again in a few minutes.",
  cap_reached: "Today's free videos from this page are gone. Come back tomorrow. Or make free image ads from your website now.",
  rate_limited: "You tried a lot in the last hour. Take a break and try again later.",
  off: "This tool is taking a short break. Back soon!",
  internal: "Something went wrong. Please try again.",
};

/** The first message Ozzy gets in the Studio. */
export function studioToolPrompt(i: { sentence: string; site: string | null }): string {
  const s = i.sentence.replace(/\s+/g, " ").trim().slice(0, 300);
  return i.site ? `${s}\nUse my brand: logo and colors from my website. My website: ${i.site}` : s;
}

/** Studio with the prompt prefilled (it starts right away); signed-out visitors sign up first (kept in `next`). */
export function studioToolHref(prompt: string, signedIn: boolean): string {
  const studio = `/studio?prompt=${encodeURIComponent(prompt.slice(0, 2000))}&from=${STUDIO_TOOL_SLUG}`;
  return signedIn ? studio : `/register?next=${encodeURIComponent(studio)}`;
}

const TRADES: ReadonlyArray<[string, RegExp]> = [
  ["roofer", /roof|shingle|gutter|siding|storm damage/i],
  ["plumber", /plumb|pipe|drain|leak|water heater|sewer|\bhvac|\bac\b|a\/c|air condition|furnace|heating|tune-?up|electric/i],
  ["landscaper", /lawn|landscap|garden|yard|mow|tree|snow removal|irrigation|pool/i],
  ["dentist", /dent|teeth|tooth|smile|ortho|clinic|chiro|spa|salon|med\b|doctor|vet\b/i],
  ["dessert", /bak|cake|cookie|ice cream|dessert|caf[eé]|coffee|restaurant|food|pizza|bar\b|grill|donut|shop|store|boutique/i],
];
/** Second sample for each trade: a close neighbour. */
const NEIGHBOUR: Readonly<Record<string, string>> = { roofer: "plumber", plumber: "roofer", landscaper: "roofer", dentist: "dessert", dessert: "landscaper" };

/** 2 real sample videos for the visitor's trade (sentence + site words), best match first. */
export function pickToolSamples(sentence: string, site: string | null): StudioExample[] {
  const text = `${sentence} ${site ? site.replace(/^https?:\/\//, "").replace(/[./-]+/g, " ") : ""}`;
  const first = TRADES.find(([, re]) => re.test(text))?.[0] ?? "plumber";
  const ids = [first, NEIGHBOUR[first] ?? "dessert"];
  return ids.map((id) => STUDIO_EXAMPLES.find((e) => e.id === id)).filter((e): e is StudioExample => Boolean(e));
}

/** "Roofer: “My roof’s leaking”" -> "Roofer" (the trade part of a sample label). */
export const sampleTrade = (ex: StudioExample) => ex.label.split(":")[0].trim();
