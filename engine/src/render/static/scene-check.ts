// Generated scene images (problem_scene / generateImagery) must be pure pictures: the subject is stripped of layout and
// copy instructions, and a vision read-back rejects any readable text, number, price, logo or UI the model drew anyway
// (komendly.com, 2 Dec: "Launch Kit $149" baked into a scene whose copy said $97).
import { z } from "zod";
import type { AdSpec } from "../../../../src/lib/ads/contracts";
import type { AIProvider, UsageMeter } from "../../providers/types";

/** Sentences of a visual brief that are about type, copy, layout or UI (not about what the picture shows). */
const DESIGN_SENTENCE = /\b(type|typography|typeset|headline|text|font|copy|cta|button|arrow|logo|wordmark|price|pricing|quote|caption|label|panel|layout|words?|letters?|numbers?|emphasis|plain-text|ui|screenshot|artwork|overlay|badge|sticker|title|tagline)\b|\$|\d/i;

/** What a generated scene shows: the brief's picture sentences only (no "Retry:" notes, no type/layout/copy instructions). */
export function sceneSubject(spec: AdSpec): string {
  const raw = (spec.visual.imageryPrompt ?? spec.visual.concept).split("||")[0] ?? "";
  const kept = raw.split(/(?<=[.!?])\s+/).map((t) => t.trim()).filter((t) => t && !DESIGN_SENTENCE.test(t));
  return kept.join(" ") || `a real everyday scene that shows this situation without any writing: ${spec.angle.replace(/["$\d]/g, "").slice(0, 160)}`;
}

const SceneRead = z.object({
  readableText: z.array(z.string()).describe("every word, letter, number or price visible anywhere in the image (signs, screens, packaging, posters, labels), verbatim; empty when there is none"),
  hasUi: z.boolean().describe("an app/website interface, screen with UI, button, chat bubble or notification is visible"),
  hasLogo: z.boolean().describe("a logo, brand mark or wordmark is visible"),
});

export interface SceneCheck { ok: boolean; reasons: string[] }

/** Pure judgement of a scene read-back: any readable text, UI or logo rejects the image. */
export function judgeScene(read: z.infer<typeof SceneRead>): SceneCheck {
  const reasons: string[] = [];
  const text = read.readableText.map((t) => t.trim()).filter(Boolean);
  if (text.length) reasons.push(`readable text "${text.slice(0, 3).join(" / ").slice(0, 120)}"`);
  if (read.hasUi) reasons.push("UI in scene");
  if (read.hasLogo) reasons.push("logo in scene");
  return { ok: reasons.length === 0, reasons };
}

/**
 * Vision check of a generated scene. A provider without a text model (test fakes) or a failed check call returns ok
 * with a reason noted (fail-open: a QC outage must not cost the ad its picture; the ad's own vision QC still runs).
 */
export async function verifyScene(provider: AIProvider, png: Buffer, usage: UsageMeter[], signal?: AbortSignal): Promise<SceneCheck> {
  if (typeof (provider as Partial<AIProvider>).text !== "function") return { ok: true, reasons: ["unchecked"] };
  try {
    const res = await provider.text({
      system: "You audit generated background photos for ads. Report every visible piece of writing truthfully, however small, blurry or partial.",
      prompt: "List all readable text (words, letters, numbers, prices) anywhere in this image, and whether it shows UI or a logo.",
      jsonSchema: z.toJSONSchema(SceneRead) as Record<string, unknown>,
      images: [{ mediaType: "image/png", base64: png.toString("base64") }],
      signal,
    });
    usage.push(res.usage);
    const p = SceneRead.safeParse(res.json);
    return p.success ? judgeScene(p.data) : { ok: true, reasons: ["unreadable scene check"] };
  } catch (e) {
    if (signal?.aborted) throw e;
    return { ok: true, reasons: [`scene check failed: ${e instanceof Error ? e.message.slice(0, 80) : "error"}`] };
  }
}
