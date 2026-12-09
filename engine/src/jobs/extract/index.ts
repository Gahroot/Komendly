// extract job: crawl -> LLM extraction -> grounding -> upload assets -> BrandProfile + AdRun.
// The reading itself (crawl, grounding, asset upload, profile columns) lives in ./read-site: the brand_refresh job shares it.
import { isFreeRun, isGiftRun, isWeeklyRun } from "../gift-policy";
import { markGiftGenerating } from "../gift";
import type { Prisma } from "@prisma/client";
import { BLANK_CONFIRM_WINDOW_SECONDS, CONFIRM_WINDOW_SECONDS, CorrectionsSchema, ExtractionSchema, extractionNeedsInput, type Extraction } from "../../../../src/lib/ads/contracts";
import { describedFrom, nameFromDomain } from "../../../../src/lib/ads/described-site";
import { looksLikeInjection } from "../../prompts/doctrine";
import { runKey } from "../../storage/keys";
import { PermanentJobError, type JobContext } from "../context";
import { crawlSite, SiteUnreachableError, type CrawlResult } from "./crawl";
import { shopifyStoreFrom } from "./shopify-store";
import { etsyShopName } from "./marketplace";
import { llmExtract } from "./llm";
import { assembleExtraction, crawlBrandSite, domainOf, editedFields, planBrandUploads, profileFieldsOf, siteBasics } from "./read-site";
import type { Db } from "../../db";
import { log } from "../../log";
import { isChallengeUrl, looksBlockedText } from "../../../../src/lib/ads/brand-freshness";

export { domainOf, editedFields, logoVividColor } from "./read-site";

/** A saved brand profile good enough to make ads from: its words as one page of "site text", and its look as stored. */
export interface SavedBrand { crawl: CrawlResult; look: Partial<Pick<Extraction, "logoKey" | "assets" | "colors" | "fonts">> }

/** The workspace's profile for this address when it names the business and what it sells; null otherwise. */
export async function savedBrand(db: Db, workspaceId: string, url: string): Promise<SavedBrand | null> {
  let domain: string;
  try {
    domain = domainOf(url);
  } catch {
    return null;
  }
  const p = await db.brandProfile.findUnique({ where: { workspaceId_domain: { workspaceId, domain } } });
  // Marketplaces share one domain across many shops (all Etsy shops are etsy.com): only reuse the profile of the SAME shop.
  const shop = etsyShopName(url);
  if (shop && p && etsyShopName(p.url ?? "")?.toLowerCase() !== shop.toLowerCase()) return null;
  const name = p?.name?.trim();
  const offer = p?.mainOffer?.trim();
  if (!p || !name || !offer) return null;
  const claims = (v: unknown, k: "claim" | "text") => (Array.isArray(v) ? v.flatMap((x) => (x && typeof x === "object" && typeof (x as Record<string, unknown>)[k] === "string" ? [String((x as Record<string, unknown>)[k])] : [])) : []);
  const text = [
    `${name}: ${offer}`,
    p.audience?.trim() ? `Who it is for: ${p.audience.trim()}` : "",
    ...claims(p.facts, "claim"),
    ...claims(p.proof, "text"),
    p.voice?.trim() ? `Voice: ${p.voice.trim()}` : "",
  ].filter(Boolean).join("\n");
  const page = { url: p.landingPage || p.url || url, title: name, description: offer, og: { "og:site_name": name }, text: `${text}\n(Saved brand details: the website could not be read today.)` };
  const look: SavedBrand["look"] = { logoKey: p.logoKey ?? null };
  for (const k of ["assets", "colors", "fonts"] as const) {
    const r = ExtractionSchema.shape[k].safeParse(p[k]);
    if (r.success && r.data.length) Object.assign(look, { [k]: r.data });
  }
  return { crawl: { finalUrl: p.url || url, pages: [page], colors: [], fonts: [], logo: null, images: [], source: "profile" }, look };
}

export async function extractJob(ctx: JobContext, crawlFn: typeof crawlSite = crawlSite): Promise<unknown> {
  const { db, storage, job } = ctx;
  if (!job.runId) throw new PermanentJobError("extract job without runId");
  const run = await db.adRun.findUnique({ where: { id: job.runId } });
  if (!run) throw new PermanentJobError("run not found");
  if (run.status !== "extracting") return { skipped: `run status ${run.status}` };
  const gift = isGiftRun(run);
  if (gift) await markGiftGenerating(db, run.id);
  const autoConfirm = isFreeRun(run) || isWeeklyRun(run); // weekly drops re-extract stale brands with no human in the loop

  const corrections = CorrectionsSchema.safeParse(run.corrections ?? {});
  const note = corrections.success ? corrections.data.note : undefined;

  const t0 = Date.now();
  let crawl: CrawlResult;
  let saved: SavedBrand | null = null; // the site can't be read now: what the workspace already told us about this brand
  const shopifyStore = shopifyStoreFrom(job.payload);
  const described = describedFrom(job.payload); // "Tell Ozzy what you sell": the owner's own words for a site we couldn't read
  try {
    crawl = await crawlBrandSite(crawlFn, run.url, shopifyStore, ctx.signal, described);
  } catch (e) {
    if (e instanceof Error && e.name === "BlockedUrlError") throw new PermanentJobError(`This address can't be used (it isn't a public website): ${e.message}`);
    if (!(e instanceof SiteUnreachableError)) throw e;
    // Our browser crashed or couldn't start on every try (overload, 30 Nov): not the site's fault. The runner retries this
    // as overload (backoff, no attempt spent) instead of failing the pack; after its 6 tries the normal path below decides.
    if (e.infra && Number(job.payload.resourceRetries ?? 0) < 6) {
      log("warn", "extract: browser crashed on every try, retrying later", { runId: run.id, error: e.message.slice(0, 500) });
      throw new Error("Chrome could not start for the site crawl (our browser crashed on every try)");
    }
    // Never fail a run the workspace already gave us a brand for (an earlier reading, or the owner's own edits): start from that.
    // With nothing at all the run fails (credits released by failRun) and the run screen asks for one sentence (RunDescribeForm).
    saved = await savedBrand(db, run.workspaceId, run.url);
    if (!saved) throw new PermanentJobError(`${e.userMessage} (${e.message.slice(0, 300)})`);
    crawl = saved.crawl;
  }
  const crawlMs = Date.now() - t0;
  if (crawl.pages.every((p) => p.text.trim().length < 50)) throw new PermanentJobError("site returned no readable content");

  if (crawl.pages.some((p) => looksLikeInjection(p.text))) {
    await db.abuseFlag.create({
      data: { workspaceId: run.workspaceId, userId: run.userId, kind: "prompt_injection", severity: "low", details: { runId: run.id, url: run.url } },
    });
  }

  // Brand profile + asset uploads run in parallel with the LLM call (they only need the crawl).
  const uploads = (async () => {
    const ts = Date.now();
    const domain = domainOf(crawl.finalUrl);
    // Gift for a domain the sender already has a profile for: use that profile as-is (never overwrite it).
    const prior = gift || saved ? await db.brandProfile.findUnique({ where: { workspaceId_domain: { workspaceId: run.workspaceId, domain } }, select: { id: true } }) : null;
    const existing = await db.brandProfile.upsert({
      where: { workspaceId_domain: { workspaceId: run.workspaceId, domain } },
      create: { workspaceId: run.workspaceId, domain, url: crawl.finalUrl },
      update: {},
    });
    const bp = existing.id;
    // Gift: link the profile to the gift run right away, so the web can tell gift-only profiles apart
    // (BrandProfile whose runs are all kind=gift) even while extraction is still running.
    if (gift) await db.adRun.update({ where: { id: run.id }, data: { brandProfileId: bp } });
    const { logoKey, imageKeys, fonts, puts } = planBrandUploads(storage, run.workspaceId, bp, crawl);
    // Homepage screenshot (temporary, run-scoped) for the confirm screen.
    const shot = crawl.pages[0]?.screenshot;
    if (shot) puts.push(storage.put(runKey(run.workspaceId, run.id, "extract", "home.jpg"), shot, "image/jpeg"));
    await Promise.all(puts);
    return { bp, domain, existing, keepProfile: Boolean(prior), logoKey, imageKeys, fonts, storeMs: Date.now() - ts };
  })();
  uploads.catch(() => undefined);

  const t1 = Date.now();
  const llm = await llmExtract(ctx.provider, crawl, { goal: run.goal, correctionNote: note, signal: ctx.signal }, ctx.usage);
  const llmMs = Date.now() - t1;
  // The AI sometimes answers with nothing on a plain WordPress site: the page's own title, site name and description still say who it is.
  if (!llm.brandName?.trim() || !llm.mainOffer?.trim()) {
    const basics = siteBasics(crawl);
    if (!llm.brandName?.trim()) llm.brandName = basics.brandName;
    if (!llm.mainOffer?.trim()) llm.mainOffer = basics.mainOffer;
  }
  // Never plan ads from an empty profile (e.g. a bot wall slipped through): generic ads are worse than a clear failure.
  if (!llm.brandName?.trim() && !llm.mainOffer?.trim()) throw new PermanentJobError("We couldn't read what this business sells from its website. Try another page of the site, such as a services or about page.");
  // The crawl reached a bot/security wall the challenge filter didn't know (the model says so): never save that as the
  // brand (a blocked 19 Nov crawl became an empty profile that later runs reused for type-only ads).
  if (looksBlockedText(llm.mainOffer) || isChallengeUrl(crawl.finalUrl)) throw new PermanentJobError("This website showed us a security check instead of its pages, so we couldn't read it. Try again in a few minutes, or try another page of the site.");

  if (described && !llm.brandName?.trim()) llm.brandName = nameFromDomain(domainOf(crawl.finalUrl)); // a described business may not name itself; the owner can rename it on the brand page

  const { bp, domain, existing, keepProfile, logoKey, imageKeys, fonts, storeMs } = await uploads;
  const { extraction, logoAccent, dropped } = await assembleExtraction(ctx, crawl, llm, { domain, logoKey, imageKeys, fonts });
  if (saved) Object.assign(extraction, saved.look); // keep the saved logo, photos, colours and fonts (the reading had none)
  const goal = run.goal === "auto" ? llm.suggestedGoal : run.goal;
  const assets = extraction.assets;

  const edited = editedFields(existing.userEdited);
  const fields = profileFieldsOf(extraction, logoAccent, crawl.finalUrl);
  for (const k of edited) delete fields[k];
  if (!keepProfile) await db.brandProfile.update({ where: { id: bp }, data: fields as Prisma.BrandProfileUpdateInput });

  const now = ctx.now();
  const updated = await db.adRun.updateMany({
    where: { id: run.id, status: "extracting" },
    data: {
      extraction: extraction as unknown as Prisma.InputJsonValue,
      extractAttempts: { increment: 1 },
      brandProfileId: bp,
      resolvedGoal: goal,
      // Gifts skip the confirm screen: straight to queued (the confirm sweeper enqueues the plan job).
      // No offer or audience found: nobody is rushed (the screen has no countdown), so the sweeper must not use up the free pack at 30 seconds.
      ...(autoConfirm ? { status: "queued" as const, confirmedAt: now } : { status: "awaiting_confirm" as const, confirmDeadline: new Date(now.getTime() + (extractionNeedsInput(extraction) ? BLANK_CONFIRM_WINDOW_SECONDS : CONFIRM_WINDOW_SECONDS) * 1000) }),
    },
  });
  return {
    updated: updated.count,
    pages: crawl.pages.length,
    images: assets.length,
    source: crawl.source ?? "live", // "archive": read from a saved Wayback copy (the live site only showed a bot wall)
    ...(crawl.snapshotAt ? { snapshotAt: crawl.snapshotAt } : {}),
    dropped,
    crawlMs,
    llmMs,
    storeMs,
  };
}
