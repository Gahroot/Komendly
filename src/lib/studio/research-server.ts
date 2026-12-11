import { currentAgent, runAsAgent } from "@/lib/agent-keys/context";
import { getCookieUser } from "@/lib/auth";
import { AdsHttpError } from "@/lib/ads/workspace";
import { getReferenceFrame, openReference, requireReferenceAccess, searchLibrary } from "@/lib/reference-library/catalog-server";
import { httpsUrl, referenceId } from "@/lib/reference-library/contracts";
import { queueReferenceInspection, readReferenceInspection } from "@/lib/reference-library/inspection-server";
import { planFromReferences } from "@/lib/reference-library/plan-server";
import { referenceBlueprint, referenceTimeline, similarReferences } from "@/lib/reference-library/research-server";
import { studioDraftText, studioResearchInput } from "./research";
import { requireStudioSession } from "./server";

const notFound = () => new AdsHttpError(404, "not_found", "Not found.");
const assetNotFound = () => new AdsHttpError(404, "asset_not_found", "This media is no longer available.");
const studioMedia = (id: string, kind: "frame" | "inspection", target: string, asset: number | "audio") =>
  `/api/studio/sessions/${encodeURIComponent(id)}/references/media/${kind}/${target}/${asset}`;
const sourceCitation = <T extends { url: string }>(citation: T) => ({ ...citation, url: httpsUrl.safeParse(citation.url).data ?? null });

/** The shared library selects a cookie user's oldest workspace unless given a request-local
 * workspace. Bind it to the authorized session's workspace, never a body param or the primary
 * workspace. A bound agent cannot use a session in another workspace it happens to belong to.
 * Raw bearer auth is intentionally not accepted here (it doesn't carry the binding). */
async function inSession<T>(sessionId: string, run: () => Promise<T>): Promise<T> {
  const agent = currentAgent();
  const user = agent?.user ?? await getCookieUser();
  if (!user) throw new AdsHttpError(401, "unauthenticated", "Sign in to research references with Ozzy.");
  const access = await requireStudioSession(sessionId);
  const { session, workspace } = access;
  if (access.user.id !== user.id || session.id !== sessionId || workspace.id !== session.workspaceId || (agent && agent.workspaceId !== workspace.id)) throw notFound();
  if (workspace.suspendedAt) throw new AdsHttpError(403, "suspended", "This workspace is suspended.");
  if (session.archivedAt) throw new AdsHttpError(409, "archived", "Restore this Studio session to research references.");
  // Shared entitlement will independently re-check workspace membership through this binding.
  return runAsAgent(agent ?? { user, workspaceId: workspace.id, via: "api", keyId: "studio-session" }, run);
}

export async function runStudioResearch(sessionId: string, raw: unknown) {
  return inSession(sessionId, async () => {
    const parsed = studioResearchInput.safeParse(raw);
    if (!parsed.success) throw new AdsHttpError(400, "invalid_reference_input", "Check the search, time range, or brief and try again.");
    const request = parsed.data;
    switch (request.action) {
      case "access": {
        const { access } = await requireReferenceAccess();
        return { action: request.action, access } as const;
      }
      case "search": {
        const result = await searchLibrary(request.input);
        return { action: request.action, ...result, items: result.items.map((item) => ({ ...item, citation: sourceCitation(item.citation) })) } as const;
      }
      case "open": {
        const { frames, ...reference } = await openReference(request.input);
        return { action: request.action, reference: {
          ...reference, citation: sourceCitation(reference.citation),
          frames: frames.map(({ timestampMs }) => ({ timestampMs, path: studioMedia(sessionId, "frame", request.input.id, timestampMs) })),
        } } as const;
      }
      case "blueprint": {
        const { reference, sections } = await referenceBlueprint(request.input);
        return { action: request.action, reference: { ...reference, source: sourceCitation(reference.source) }, sections: sections.map((section) => ({
          ...section, moments: section.moments.map(({ frames, ...moment }) => ({ ...moment, frames: frames.map(({ timestampMs }) => ({ timestampMs, path: studioMedia(sessionId, "frame", request.input.id, timestampMs) })) })),
        })) } as const;
      }
      case "timeline": {
        const timeline = await referenceTimeline(request.input);
        return { action: request.action, ...timeline, source: sourceCitation(timeline.source), frames: timeline.frames.map(({ timestampMs }) => ({ timestampMs, path: studioMedia(sessionId, "frame", timeline.referenceId, timestampMs) })) } as const;
      }
      case "similar": {
        const result = await similarReferences(request.input);
        return { action: request.action, ...result, from: { ...result.from, source: sourceCitation(result.from.source) }, items: result.items.map((item) => ({ ...item, citation: sourceCitation(item.citation) })) } as const;
      }
      case "inspect":
        return { action: request.action, ...await queueReferenceInspection(request.input) } as const;
      case "inspection": {
        const { id, referenceId, status, kind, reason, requested, frames, audioPath } = await readReferenceInspection(request.input.id);
        return { action: request.action, id, referenceId, status, kind, reason, requested,
          frames: frames.map(({ timestampMs }) => ({ timestampMs, path: studioMedia(sessionId, "inspection", id, timestampMs) })),
          audioPath: audioPath ? studioMedia(sessionId, "inspection", id, "audio") : null,
        } as const;
      }
      case "plan": {
        // The shared planner uses the Codex subscription, structured evidence and a separate
        // system instruction that publisher observations are data. No Studio turn is created.
        const plan = await planFromReferences(request.input);
        return { action: request.action, plan: { ...plan, inspirations: plan.inspirations.map(({ sourceUrl, ...inspiration }) => ({ ...inspiration, sourceUrl: httpsUrl.safeParse(sourceUrl).data ?? null })) } } as const;
      }
      case "draft": {
        const { brief, targetMs, selections } = request.input;
        const references = await Promise.all(selections.map(async (selection) => {
          const reference = await openReference({ id: selection.referenceId });
          const moment = reference.moments.find((m) => m.id === selection.momentId);
          if (!moment || reference.availability !== "inspectable") throw new AdsHttpError(404, "draft_reference_unavailable", "One of these moments is no longer available.");
          const { id: momentId, startMs, endMs, category, technique } = moment;
          return { referenceId: reference.id, momentId, startMs, endMs, category, technique, use: selection.use, citation: sourceCitation(reference.citation) };
        }));
        return { action: request.action, text: studioDraftText(brief, targetMs, references), references } as const;
      }
    }
  });
}

export type StudioResearchResult = Awaited<ReturnType<typeof runStudioResearch>>;

/** Media keeps the Studio session gate as well as the library's entitlement, rights and ticket checks. */
export async function readStudioResearchMedia(sessionId: string, kind: string, target: string, asset: string) {
  return inSession(sessionId, async () => {
    const time = /^\d{1,7}$/.test(asset) ? Number(asset) : null;
    const isAudio = kind === "inspection" && asset === "audio";
    if (!referenceId.safeParse(target).success || (time === null && !isAudio)) throw assetNotFound();
    if (kind === "frame" && time !== null) return { bytes: await getReferenceFrame(target, time), contentType: "image/jpeg" };
    if (kind !== "inspection") throw assetNotFound();
    const { audio, frames } = await readReferenceInspection(target, true);
    const bytes = isAudio ? audio : frames.find((frame) => frame.timestampMs === time)?.jpeg;
    if (!bytes) throw assetNotFound();
    return { bytes, contentType: isAudio ? "audio/mpeg" : "image/jpeg" };
  });
}
