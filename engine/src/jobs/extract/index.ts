// extract job: crawl -> LLM extraction -> grounding -> upload assets -> BrandProfile + AdRun.
// The reading itself (crawl, grounding, asset upload, profile columns) lives in ./read-site: the brand_refresh job shares it.
import { isFreeRun, isGiftRun, isWeeklyRun } from "../gift-policy";
import { markGiftGenerating } from "../gift";
import type { Prisma } from "@prisma/client";
import { BLANK_CONFIRM_WINDOW_SECONDS, CONFIRM_WINDOW_SECONDS, CorrectionsSchema, extractionNeedsInput } from "../../../../src/lib/ads/contracts";
import { describedFrom, nameFromDomain } from "../../../../src/lib/ads/described-site";
import { looksLikeInjection } from "../../prompts/doctrine";
import { runKey } from "../../storage/keys";
import { PermanentJobError, type JobContext } from "../context";
import { crawlSite, SiteUnreachableError, type CrawlResult } from "./crawl";
import { shopifyStoreFrom } from "./shopify-store";
import { llmExtract } from "./llm";
import { assembleExtraction, crawlBrandSite, domainOf, editedFields, planBrandUploads, profileFieldsOf, siteBasics } from "./read-site";
import { isChallengeUrl, looksBlockedText } from "../../../../src/lib/ads/brand-freshness";

export { domainOf, editedFields, logoVividColor } from "./read-site";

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
  const shopifyStore = shopifyStoreFrom(job.payload);
  const described = describedFrom(job.payload); // "Tell Ozzy what you sell": the owner's own words for a site we couldn't read
  try {
    crawl = await crawlBrandSite(crawlFn, run.url, shopifyStore, ctx.signal, described);
  } catch (e) {
    if (e instanceof Error && e.name === "BlockedUrlError") throw new PermanentJobError(`This address can't be used (it isn't a public website): ${e.message}`);
    if (e instanceof SiteUnreachableError) throw new PermanentJobError(`${e.userMessage} (${e.message.slice(0, 300)})`);
    throw e;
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
    const prior = gift ? await db.brandProfile.findUnique({ where: { workspaceId_domain: { workspaceId: run.workspaceId, domain } }, select: { id: true } }) : null;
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
