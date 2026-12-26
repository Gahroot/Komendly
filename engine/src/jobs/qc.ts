// qc job: claim grounding + vision + technical checks; re-render with feedback or fail.
import { logoCrop } from "../render/composed/logo-crop";
import { imageMime } from "../storage/image-mime";
import { motionCheck } from "../modules/ezmotion/motion-checks";
import { END_CARD_POLICY_SYSTEM, safeZoneCheck } from "../modules/ezmotion/safezone";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { ExtractionSchema, RATIO_PIXELS, RATIOS, type Extraction, type Ratio } from "../../../src/lib/ads/contracts";
import { classifyFailures, reviseCopy, swapImage } from "./revise";
import { rejectedAssetKeys } from "./plan";
import { untrusted } from "../prompts/doctrine";
import { GROUNDING_SYSTEM, VISION_SYSTEM } from "../prompts/qc";
import { copyProblems, sourceText } from "../prompts/copy-rules";
import { structured } from "../providers/structured";
import { enqueue, priorityFor } from "../queue/queue";
import { PermanentJobError, type JobContext } from "./context";
import { canHedge, requestReplacement, wantsHedge } from "./replace";
import { maybeFinalizeRun } from "./finalize";
import { mapClaimsToFacts, type Fact } from "./grounding";
import { specFromAd } from "./render";
import { isFreeRun, isGiftRun } from "./gift-policy";
import { BONUS_PRIORITY, countTypeAds, hedgeEnabled, isLocked, maxTypeAds, READY_MILESTONE, retryConcept, typographicSpec } from "./trial-fill";
import { log } from "../log";
import { onBonusTerminal } from "./bonus";
import { markDeliveredAssets } from "../growth/viral-branding";
import { isPaidRun } from "./paid";
import { rejectedLogoKey } from "./brandkit";

/** Intended copy for the vision check; says so when the layout omits the body by design (no false "body missing"). */
export function intendedCopy(spec: { headline: string; body?: string; cta?: string }, visualBrief: unknown): string {
  const shown = (visualBrief as { render?: { bodyShown?: unknown } } | null)?.render?.bodyShown;
  const body = spec.body && shown === false ? "(none: this layout shows no body line by design; do not fail for a missing body)" : `"${spec.body ?? ""}"`;
  return `Intended copy — headline: "${spec.headline}", body: ${body}, cta: "${spec.cta ?? ""}".`;
}

export const MAX_QC_RERENDERS = 2;
/** Gift runs (cold outbound) get one redraw: on prod data a third render rescued 5 of 37 gift ads (2026-11-12), and
 * Kly's own reviewer already regenerates a weak gift. Saves ~18% of gift image generation. */
export const GIFT_QC_RERENDERS = 1;
export function maxQcRerenders(run: { kind?: string | null }): number {
  return isGiftRun(run) ? GIFT_QC_RERENDERS : MAX_QC_RERENDERS;
}
export const MAX_ASSET_BYTES = 30 * 1024 * 1024;
export const MAX_VIDEO_SECONDS = 60;

/** Technical check names (technicalChecks): a render failing any of these is never delivered nor "rescued". */
export function isTechnicalCheck(name: string): boolean {
  return /^(file|dims|size|duration)_/.test(name);
}

/**
 * Paid-run rescue (pure): a paid static whose QC budget is spent gets ONE more render in safe template mode
 * (typographic layout, no photo, no generated imagery) instead of going failed_qc, but only when every technical
 * check passed and it has not had the rescue yet. The rescued render goes through full QC again.
 */
export function wantsPaidSafeFallback(o: { paid: boolean; kind: string; locked: boolean; alreadyRescued: boolean; failed: Check[] }): boolean {
  return o.paid && o.kind === "static" && !o.locked && !o.alreadyRescued && o.failed.length > 0 && !o.failed.some((c) => isTechnicalCheck(c.name));
}

/** Checks that judge the picture itself: when one failed, the safe rescue drops the photo (typographic). */
const IMAGE_CHECKS = new Set(["vision_image_relevant", "vision_no_fake_faces"]);

/**
 * Paid safe rescue keeps a real brand photo (template renderer, photo layout) when the picture was not the problem
 * and the brand has a usable photo; only image failures or a photo-less brand fall to the typographic layout.
 * (Before: every rescue went type-only, 92 of 327 statics on 2 Dec.)
 */
export function rescueKeepsPhoto(failed: Check[], assets: Array<{ key: string; kind: string; hasFace: boolean; width: number; height: number }>, rejected: readonly string[] = []): boolean {
  if (failed.some((c) => IMAGE_CHECKS.has(c.name))) return false;
  return assets.some((a) => !a.hasFace && a.kind !== "icon" && a.width >= 300 && a.height >= 200 && !rejected.includes(a.key));
}

/**
 * A run-wide asset ban on image_relevant is only fair when the real photo itself was shown (template path). An
 * AI-composed picture only used the photo as a reference: banning it there removed every komendly.com asset after
 * the first QC round (2 Dec), leaving all later fallbacks type-only.
 */
export function bansAssetsOnImageFail(visualBrief: unknown, assetKeys: readonly string[]): boolean {
  const path = (visualBrief as { render?: { path?: string } } | null)?.render?.path;
  return assetKeys.length > 0 && path !== "composed";
}

export interface Check {
  name: string;
  pass: boolean;
  detail?: string;
}

/**
 * True when the brand has no usable logo (pure): the profile/extraction has no logo file, or the render fell back to a
 * brand-name wordmark (blank placeholder icon, favicon or too small: brandkit/logo-source drop it). Then there is no
 * logo for the judge to find, so `vision_logo_present` is not required (the ad still carries the brand name).
 */
export function noUsableLogo(profile: { logoKey?: string | null } | null | undefined, extraction: unknown, visualBrief: unknown): boolean {
  const fileKey = profile?.logoKey ?? (extraction as { logoKey?: unknown } | null)?.logoKey ?? null;
  if (!fileKey) return true;
  return (visualBrief as { render?: { logo?: { kind?: unknown } } } | null)?.render?.logo?.kind === "wordmark";
}

/** Ads of a run whose logo check failed before the run switches to the brand-name wordmark (counts this ad). */
export const LOGO_REJECT_AFTER = 2;

function logoFailed(report: unknown): boolean {
  const checks = (report as { checks?: unknown } | null)?.checks;
  return Array.isArray(checks) && checks.some((c) => (c as Check | null)?.name === "vision_logo_present" && (c as Check).pass === false);
}

/**
 * Run-wide logo switch (pure): the brand's logo FILE failed `vision_logo_present` on LOGO_REJECT_AFTER renders of this run
 * (this one included; earlier reports of this ad and its siblings). On prod (Nov-Dec 2026) 32 of 45 "no ad passed QC"
 * packs failed the logo check on nearly every ad: the same unreadable file (tiny site text, script mark) re-rendered 6
 * times. Later renders use the brand-name wordmark, which the judge still has to find (the check stays on).
 */
export function shouldRejectLogo(o: { logoKey: string | null; rejectedKey: string | null; failedNow: boolean; earlierReports: unknown[] }): boolean {
  if (!o.logoKey || o.rejectedKey === o.logoKey || !o.failedNow) return false;
  return 1 + o.earlierReports.filter(logoFailed).length >= LOGO_REJECT_AFTER;
}

/** Vision checks a text-safe (typographic) re-render can fix: photo problems and a layout that crowds or cuts the copy. */
const TYPE_FIXABLE = new Set(["vision_image_relevant", "vision_no_cut_text", "vision_one_idea", "vision_offer_clear", "vision_headline_readable"]);

/**
 * Trial/free static, not yet retyped: re-render ONCE typographic (copy kept, no photo, no AI-drawn text) when it failed
 * only on the photo (image_relevant), or on cut/garbled text (no_cut_text) with at most layout-level companions.
 * Never when copy, grounding or policy checks failed: a re-render of the same words would fail the same way.
 */
export function wantsTypeRetry(o: { kind: string; locked: boolean; trialOrFree: boolean; alreadyType: boolean; failed: Check[] }): boolean {
  if (o.kind !== "static" || o.locked || !o.trialOrFree || o.alreadyType || o.failed.length === 0) return false;
  const names = o.failed.map((c) => c.name);
  if (names.every((n) => n === "vision_image_relevant")) return true;
  return names.includes("vision_no_cut_text") && names.every((n) => TYPE_FIXABLE.has(n));
}

/** Technical checks on stored assets (pure). */
export function technicalChecks(
  assets: Array<{ ratio: string; mime: string; width: number; height: number; bytes: number }>,
  ratios: string[],
  durations: Array<{ ratio: string; durationSec: number | null }> = [],
): Check[] {
  const checks: Check[] = [];
  const media = assets.filter((a) => a.ratio !== "poster");
  for (const r of ratios) {
    const a = media.find((x) => x.ratio === r);
    if (!a) {
      checks.push({ name: `file_${r}`, pass: false, detail: `missing ${r} output` });
      continue;
    }
    const px = (RATIOS as readonly string[]).includes(r) ? RATIO_PIXELS[r as Ratio] : null;
    const dimsOk = !!px && a.width === px.width && a.height === px.height;
    checks.push({ name: `dims_${r}`, pass: dimsOk, detail: `${a.width}x${a.height}${px ? ` (want ${px.width}x${px.height})` : ""}` });
    checks.push({ name: `size_${r}`, pass: a.bytes > 0 && a.bytes < MAX_ASSET_BYTES, detail: `${a.bytes} bytes` });
    if (a.mime === "video/mp4") {
      const d = durations.find((x) => x.ratio === r)?.durationSec;
      checks.push({ name: `duration_${r}`, pass: d != null && d > 0 && d <= MAX_VIDEO_SECONDS, detail: `${d ?? "?"}s` });
    }
  }
  return checks;
}

const GroundingOut = z.object({
  pass: z.boolean(),
  unsupported: z.array(z.object({ text: z.string(), why: z.string() })),
});

const OpeningOut = z.object({ pass: z.boolean(), detail: z.string() });

const VisionOut = z.object({
  checks: z.array(z.object({ name: z.string(), pass: z.boolean(), detail: z.string() })),
});

export function motionOnScreen(visualBrief: unknown): string[] {
  const t = (visualBrief as { render?: { onScreenText?: unknown } } | null)?.render?.onScreenText;
  return Array.isArray(t) ? t.filter((x): x is string => typeof x === "string") : [];
}

export async function qcJob(ctx: JobContext): Promise<unknown> {
  const { db, storage, job } = ctx;
  if (!job.adId) throw new PermanentJobError("qc job without adId");
  const ad = await db.ad.findUnique({ where: { id: job.adId }, include: { assets: true, run: { include: { brandProfile: true } } } });
  if (!ad) throw new PermanentJobError("ad not found");
  if (ad.status !== "qc") return { skipped: `ad status ${ad.status}` };
  const run = ad.run;
  const spec = specFromAd(ad);
  const facts = ((run.brandProfile?.facts as unknown as Fact[] | null) ?? []).filter((f) => f && typeof f.claim === "string");
  const checks: Check[] = [];

  // (c) technical
  const ratios = ad.kind === "motion" && run.isTrial ? ["9:16"] : run.ratios;
  const durations = (job.payload.durations as Array<{ ratio: string; durationSec: number | null }> | undefined) ?? [];
  checks.push(...technicalChecks(ad.assets, ratios, durations));

  // (a) grounding: deterministic mapping, then LLM judge over the full copy
  // Motion: the hype edit shows its own short cards; ground every one of them too.
  const onScreen = ad.kind === "motion" ? motionOnScreen(ad.visualBrief) : [];
  const mapped = mapClaimsToFacts(spec.claims, facts);
  for (const m of mapped) checks.push({ name: "claim_mapped", pass: m.factIndex !== null, detail: m.claim });
  const groundingPromise = structured(
    ctx.provider,
    GroundingOut,
    {
      system: GROUNDING_SYSTEM,
      prompt: `${untrusted("facts", facts.map((f, i) => `F${i + 1}. ${f.claim} — "${f.quote}"`).join("\n") || "(no facts: any product claim fails)")}\n\nAD:\nheadline: ${spec.headline}\nbody: ${spec.body ?? ""}\ncta: ${spec.cta ?? ""}\nclaims: ${JSON.stringify(spec.claims)}${onScreen.length ? `\non-screen video text (every card, in order): ${JSON.stringify(onScreen)}` : ""}`,
      reasoning: "low",
      signal: ctx.signal,
    },
    ctx.usage,
  );
  // (b) vision on the first image (poster for motion) — runs concurrently with grounding
  const img = ad.assets.find((a) => a.mime.startsWith("image/") && a.ratio !== "poster") ?? ad.assets.find((a) => a.ratio === "poster");
  const openingPromise = img && onScreen.length
    ? structured(
        ctx.provider,
        OpeningOut,
        {
          system: "You review the opening of a short social video ad. Pass when its first words lead with the buyer's own moment, thought or frustration (not features, brand claims or a slogan). Ignore a small brand name or logo label shown alongside it.",
          prompt: `Opening on-screen text, in order: ${JSON.stringify(onScreen.slice(0, 5))}. Reply with JSON {pass, detail}.`,
          reasoning: "low",
          signal: ctx.signal,
        },
        ctx.usage,
      )
    : Promise.resolve(null);
  const visionBundlePromise = img
    ? (async () => {
        const bytes = await storage.get(img.storageKey);
        const mediaType = imageMime(bytes, img.mime);
        const base64 = bytes.toString("base64");
        const brand = run.brandProfile;
        const palette = (ad.visualBrief as { palette?: unknown } | null)?.palette;
        const crop = await logoCrop(bytes, ad.visualBrief);
        const visionPromise = structured(
          ctx.provider,
          VisionOut,
          {
            system: VISION_SYSTEM,
            prompt: `Brand: ${brand?.name ?? ""}; brand colors: ${JSON.stringify(brand?.colors ?? [])}.${palette ? `\nEffective palette the renderer used (all of these count as on-brand, as do their tints/shades): ${JSON.stringify(palette)}.` : ""}\n${onScreen.length ? `This is the end-card frame of a video. Text the video shows (any of it may be on this frame): ${JSON.stringify(onScreen)}.` : intendedCopy(spec, ad.visualBrief)} Awareness: ${spec.awareness}. Angle: ${spec.angle}.\nReturn one entry per check name listed in your instructions.`,
            images: [{ mediaType, base64 }, ...crop],
            reasoning: "low",
            signal: ctx.signal,
          },
          ctx.usage,
        );
        const endCardPromise = onScreen.length && ad.assets.some((a) => a.ratio === "9:16")
          ? structured(ctx.provider, OpeningOut, { system: END_CARD_POLICY_SYSTEM, prompt: "Reply with JSON {pass, detail}.", images: [{ mediaType, base64 }], reasoning: "low", signal: ctx.signal }, ctx.usage)
          : Promise.resolve(null);
        const [v, e] = await Promise.all([visionPromise, endCardPromise]);
        return { v, e };
      })()
    : Promise.resolve(null);

  const [g, visionBundle, opening] = await Promise.all([groundingPromise, visionBundlePromise, openingPromise]);
  checks.push({ name: "grounded", pass: g.pass && g.unsupported.length === 0, detail: g.unsupported.map((u) => `${u.text}: ${u.why}`).join("; ") || undefined });
  // Deterministic copy rules: invented urgency/numbers, outcome guarantees, personal-attribute callouts, vague CTA.
  const copyIssues = copyProblems(spec, sourceText(run.extraction, run.corrections, facts));
  checks.push({ name: "copy_rules", pass: copyIssues.length === 0, detail: copyIssues.join("; ") || undefined });

  if (visionBundle) {
    const brand = run.brandProfile;
    const logoless = noUsableLogo(brand, run.extraction, ad.visualBrief);
    for (const c of visionBundle.v.checks) {
      // A video's poster is its end card (brand + CTA): the buyer's moment lives in its opening, judged below.
      if (onScreen.length && (c.name === "buyer_moment" || c.name === "audience_callout")) continue;
      // No usable logo file: nothing for the judge to find. Recorded as a pass so the report says why.
      if (c.name === "logo_present" && logoless && !c.pass) {
        checks.push({ name: "vision_logo_present", pass: true, detail: `not required: brand has no usable logo (${c.detail})` });
        continue;
      }
      checks.push({ name: `vision_${c.name}`, pass: c.pass, detail: c.detail });
    }
    if (opening) checks.push({ name: "vision_buyer_moment", pass: opening.pass, detail: `opening: ${opening.detail}` });
    // Motion only: Reels safe zone + no fake button on the end card.
    if (visionBundle.e) checks.push({ name: "vision_end_card_policy", pass: visionBundle.e.pass, detail: visionBundle.e.detail });
  } else if (ad.kind === "static") {
    checks.push({ name: "vision", pass: false, detail: "no image to inspect" });
  }

  const zone = ad.kind === "motion" ? safeZoneCheck(ad.visualBrief) : null;
  if (zone) checks.push(zone);
  const motionQc = ad.kind === "motion" ? motionCheck(ad.visualBrief) : null;
  if (motionQc) checks.push(motionQc);

  const pass = checks.every((c) => c.pass);
  const now = ctx.now();
  // The run's logo file keeps failing the logo check: render the brand-name wordmark from now on (run-wide).
  const logoKey = run.brandProfile?.logoKey ?? (run.extraction as { logoKey?: string | null } | null)?.logoKey ?? null;
  const priorRejected = rejectedLogoKey(run.extraction);
  const failedLogoNow = checks.some((c) => c.name === "vision_logo_present" && !c.pass);
  let logoSwitched = priorRejected !== null && priorRejected === logoKey;
  if (failedLogoNow && !logoSwitched && logoKey) {
    const earlier = [ad.qcReport, ...(await db.ad.findMany({ where: { runId: run.id, id: { not: ad.id } }, select: { qcReport: true } })).map((a) => a.qcReport)];
    if (shouldRejectLogo({ logoKey, rejectedKey: priorRejected, failedNow: true, earlierReports: earlier })) {
      await db.$executeRaw`UPDATE "AdRun" SET extraction = jsonb_set(COALESCE(extraction, '{}'::jsonb), '{rejectedLogoKey}', to_jsonb(${logoKey}::text)) WHERE id = ${run.id}`;
      logoSwitched = true;
      log("info", "qc: logo file keeps failing, run switches to the brand-name wordmark", { runId: run.id, adId: ad.id, logoKey });
    }
  }
  const report = { pass, attempt: ad.qcAttempts + 1, checks } as unknown as Prisma.InputJsonValue;
  const cost = BigInt(Math.round(ctx.usage.reduce((a, u) => a + u.costMicros, 0)));

  if (pass) {
    // viral_branding: mark the delivered files only now, after QC judged the unmarked render.
    await markDeliveredAssets(db, storage, ad.id);
    await db.ad.update({ where: { id: ad.id }, data: { status: "ready", qcReport: report, costMicros: { increment: cost } } });
    if (!isLocked(ad.visualBrief)) await logReadyMilestone(db, run, now);
    const first = await db.adRun.updateMany({ where: { id: run.id, firstAdAt: null }, data: { firstAdAt: now } });
    if (first.count === 1) {
      await db.adsEvent.create({
        data: {
          name: "first_ad_ready",
          workspaceId: run.workspaceId,
          userId: run.userId,
          runId: run.id,
          props: { adId: ad.id, msFromConfirm: run.confirmedAt ? now.getTime() - run.confirmedAt.getTime() : null },
        },
      });
    }
  } else if (ad.qcAttempts < maxQcRerenders(run) || (await rescuePaid(ctx, ad, run, spec, checks, facts, report))) {
    if (ad.qcAttempts >= maxQcRerenders(run)) {
      // Rescued by rescuePaid (safe template re-render queued): nothing else to do here.
      await maybeFinalizeRun(db, run.id, now);
      return { pass, failed: checks.filter((c) => !c.pass).map((c) => c.name), rescued: "safe_template" };
    }
    const failed = checks.filter((c) => !c.pass);
    const feedback = failed.map((c) => `${c.name}: ${c.detail ?? "failed"}`).join("\n");
    // Fix the cause, not just re-render: rewrite copy and/or swap the image.
    const { copy, image } = classifyFailures(failed);
    let next = spec;
    const vb = (ad.visualBrief as { triedAssets?: string[]; fallback?: string } | null) ?? {};
    const offTopic = failed.some((c) => c.name === "vision_image_relevant");
    // Trial/gift static that failed ONLY on image relevance, or on cut/garbled text (no_cut_text): keep the (approved)
    // copy, drop the photo/scene and re-render it typographic once (cheap, no image gen, no AI-drawn text).
    // A logo failure the wordmark switch already fixes does not block the typographic retry.
    const retryFailed = logoSwitched ? failed.filter((c) => c.name !== "vision_logo_present") : failed;
    const imageOnly = wantsTypeRetry({ kind: ad.kind, locked: isLocked(ad.visualBrief), trialOrFree: run.isTrial || isFreeRun(run), alreadyType: vb.fallback === "type", failed: retryFailed });
    // Capped: past maxTypeAds the ad keeps a photo and gets a different one (swapImage below) instead.
    const siblings = imageOnly ? await db.ad.findMany({ where: { runId: run.id, id: { not: ad.id } }, select: { status: true, visualBrief: true, kind: true } }) : null;
    const retype = Boolean(siblings && countTypeAds(siblings) < maxTypeAds(run));
    if (offTopic && bansAssetsOnImageFail(ad.visualBrief, spec.visual.assetKeys)) {
      // Run-wide ban: other ads and replacements must not reuse an off-topic photo (e.g. wine on a law firm).
      await db.$executeRaw`UPDATE "AdRun" SET extraction = jsonb_set(COALESCE(extraction, '{}'::jsonb), '{rejectedAssetKeys}', COALESCE(extraction->'rejectedAssetKeys', '[]'::jsonb) || ${JSON.stringify(spec.visual.assetKeys)}::jsonb) WHERE id = ${run.id}`;
    }
    const tried = [...new Set([...(vb.triedAssets ?? []), ...spec.visual.assetKeys, ...rejectedAssetKeys(run.extraction)])];
    if (retype && siblings) {
      const ex = ExtractionSchema.safeParse(run.extraction);
      const staticSiblings = siblings.filter((s) => s.kind === "static");
      next = typographicSpec(spec, staticSiblings.map((s) => (s.visualBrief as { layout?: string } | null)?.layout ?? ""), ex.success ? ex.data.mainOffer : null);
    } else if (image.length) {
      const ex = ExtractionSchema.safeParse(run.extraction);
      if (offTopic) {
        // Tell the image model WHY the last picture failed and what it must show (AI scenes otherwise retry blind).
        const why = failed.find((c) => c.name === "vision_image_relevant")?.detail ?? "";
        const offer = ex.success ? ex.data.mainOffer : null;
        next = { ...next, visual: { ...next.visual, concept: retryConcept(next.visual.concept, why, offer) } };
      }
      const assets = (Array.isArray(run.brandProfile?.assets) ? (run.brandProfile.assets as unknown as Extraction["assets"]) : ex.success ? ex.data.assets : []) ?? [];
      next = swapImage(next, assets, tried);
    }
    if (copy.length && !retype) next = await reviseCopy(ctx, next, copy, facts).catch(() => next);
    const newCost = BigInt(Math.round(ctx.usage.reduce((a, u) => a + u.costMicros, 0)));
    // Trials: on the first fail also plan a replacement in parallel (hedge), so a slot that keeps failing
    // does not serialise re-render x2 -> replan before the pack can fill. The QC bar is unchanged.
    const hedge = wantsHedge({ isTrial: run.isTrial, freeRun: isFreeRun(run), kind: ad.kind, locked: isLocked(ad.visualBrief), qcAttempts: ad.qcAttempts, enabled: hedgeEnabled() }) && (await canHedge(db, run, now));
    await db.$transaction(async (tx) => {
      if (hedge) {
        await enqueue(tx, { type: "plan", runId: run.id, workspaceId: run.workspaceId, priority: priorityFor(run.isTrial, 30), payload: { replaceAdId: ad.id, hedge: true, feedback: feedback.slice(0, 2000) } });
      }
      await tx.ad.update({
        where: { id: ad.id },
        data: {
          status: "planned",
          qcAttempts: { increment: 1 },
          qcReport: report,
          costMicros: { increment: newCost },
          headline: next.headline,
          hook: next.hook,
          body: next.body ?? null,
          cta: next.cta ?? null,
          claims: next.claims as unknown as Prisma.InputJsonValue,
          visualBrief: { ...((ad.visualBrief as Record<string, unknown> | null) ?? {}), ...next.visual, spec: next, triedAssets: tried, ...(retype ? { fallback: "type" } : {}) } as unknown as Prisma.InputJsonValue,
        },
      });
      await enqueue(tx, {
        type: ad.kind === "motion" ? "render_motion" : "render_static",
        runId: run.id,
        adId: ad.id,
        workspaceId: run.workspaceId,
        priority: isLocked(ad.visualBrief) ? BONUS_PRIORITY : priorityFor(run.isTrial, 25),
        payload: { qcFeedback: feedback },
      });
    });
  } else {
    await db.ad.update({ where: { id: ad.id }, data: { status: "failed_qc", qcAttempts: { increment: 1 }, qcReport: report, costMicros: { increment: cost } } });
    const feedback = checks.filter((c) => !c.pass).map((c) => `${c.name}: ${c.detail ?? "failed"}`).join("\n");
    await requestReplacement(db, ad.id, feedback);
  }
  await maybeFinalizeRun(db, run.id, now);
  if (isLocked(ad.visualBrief)) await onBonusTerminal(db, storage, ad.id, now, ctx.config.assetTtlDays);
  return { pass, failed: checks.filter((c) => !c.pass).map((c) => c.name) };
}


/**
 * Paid run, QC budget spent: queue one safe template re-render (see wantsPaidSafeFallback). Returns true when queued.
 * Copy failures are still revised (grounding/buyer-moment would fail the same words again).
 */
async function rescuePaid(
  ctx: JobContext,
  ad: { id: string; kind: string; visualBrief: unknown },
  run: { id: string; workspaceId: string; isTrial: boolean; kind: string; extraction: unknown },
  spec: ReturnType<typeof specFromAd>,
  checks: Check[],
  facts: Fact[],
  report: Prisma.InputJsonValue,
): Promise<boolean> {
  const { db } = ctx;
  const failed = checks.filter((c) => !c.pass);
  const vb = (ad.visualBrief as Record<string, unknown> | null) ?? {};
  const locked = isLocked(ad.visualBrief);
  // Cheap pure gate first; the paid lookup only when it would matter.
  if (!wantsPaidSafeFallback({ paid: true, kind: ad.kind, locked, alreadyRescued: vb.paidSafeFallback === true, failed })) return false;
  if (!(await isPaidRun(db, run))) return false;
  const ex = ExtractionSchema.safeParse(run.extraction);
  const siblings = await db.ad.findMany({ where: { runId: run.id, kind: "static", id: { not: ad.id } }, select: { visualBrief: true } });
  let next = typographicSpec(spec, siblings.map((s) => (s.visualBrief as { layout?: string } | null)?.layout ?? ""), ex.success ? ex.data.mainOffer : null);
  // Keep the photo when it wasn't the problem: same offer-line body, original visual (render.ts puts a text layout
  // on a real photo); the template renderer ("template" fallback) instead of another AI-composed attempt.
  const keepPhoto = rescueKeepsPhoto(failed, ex.success ? ex.data.assets : [], rejectedAssetKeys(run.extraction));
  if (keepPhoto) next = { ...next, visual: spec.visual };
  const { copy } = classifyFailures(failed);
  if (copy.length) next = await reviseCopy(ctx, next, copy, facts).catch(() => next);
  const feedback = failed.map((c) => `${c.name}: ${c.detail ?? "failed"}`).join("\n");
  const newCost = BigInt(Math.round(ctx.usage.reduce((a, u) => a + u.costMicros, 0)));
  await db.$transaction(async (tx) => {
    await tx.ad.update({
      where: { id: ad.id },
      data: {
        status: "planned",
        qcAttempts: { increment: 1 },
        qcReport: report,
        costMicros: { increment: newCost },
        headline: next.headline,
        hook: next.hook,
        body: next.body ?? null,
        cta: next.cta ?? null,
        claims: next.claims as unknown as Prisma.InputJsonValue,
        visualBrief: { ...vb, ...next.visual, spec: next, fallback: keepPhoto ? "template" : "type", paidSafeFallback: true } as unknown as Prisma.InputJsonValue,
      },
    });
    await enqueue(tx, { type: "render_static", runId: run.id, adId: ad.id, workspaceId: run.workspaceId, priority: priorityFor(false, 25), payload: { qcFeedback: feedback, reason: "paid_safe_fallback" } });
  });
  log("info", "paid qc rescue: safe template re-render", { adId: ad.id, runId: run.id, keepPhoto, failed: failed.map((c) => c.name) });
  return true;
}

/** Instrumentation: log + event when a run reaches READY_MILESTONE ready pack ads (time-to-6 from confirm). */
async function logReadyMilestone(db: JobContext["db"], run: { id: string; workspaceId: string; userId: string | null; isTrial: boolean; confirmedAt: Date | null }, now: Date): Promise<void> {
  const ads = await db.ad.findMany({ where: { runId: run.id, status: "ready" }, select: { visualBrief: true } });
  if (ads.filter((a) => !isLocked(a.visualBrief)).length !== READY_MILESTONE) return;
  const ms = run.confirmedAt ? now.getTime() - run.confirmedAt.getTime() : null;
  log("info", "run ready milestone", { runId: run.id, ready: READY_MILESTONE, isTrial: run.isTrial, timeToReadyMs: ms });
  await db.adsEvent.create({ data: { name: "ads_ready_6", workspaceId: run.workspaceId, userId: run.userId, runId: run.id, props: { msFromConfirm: ms, isTrial: run.isTrial } } }).catch(() => undefined);
}
