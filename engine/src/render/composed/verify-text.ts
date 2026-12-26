// Strict vision QC of a composed ad: all visible text must be in the brief; no quotes, numbers, badges, faces.
import { z } from "zod";
import type { AIProvider } from "../../providers/types";

const Read = z.object({
  headline: z.string(),
  cta: z.string(),
  allText: z.array(z.string()).describe("every separate piece of designed ad text (headline, subline, button, captions, quotes), verbatim"),
  incidentalText: z.array(z.string()).describe("text that is part of a pictured object: words inside a device/app screenshot, or printed on a product label/packaging"),
  hasQuoteOrAttribution: z.boolean(),
  hasBadgeOrStars: z.boolean(),
  badgeOnlyInReference: z.boolean().describe("true only when every badge, seal, emblem or star counted in hasBadgeOrStars is physically printed on the pictured product, exactly as on that product in a reference image; false when any is drawn in the ad's own layout, was added to the product, or there is none").optional(),
  hasHumanFace: z.boolean(),
  hasThirdPartyBrand: z.boolean().describe("a recognisable logo or storefront sign of another company is prominent"),
  hasFrame: z.boolean().describe("a drawn border or frame runs around the whole ad"),
  topLeftEmpty: z.boolean().describe("true if the top-left 18% x 12% area has no text and no product"),
  textBoxes: z.array(z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() })).describe("bounding box of every designed text block (headline lines, subline, button), as fractions 0-1 of image width/height from the top-left"),
  screenUi: z.enum(["none", "matches_reference", "other"]).describe("any phone/laptop/monitor screen with UI: none, matches the reference screenshot (image 2 if given), or other/invented UI"),
  productNotInReferences: z.boolean().describe("a product, device, gadget or piece of hardware is featured that does not appear in any reference image (generic props like furniture, plants, a ladder do not count)"),
  hasFakeUi: z.boolean().describe("a button-shaped pill/box around the CTA, a notification card or toast, play button, checkbox, poll or app-style chat bubble drawn into the ad (not inside a real screenshot)").optional(),
  fakeUiOnlyInReference: z.boolean().describe("true when every UI element counted in hasFakeUi is part of a reference image reproduced in the ad (the brand's own screenshot or graphic), not drawn into the ad's own layout; false otherwise or when there is no UI").optional(),
  referenceText: z.array(z.string()).describe("every piece of text visible in the reference images (images 2+), verbatim; empty when there are no references").optional(),
  misspelledWords: z.array(z.string()).describe("any word in the designed ad text that is misspelled, garbled or not a real word, exactly as rendered").optional(),
  hasInventedData: z.boolean().describe("a chart, graph, dashboard figure or data visual that is not a real screenshot"),
  dataOnlyInReference: z.boolean().describe("true when every chart/graph/data visual in the ad is part of a reproduced reference image (the brand's real screenshot), not invented").optional(),
});
export type ReadBack = z.infer<typeof Read>;
export interface Allowed { headline: string; cta?: string; body?: string; brandName: string; screenshotRef?: { mediaType: string; base64: string }; productRefs?: Array<{ mediaType: string; base64: string }>; /** Service business (isServiceBrand): the things it works on (luggage, a roof) are not invented products. */ service?: boolean }
export interface TextCheck { ok: boolean; reasons: string[]; read: ReadBack | null; costMicros: number }

export function normText(s: string): string {
  return s.toLowerCase().replace(/[’‘`]/g, "'").replace(/[“”"]/g, "").replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Pure judgement of a read-back against the brief. */
export function judge(read: ReadBack, a: Allowed): string[] {
  const reasons: string[] = [];
  // Real brand references were given: text, UI and charts that are part of those images (a screenshot's own words,
  // an og-image's tagline) belong to the brand and are not invented. Without references nothing can match one.
  const hasRefs = (a.productRefs?.length ?? 0) > 0 || Boolean(a.screenshotRef);
  const refText = hasRefs ? normText([...(read.referenceText ?? []), ...read.incidentalText].join(" ")) : "";
  const fromRef = (t: string) => {
    const n = normText(t);
    return Boolean(n && refText && refText.includes(n));
  };
  if (normText(read.headline) !== normText(a.headline)) reasons.push(`headline reads "${read.headline}"`);
  if (a.cta && normText(read.cta) !== normText(a.cta)) reasons.push(`cta reads "${read.cta}"`);
  // The brand name is never drawn by the model (the real logo is overlaid later), unless it is part of the copy.
  const brand = normText(a.brandName);
  const copy = normText([a.headline, a.cta ?? "", a.body ?? ""].join(" "));
  for (const t of read.allText) if (brand && normText(t) === brand && !copy.includes(brand)) reasons.push(`drawn brand name "${t}"`);
  const allowed = copy;
  const allowedWords = new Set(allowed.split(" "));
  for (const t of read.allText) {
    const n = normText(t);
    if (!n) continue;
    if (allowed.includes(n)) continue;
    const words = n.split(" ");
    if (words.every((w) => allowedWords.has(w))) continue;
    if (fromRef(t)) continue;
    reasons.push(`extra text "${t}"`);
  }
  void read.incidentalText;
  const briefNums = new Set(allowed.match(/\d+/g) ?? []);
  const refNums = new Set(refText.match(/\d+/g) ?? []);
  for (const t of read.allText) for (const d of t.match(/\d+/g) ?? []) if (!briefNums.has(d) && !(refNums.has(d) && fromRef(t))) reasons.push(`number "${d}" not in brief`);
  // The headline is often a first-person thought set in quotes; only an extra quote or a credit counts.
  const extra = reasons.some((r) => r.startsWith("extra text"));
  if (read.hasQuoteOrAttribution && extra) reasons.push("quote/attribution");
  // A certification mark or star printed on the real product (a paddle, a pen) is the product, not an invented badge.
  if (read.hasBadgeOrStars && !(hasRefs && read.badgeOnlyInReference)) reasons.push("badge or stars");
  if (read.hasHumanFace) reasons.push("human face");
  if (read.hasThirdPartyBrand) reasons.push("third-party brand prominent");
  if (read.hasFrame) reasons.push("frame around ad");
  if (read.hasFakeUi && !(hasRefs && read.fakeUiOnlyInReference)) reasons.push("fake UI element (button/pill/notification)");
  const copyWords = new Set(copy.split(" "));
  for (const w of read.misspelledWords ?? []) if (normText(w) && !copyWords.has(normText(w))) reasons.push(`misspelled "${w}"`);
  if (read.hasInventedData && !(hasRefs && read.dataOnlyInReference)) reasons.push("invented chart or data visual");
  // With no references at all there is nothing to compare against: every product/fixture the scene shows would
  // "not be in the references" (maxteriors: 100% of lighting scenes failed). Third-party brands/UI are still checked.
  if (read.productNotInReferences && hasRefs && !a.service) reasons.push("product_not_in_references");
  if (read.screenUi === "other" || (read.screenUi === "matches_reference" && !a.screenshotRef)) reasons.push("invented screen UI");
  return [...new Set(reasons)];
}

function hasRefsFor(a: Allowed): boolean {
  return (a.productRefs?.length ?? 0) > 0 || Boolean(a.screenshotRef);
}

export async function verifyText(provider: AIProvider, png: Buffer, a: Allowed, signal?: AbortSignal): Promise<TextCheck> {
  const res = await provider.text({
    system: "You audit ad images. Transcribe text exactly as rendered (do not fix spelling) and report quotes, testimonials, attributions, badges, star ratings and human faces truthfully.",
    prompt: "Image 1 is the ad" + ((a.productRefs?.length ?? 0) > 0 ? "; the following images are the real brand references (products, photos, screenshots) the ad may show" : a.screenshotRef ? "; image 2 is the real product screenshot it may show on a screen" : "") + ". Read the ad. Put the designed ad text in allText (a logo wordmark counts). Put words that belong to a pictured screenshot or a product label in incidentalText instead." + (hasRefsFor(a) ? " Transcribe the text visible in the reference images into referenceText; a reference reproduced in the ad (with its own words, buttons or charts) is the brand's real image, not invented." : " There are no reference images: productNotInReferences = false.") + " hasQuoteOrAttribution = a testimonial quote or a person's name/credit OTHER than the main headline.",
    jsonSchema: z.toJSONSchema(Read) as Record<string, unknown>,
    images: [{ mediaType: "image/png", base64: png.toString("base64") }, ...(a.productRefs ?? (a.screenshotRef ? [a.screenshotRef] : []))],
    signal,
  });
  const p = Read.safeParse(res.json);
  if (!p.success) return { ok: false, reasons: ["unreadable QC response"], read: null, costMicros: res.usage.costMicros };
  const reasons = judge(p.data, a);
  return { ok: reasons.length === 0, reasons, read: p.data, costMicros: res.usage.costMicros };
}
