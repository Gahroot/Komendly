import { z } from "zod";
import { findReferences, inspectionId, planInput, readReference, requestEvidence, TECHNIQUES } from "@/lib/reference-library/contracts";

import { blueprintInput, similarInput } from "@/lib/reference-library/research";
import { timelineInput } from "@/lib/reference-library/timeline";

export const studioResearchInput = z.discriminatedUnion("action", [
  z.object({ action: z.literal("access") }).strict(),
  z.object({ action: z.literal("search"), input: findReferences }).strict(),
  z.object({ action: z.literal("open"), input: readReference }).strict(),
  z.object({ action: z.literal("blueprint"), input: blueprintInput }).strict(),
  z.object({ action: z.literal("timeline"), input: timelineInput }).strict(),
  z.object({ action: z.literal("similar"), input: similarInput }).strict(),
  z.object({ action: z.literal("inspect"), input: requestEvidence }).strict(),
  z.object({ action: z.literal("inspection"), input: inspectionId }).strict(),
  z.object({ action: z.literal("plan"), input: planInput }).strict(),
  z.object({ action: z.literal("draft"), input: planInput }).strict(),
]);

export type StudioResearchInput = z.input<typeof studioResearchInput>;
export const techniqueLabel: Record<(typeof TECHNIQUES)[number], string> = {
  picture: "Picture editing", motion_graphics: "Motion graphics", structure: "Story structure", sound_design: "Sound design",
};
export const seconds = (ms: number) => `${(ms / 1000).toFixed(3)}s`;
export const sourceInterval = (start: number, end: number) => `${seconds(start)}–${seconds(end)}`;

/** Draft instructions may contain user text and app-owned labels only. IDs, citations, exact
 * technique labels and notes stay in the separate research record, never the production prompt. */
export function studioDraftText(brief: string, targetMs: number, choices: { category: keyof typeof techniqueLabel; use?: string }[]) {
  return [brief, `Target runtime: ${seconds(targetMs)}.`, "Use original or cleared assets only.", ...choices.map(({ category, use }, i) =>
    `Inspiration ${i + 1} (${techniqueLabel[category]})${use ? `: ${use}` : ": adapt the general mechanic in an original way."}`,
  )].join("\n\n");
}
