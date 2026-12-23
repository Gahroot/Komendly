// Landing pages Nolan makes for done-for-you clients. Pure and client-safe. Order of sections follows a long-form VSL page: who it
// is for, promise, video, button, proof, problem, how it works, what you get, reviews, questions, form.
// Storage: AdsEvent "client_page", one row per save (server.ts). Reviews are only ever typed in by a person, never by the AI.
import { z } from "zod";

export const PAGE_EVENT = "client_page";
export const LEAD_EVENT = "client_page_lead";

const text = (max: number) => z.string().trim().max(max);
const httpsUrl = z.string().trim().max(600).refine((u) => { try { return new URL(u).protocol === "https:"; } catch { return false; } }, "Use a full https:// link.");
const optionalUrl = z.union([z.literal(""), httpsUrl]).default("");

export const ClientPage = z.object({
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,48}$/, "Use small letters, numbers and dashes."),
  name: text(80).min(1, "Add the business name."),
  siteUrl: httpsUrl,
  privacyUrl: optionalUrl,
  logoUrl: optionalUrl,
  imageUrl: optionalUrl,
  videoUrl: optionalUrl,
  color: z.string().regex(/^#[0-9a-f]{6}$/i, "Use a colour like #1a73e8."),
  phone: text(40).default(""),
  leadEmail: z.string().trim().email("Add the client's email, so they get the leads."),
  pixelId: z.string().trim().regex(/^(\d{8,20})?$/, "A pixel ID is numbers only.").default(""),
  who: text(80).min(2, "Say who the page is for."),
  promise: text(120).min(5, "Add the headline."),
  intro: text(500).default(""),
  painTitle: text(120).default(""),
  pains: z.array(text(160).min(1)).max(6).default([]),
  steps: z.array(z.object({ title: text(60).min(1), detail: text(200).default("") })).max(4).default([]),
  includes: z.array(text(160).min(1)).max(8).default([]),
  reviews: z.array(z.object({ quote: text(400).min(1), name: text(80).min(1, "Every review needs a name.") })).max(6).default([]),
  faqs: z.array(z.object({ q: text(140).min(1), a: text(400).min(1, "Every question needs an answer.") })).max(8).default([]),
  cta: text(40).min(2, "Add the button words."),
  videoScript: text(6000).default(""),
});
export type ClientPage = z.infer<typeof ClientPage>;

/** draft = saved, not public. live = public. off = taken down. A draft never changes what is live. */
export type PageStatus = "draft" | "live" | "off";

export const ClientPageLead = z.object({
  name: text(100).min(2, "Add your name."),
  phone: text(40).min(7, "Add your phone number."),
  email: z.string().trim().email("Check your email address.").max(200),
  note: text(1000).default(""),
  /** Hidden from people. Anything in it means a bot. */
  company: z.string().max(200).default(""),
});

/** YouTube, Vimeo or a direct .mp4. Anything else is refused, so no unknown site can be framed. */
export function videoEmbed(raw: string): { kind: "iframe" | "file"; src: string } | null {
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== "https:") return null;
  const host = u.hostname.replace(/^www\./, "");
  const yt = host === "youtu.be" ? u.pathname.slice(1) : /^(m\.)?youtube\.com$/.test(host) ? (u.searchParams.get("v") ?? /^\/(?:shorts|embed)\/([\w-]+)/.exec(u.pathname)?.[1]) : null;
  if (yt && /^[\w-]{6,20}$/.test(yt)) return { kind: "iframe", src: `https://www.youtube-nocookie.com/embed/${yt}?rel=0` };
  const vm = host === "vimeo.com" ? /^\/(\d+)(?:\/(\w+))?/.exec(u.pathname) : host === "player.vimeo.com" ? /^\/video\/(\d+)/.exec(u.pathname) : null;
  if (vm) { const hash = vm[2] ?? u.searchParams.get("h"); return { kind: "iframe", src: `https://player.vimeo.com/video/${vm[1]}${hash && /^\w+$/.test(hash) ? `?h=${hash}` : ""}` }; }
  return /\.mp4$/i.test(u.pathname) ? { kind: "file", src: u.href } : null;
}

export const slugify = (s: string): string => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "client";

function luminance(hex: string): number {
  const f = (i: number) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(1) + 0.7152 * f(3) + 0.0722 * f(5);
}
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}
/** Black or white, whichever reads better on the client's colour. */
export const inkOn = (hex: string): string => (contrast(hex, "#ffffff") >= contrast(hex, "#111111") ? "#ffffff" : "#111111");
