import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { AdsHttpError } from "@/lib/ads/workspace";
import { openReference, readIndexedEvidence, searchLibrary } from "@/lib/reference-library/catalog-server";
import { findReferences, inspectionId, planInput, readEvidence, readReference, requestEvidence } from "@/lib/reference-library/contracts";
import { queueReferenceInspection, readReferenceInspection } from "@/lib/reference-library/inspection-server";
import { planFromReferences } from "@/lib/reference-library/plan-server";
import { blueprintInput, publicLeadsInput, similarInput } from "@/lib/reference-library/research";
import { browsePublicLeads, referenceBlueprint, referenceTimeline, similarReferences } from "@/lib/reference-library/research-server";
import { timelineInput } from "@/lib/reference-library/timeline";

export function registerReferenceTools(server: McpServer) {
  const guard = async (fn: () => Promise<CallToolResult>): Promise<CallToolResult> => {
    try { return await fn(); }
    catch (error) {
      const data = error instanceof AdsHttpError ? { code: error.code, error: error.message } : { code: "reference_error", error: "The reference library couldn’t complete this request." };
      return { content: [{ type: "text", text: data.error }], structuredContent: data, isError: true };
    }
  };
  const text = (data: Record<string, unknown>): CallToolResult => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });
  const annotations = { readOnlyHint: true };
  server.registerTool("references_search", { title: "Find editing references", description: "Find specific picture, motion, story or sound-design moments by technique and listener effect. Reports timing, attribution and evidence without guessing performance.", inputSchema: findReferences, annotations }, (input) => guard(async () => text(await searchLibrary(input))));
  server.registerTool("references_open", { title: "Open a reference", description: "Get a format card, timecoded edit observations, sound layers when available, and original source citation.", inputSchema: readReference, annotations }, (input) => guard(async () => text(await openReference(input))));
  server.registerTool("references_public_leads", { title: "Browse official launch and portfolio links", description: "Find link-only public discovery candidates. These links do not count as premium references or verified paid delivery, and no frames or audio are offered.", inputSchema: publicLeadsInput, annotations }, (input) => guard(async () => text(await browsePublicLeads(input))));
  server.registerTool("references_blueprint", { title: "Read a reference blueprint", description: "Get a format card and one or all evidence-linked edit blueprint sections. Includes a separately requestable sound-and-mix timeline, and marks unknown details.", inputSchema: blueprintInput, annotations }, (input) => guard(async () => text(await referenceBlueprint(input))));
  server.registerTool("references_timeline", { title: "Read the source-clock editing timeline", description: "Show observable picture, graphics and sound together around a moment. Use references_frames and references_inspect for permissioned media; unobserved sound timings are not inferred.", inputSchema: timelineInput, annotations }, (input) => guard(async () => text(await referenceTimeline(input))));
  server.registerTool("references_similar", { title: "Find comparable editing moments", description: "Find additional clips using a technique found at a specific reference moment, optionally outside that niche.", inputSchema: similarInput, annotations }, (input) => guard(async () => text(await similarReferences(input))));
  server.registerTool("references_frames", { title: "View recorded reference frames", description: "Get chronological JPEGs and actual timestamps around an interval from the indexed frame sheet. A range can have no indexed frame.", inputSchema: readEvidence, annotations }, (input) => guard(async () => {
    const { frames, ...evidence } = await readIndexedEvidence(input);
    const result = text({ ...evidence, frames: frames.map(({ timestampMs }) => ({ timestampMs })) });
    result.content.push(...frames.map((frame) => ({ type: "image" as const, data: frame.jpeg.toString("base64"), mimeType: "image/jpeg" })));
    return result;
  }));
  server.registerTool("references_inspect", { title: "Inspect an exact reference interval", description: "Queue actual source frames at any eligible time, or a synchronized authorized audio excerpt. Use at most eight frame samples or 12 seconds of audio. Read the returned ticket with references_inspection; no rendering credits are spent.", inputSchema: requestEvidence, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true } }, (input) => guard(async () => text(await queueReferenceInspection(input))));
  server.registerTool("references_plan", { title: "Write an original production plan", description: "On request, adapt selected reference moments to the user’s own brief. Produces a timed shot plan and original audio cues. Does not create or render media.", inputSchema: planInput, annotations: { readOnlyHint: false, destructiveHint: false } }, (input) => guard(async () => text(await planFromReferences(input))));
  server.registerTool("references_inspection", { title: "Read an exact inspection result", description: "Check a ticket from references_inspect. A ready result has actual frame timestamps plus JPEGs, or an MP3 excerpt with the requested source time range.", inputSchema: inspectionId, annotations }, ({ id }) => guard(async () => {
    const { audio, frames, ...status } = await readReferenceInspection(id, true);
    const result = text({ ...status, frames: frames.map(({ timestampMs }) => ({ timestampMs })) });
    result.content.push(...frames.flatMap((f) => f.jpeg ? [{ type: "image" as const, data: f.jpeg.toString("base64"), mimeType: "image/jpeg" }] : []));
    if (audio) result.content.push({ type: "audio", data: audio.toString("base64"), mimeType: "audio/mpeg" });
    return result;
  }));
}
