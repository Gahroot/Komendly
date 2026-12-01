// brand_refresh job ("Update from my website"): open the saved website again and refresh the saved brand info.
// Contract: src/lib/ads/brand-refresh-contract.ts. NOT an ad run: no AdRun is created, no credits are reserved or spent, no ad is touched.
// Same reading as the extract job (shared code in extract/read-site.ts), but it only ever writes BrandProfile fields the owner has NOT
// corrected (BrandProfile.userEdited); what the website says about an edited field is left alone and reported as "kept".
// A site that can't be opened or read leaves the profile exactly as it was.
import type { Prisma } from "@prisma/client";
import {
  BRAND_REFRESH_FIELDS,
  changeLabel,
  parseBrandRefreshPayload,
  refreshErrorText,
  type BrandRefreshErrorCode,
  type BrandRefreshField,
  type BrandRefreshFieldRef,
  type BrandRefreshResult,
} from "../../../src/lib/ads/brand-refresh-contract";
import { looksLikeInjection } from "../prompts/doctrine";
import { PermanentJobError, type JobContext } from "./context";
import { crawlSite, SiteUnreachableError } from "./extract/crawl";
import { llmExtract } from "./extract/llm";
import { assembleExtraction, crawlBrandSite, domainOf, editedFields, planBrandUploads, profileFieldsOf } from "./extract/read-site";

type Json = Record<string, unknown>;

/** Photos kept per brand after merging old and new (the saved ads may still point at older ones). */
const MAX_ASSETS = 60;
/** A profile saved by the owner while we were reading: try again on the newer copy this many times. */
const WRITE_TRIES = 3;

const norm = (v: unknown): string => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").toLowerCase() : "");
const objects = (v: unknown): Json[] => (Array.isArray(v) ? v.filter((x): x is Json => typeof x === "object" && x !== null) : []);
const nonEmpty = (ids: string[]): string[] => ids.filter((id) => id !== "" && id !== "|");

/** What identifies each part of a field's content (so wording noise and quote changes don't count as a change). */
function idsOf(field: BrandRefreshField, value: unknown): string[] {
  switch (field) {
    case "name":
    case "audience":
    case "mainOffer":
    case "voice":
      return nonEmpty([norm(value)]);
    case "landingPage":
      return nonEmpty([norm(value).replace(/\/+$/, "")]);
    case "logoKey":
      return typeof value === "string" && value ? [value] : [];
    case "colors":
      return nonEmpty(objects(value).map((c) => `${norm(c.hex)}|${norm(c.role)}`));
    case "fonts":
      return nonEmpty(objects(value).map((f) => `${norm(f.family)}|${norm(f.role)}`));
    case "assets":
      return nonEmpty(objects(value).map((a) => (typeof a.key === "string" ? a.key : "")));
    case "pains":
    case "proof":
      return nonEmpty(objects(value).map((p) => norm(p.text)));
    case "facts":
      return nonEmpty(objects(value).map((f) => norm(f.claim)));
  }
}

const sameSet = (a: string[], b: string[]): boolean => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);

/** Newly read photos first, then the saved ones that are not among them: ads made earlier may still point at those. */
function mergeAssets(fresh: unknown, saved: unknown): Json[] {
  const next = objects(fresh);
  const keys = new Set(idsOf("assets", next));
  return [...next, ...objects(saved).filter((a) => typeof a.key === "string" && !keys.has(a.key))].slice(0, MAX_ASSETS);
}

/**
 * Compare what the website says now (`proposed`, BrandProfile columns) with the saved profile and decide, per field:
 * - nothing read for it (blank, empty list, no logo): keep what is saved, never replace with nothing;
 * - same as saved: nothing to do;
 * - the owner edited it: leave it, and list it as `kept` (the website says something different);
 * - otherwise: update it (`update`) and list it as `changed`.
 */
export function planRefresh(saved: Json, proposed: Json, edited: ReadonlySet<string>): { update: Json; changed: BrandRefreshFieldRef[]; kept: BrandRefreshFieldRef[] } {
  const update: Json = {};
  const changed: BrandRefreshFieldRef[] = [];
  const kept: BrandRefreshFieldRef[] = [];
  for (const field of BRAND_REFRESH_FIELDS) {
    const current = field === "landingPage" ? (saved.landingPage ?? saved.url) : saved[field];
    const next = field === "assets" ? mergeAssets(proposed.assets, saved.assets) : proposed[field];
    const nextIds = idsOf(field, next);
    if (nextIds.length === 0) continue;
    const currentIds = idsOf(field, current);
    if (sameSet(nextIds, currentIds)) continue;
    if (edited.has(field)) {
      kept.push({ field, label: changeLabel(field) });
      continue;
    }
    const known = new Set(currentIds);
    update[field] = next;
    changed.push({ field, label: changeLabel(field, nextIds.filter((id) => !known.has(id)).length) });
  }
  return { update, changed, kept };
}

const fail = (refreshId: string, code: BrandRefreshErrorCode, message: string): BrandRefreshResult => ({ ok: false, refreshId, code, message });

export async function brandRefreshJob(ctx: JobContext, deps: { crawl?: typeof crawlSite } = {}): Promise<BrandRefreshResult> {
  let payload;
  try {
    payload = parseBrandRefreshPayload(ctx.job.payload);
  } catch (e) {
    throw new PermanentJobError(`bad brand_refresh payload: ${e instanceof Error ? e.message.slice(0, 300) : String(e)}`);
  }
  const { db, storage, job } = ctx;
  const { brandId, refreshId } = payload;
  const brand = await db.brandProfile.findUnique({ where: { id: brandId } });
  if (!brand || (job.workspaceId && job.workspaceId !== brand.workspaceId)) return fail(refreshId, "failed", "We couldn't find this website's profile any more.");
  const url = brand.url || `https://${brand.domain}`;

  let crawl;
  try {
    crawl = await crawlBrandSite(deps.crawl ?? crawlSite, url, null, ctx.signal);
  } catch (e) {
    if (e instanceof SiteUnreachableError || (e instanceof Error && e.name === "BlockedUrlError")) return fail(refreshId, "site_unreachable", refreshErrorText("site_unreachable", brand.domain));
    throw e; // network trouble or a stop: the runner retries or releases the job
  }
  if (crawl.pages.every((p) => p.text.trim().length < 50)) return fail(refreshId, "nothing_found", refreshErrorText("nothing_found", brand.domain));
  const domain = domainOf(crawl.finalUrl);
  if (domain !== brand.domain) {
    // The address now leads somewhere else (a moved or expired site): reading it would put another site's facts on this profile.
    return fail(refreshId, "site_unreachable", `Your website now opens a different address (${domain}), so we left your profile as it is. To use the new address, make ads for it.`);
  }
  if (crawl.pages.some((p) => looksLikeInjection(p.text))) {
    await db.abuseFlag
      .create({ data: { workspaceId: brand.workspaceId, userId: payload.requestedBy, kind: "prompt_injection", severity: "low", details: { brandId, url } } })
      .catch(() => undefined);
  }

  const llm = await llmExtract(ctx.provider, crawl, { goal: "auto", signal: ctx.signal }, ctx.usage);
  if (!llm.brandName?.trim() && !llm.mainOffer?.trim()) return fail(refreshId, "nothing_found", refreshErrorText("nothing_found", brand.domain));

  // Store the logo, photos and font files only now that there is something to save (a failed read leaves nothing behind).
  const up = planBrandUploads(storage, brand.workspaceId, brand.id, crawl, { fonts: !editedFields(brand.userEdited).has("fonts") });
  await Promise.all(up.puts);
  const { extraction, logoAccent } = await assembleExtraction(ctx, crawl, llm, { domain, logoKey: up.logoKey, imageKeys: up.imageKeys, fonts: up.fonts });
  const proposed = profileFieldsOf(extraction, logoAccent, crawl.finalUrl);

  // Decide against the newest saved copy (the owner may have saved edits while we were reading) and write only if it did not move.
  for (let attempt = 0; attempt < WRITE_TRIES; attempt++) {
    const fresh = await db.brandProfile.findUnique({ where: { id: brandId } });
    if (!fresh) return fail(refreshId, "failed", "We couldn't find this website's profile any more.");
    const plan = planRefresh(fresh as unknown as Json, proposed, editedFields(fresh.userEdited));
    const done = (): BrandRefreshResult => ({ ok: true, refreshId, changed: plan.changed, kept: plan.kept, unchanged: plan.changed.length === 0, readAt: ctx.now().toISOString() });
    if (Object.keys(plan.update).length === 0) return done();
    const res = await db.brandProfile.updateMany({ where: { id: brandId, updatedAt: fresh.updatedAt }, data: plan.update as Prisma.BrandProfileUpdateManyMutationInput });
    if (res.count === 1) return done(); // else it moved under us: decide again on the newest copy
  }
  throw new Error("brand profile kept changing while it was being updated");
}
