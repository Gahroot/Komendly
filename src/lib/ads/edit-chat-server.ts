// Server side of chat editing: who may ask, how often, what facts the model may reuse, and the one model call.
// Order: signed-in member of the ad's workspace -> still, ready, template-made ad -> paid (canEditAds, read from the DB)
// -> message checks -> per-workspace hourly limit -> model. Anything the model can say is reduced to a validated patch
// (edit-chat.ts); the answer is a proposal only, nothing is queued here.
import { prisma } from "@/lib/prisma";
import { gatewayText } from "@/lib/ai-gateway/client";
import { rateLimit } from "./abuse";
import { ExtractionSchema } from "./contracts";
import { checkChatMessage, EDIT_CHAT_PURPOSE, EDIT_CHAT_RATE, proposeEditFromChat, type ChatTextFn, type EditChatContext, type EditChatResult } from "./edit-chat";
import { assertEntitled, assertLiveEditable, requireAdMember } from "./edit-server";
import { currentSpecFields, overridesOf } from "./edit-view";
import { AdsHttpError } from "./workspace";

export const EDIT_CHAT_UNAVAILABLE = "Chat editing isn't available right now. You can still change the ad with the fields in this panel.";

type Member = Awaited<ReturnType<typeof requireAdMember>>;

export interface EditChatDeps {
  requireAdMember: (adId: string) => Promise<Member>;
  assertLiveEditable: typeof assertLiveEditable;
  assertEntitled: typeof assertEntitled;
  rateLimit: (key: string, limit: number, windowSeconds: number) => Promise<boolean>;
  loadBrand: (runId: string) => Promise<EditChatContext["brand"]>;
  text: ChatTextFn;
}

/** BrandProfile facts and offer of the ad's run (extraction as a fallback). Only claims the site backed with a quote. */
export async function loadBrandFacts(runId: string): Promise<EditChatContext["brand"]> {
  const run = await prisma.adRun.findUnique({
    where: { id: runId },
    select: { extraction: true, brandProfile: { select: { name: true, mainOffer: true, audience: true, facts: true } } },
  });
  const profile = run?.brandProfile ?? null;
  const extraction = ExtractionSchema.safeParse(run?.extraction);
  const rawFacts: unknown = profile?.facts ?? (extraction.success ? extraction.data.facts : []);
  const facts = Array.isArray(rawFacts)
    ? rawFacts.map((f) => (f && typeof f === "object" ? (f as { claim?: unknown }).claim : null)).filter((c): c is string => typeof c === "string" && c.trim().length > 0)
    : [];
  return {
    name: profile?.name ?? (extraction.success ? extraction.data.brandName : null),
    mainOffer: profile?.mainOffer ?? (extraction.success ? extraction.data.mainOffer : null),
    audience: profile?.audience ?? (extraction.success ? extraction.data.audience : null),
    facts,
  };
}

const defaultDeps = (): EditChatDeps => ({
  requireAdMember,
  assertLiveEditable,
  assertEntitled,
  rateLimit,
  loadBrand: loadBrandFacts,
  text: (req) => gatewayText(req, { purpose: EDIT_CHAT_PURPOSE, requester: "web", timeoutMs: 40_000 }),
});

/**
 * One chat message about one ad. Returns the refusal or proposal (200 either way); auth, entitlement, bad input and
 * limits throw AdsHttpError exactly like the sibling edit routes. A silent or switched-off model fails closed (503).
 */
export async function handleEditChat(adId: string, rawBody: unknown, overrides: Partial<EditChatDeps> = {}): Promise<EditChatResult> {
  const deps = { ...defaultDeps(), ...overrides };
  const { workspace, ad } = await deps.requireAdMember(adId);
  deps.assertLiveEditable(ad);
  await deps.assertEntitled(workspace.id);

  const body = rawBody && typeof rawBody === "object" ? (rawBody as { message?: unknown }) : {};
  const checked = checkChatMessage(body.message);
  if (!checked.ok) throw new AdsHttpError(400, "invalid_input", checked.error);

  if (!(await deps.rateLimit(`ad_edit_chat:${workspace.id}`, EDIT_CHAT_RATE.limit, EDIT_CHAT_RATE.windowSeconds))) {
    throw new AdsHttpError(429, "rate_limited", "That's a lot of messages in a short time. Try again in a little while, or use the fields in this panel.");
  }

  const spec = currentSpecFields(ad);
  const overridesView = overridesOf(ad.visualBrief);
  const brand = await deps.loadBrand(ad.runId).catch(() => ({ facts: [] as string[] }));
  const ctx: EditChatContext = {
    message: checked.message,
    current: { headline: spec.headline, body: spec.body, cta: spec.cta, layout: spec.layout, accent: overridesView.accent, theme: overridesView.theme, logo: overridesView.logo, hasPhoto: spec.imageKeys.length > 0 },
    brand,
  };
  try {
    return await proposeEditFromChat(ctx, deps.text);
  } catch {
    // Gateway off, engine silent, or an error: nothing is guessed.
    throw new AdsHttpError(503, "chat_unavailable", EDIT_CHAT_UNAVAILABLE);
  }
}
