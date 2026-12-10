import { z } from "zod";
import { referenceId, readReference, type ReferenceMoment } from "./contracts";

export const BLUEPRINT_SECTIONS = ["hook_and_narrative", "shots_and_motion", "look_and_delivery", "sound_and_mix", "packaging"] as const;
export type BlueprintSection = (typeof BLUEPRINT_SECTIONS)[number];
export const blueprintInput = readReference.extend({ section: z.enum(BLUEPRINT_SECTIONS).optional() });
export const similarInput = readReference.extend({ momentId: referenceId, acrossNiches: z.boolean().default(false), limit: z.number().int().min(1).max(10).default(5) });
export const saveInput = z.object({ id: referenceId, momentId: referenceId, note: z.string().trim().max(600).default("") });
export const savedIdInput = z.object({ id: referenceId });

const evidenceFor: Record<BlueprintSection, (m: ReferenceMoment) => boolean> = {
  hook_and_narrative: (m) => m.startMs < 3000 || m.category === "structure",
  shots_and_motion: (m) => m.category === "picture" || m.category === "motion_graphics",
  look_and_delivery: (m) => m.category === "motion_graphics" && /compos|type|caption|light|colou?r|graphic|visual/i.test(`${m.technique} ${m.observation}`),
  sound_and_mix: (m) => m.category === "sound_design",
  packaging: (m) => m.category === "structure" && /cover|headline|offer|call to action|^cta|aspect|placement/i.test(`${m.technique} ${m.observation}`),
};
export const sectionTitles: Record<BlueprintSection, string> = {
  hook_and_narrative: "Hook and narrative", shots_and_motion: "Shots, motion and edit timing", look_and_delivery: "Look and delivery",
  sound_and_mix: "Sound design and mix", packaging: "Packaging and structure",
};
export function blueprintSections(moments: ReferenceMoment[], frames: {timestampMs: number; path: string}[], section?: BlueprintSection) {
  return (section ? [section] : BLUEPRINT_SECTIONS).map((key) => {
    const found = moments.filter(evidenceFor[key]).map((moment) => ({ ...moment, frames: frames.filter((frame) => frame.timestampMs >= Math.max(0, moment.startMs - 250) && frame.timestampMs <= moment.endMs + 250).slice(0, 8) }));
    return { key, title: sectionTitles[key], state: found.length ? "observed" : "unavailable", moments: found };
  });
}
export const publicLeadsInput = z.object({ query: z.string().trim().max(120).default(""), limit: z.number().int().min(1).max(24).default(12) });
