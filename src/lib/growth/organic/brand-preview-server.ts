// Server side of the /tools brand preview: read one public page (SSRF-guarded, hop-by-hop redirects, size and time
// caps), then ask the AI gateway for 3 drafts. Fails soft: gateway off, slow, capped or wrong = quick drafts from the
// site's own words. Rate limits use AdsRateLimit (rateLimit in src/lib/ads/abuse.ts).
import { assertSafeRedirect, assertSafeTargetUrl, rateLimit, UnsafeUrlError } from "@/lib/ads/abuse";
import { trackAdsEvent } from "@/lib/ads/events";
import { gatewayText } from "@/lib/ai-gateway/client";
import { hashIp } from "@/lib/growth/free-tools-server";
import { PREVIEW_ERRORS, buildDraftRequest, listingSource, listingUsable, parseBrandFromHtml, parseDrafts, quickDrafts, quickListingDrafts, type AdDraft, type PreviewBody, type PreviewErrorCode, type PreviewResult, type SiteBrand } from "./brand-preview";

const MAX_BYTES = 1_500_000;
const MAX_HOPS = 4;
const UA = "Mozilla/5.0 (compatible; KomendlyPreview/1.0; +https://www.komendly.com/tools)";

export class PreviewError extends Error {
  constructor(public code: PreviewErrorCode, message?: string) { super(message ?? PREVIEW_ERRORS[code]); }
}

/** Env read inside the function (module-level env was undefined on Vercel). */
function limits() {
  const n = (v: string | undefined, d: number) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? Math.floor(x) : d; };
  return {
    perIpHour: n(process.env.BRAND_PREVIEW_PER_IP_HOUR, 12),
    aiPerHour: n(process.env.BRAND_PREVIEW_AI_PER_HOUR, 40),
    fetchMs: n(process.env.BRAND_PREVIEW_FETCH_MS, 8000),
    aiMs: n(process.env.BRAND_PREVIEW_AI_MS, 25000),
  };
}

async function readCapped(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      chunks.push(value);
      size += value.byteLength;
      if (size >= MAX_BYTES) { await reader.cancel().catch(() => undefined); break; }
    }
  } finally {
    reader.releaseLock();
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(Buffer.concat(chunks));
}

/** Fetch one public HTML page. Throws PreviewError (blocked / unreadable / slow). */
export async function fetchSiteHtml(raw: string, timeoutMs = limits().fetchMs): Promise<{ html: string; url: string }> {
  let url: URL;
  try { url = await assertSafeTargetUrl(raw); } catch (e) { throw new PreviewError("blocked", e instanceof UnsafeUrlError ? e.message : undefined); }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    for (let hop = 0; hop <= MAX_HOPS; hop++) {
      const res = await fetch(url, { redirect: "manual", signal: ctrl.signal, headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml" }, cache: "no-store" });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        void res.body?.cancel();
        if (!loc) throw new PreviewError("unreadable");
        try { url = await assertSafeRedirect(loc, url); } catch (e) { throw new PreviewError("blocked", e instanceof UnsafeUrlError ? e.message : undefined); }
        continue;
      }
      if (!res.ok) { void res.body?.cancel(); throw new PreviewError("unreadable"); }
      if (!/html|xml/i.test(res.headers.get("content-type") ?? "text/html")) { void res.body?.cancel(); throw new PreviewError("unreadable"); }
      const html = await readCapped(res);
      if (html.length < 200) throw new PreviewError("unreadable");
      return { html, url: url.href };
    }
    throw new PreviewError("unreadable");
  } catch (e) {
    if (e instanceof PreviewError) throw e;
    if (ctrl.signal.aborted) throw new PreviewError("slow");
    throw new PreviewError("unreadable");
  } finally {
    clearTimeout(timer);
  }
}

export const clientIp = (h: Headers) => h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";

export function trackGeneratorUse(tool: string, props: Record<string, unknown> = {}): Promise<void> {
  return trackAdsEvent("free_tool_used", { props: { system: "free_tools", tool, ...props } }).catch(() => undefined);
}

/** AI drafts through the gateway, checked; null = use the quick drafts. Global hourly cap protects the shared gateway. */
async function aiDrafts(body: PreviewBody, brand: SiteBrand | null, source: string, fallback: AdDraft[]): Promise<AdDraft[] | null> {
  const lim = limits();
  if (!(await rateLimit("brand_preview_ai:global", lim.aiPerHour, 3600).catch(() => false))) return null;
  try {
    const req = buildDraftRequest(body.tool, { brand, listing: body.listing ?? null, trade: body.trade ?? null });
    const res = await gatewayText(req, { purpose: `free_tool_${body.tool}`.slice(0, 80), requester: "web", timeoutMs: lim.aiMs });
    return parseDrafts(res.json ?? res.text, source, fallback);
  } catch {
    return null;
  }
}

/** One preview run. Rate-limited per IP; tracks free_tool_used with the slug. */
export async function runBrandPreview(body: PreviewBody, ip: string): Promise<PreviewResult> {
  if (!(await rateLimit(`brand_preview:${hashIp(ip)}`, limits().perIpHour, 3600).catch(() => true))) return { ok: false, code: "rate_limited", error: PREVIEW_ERRORS.rate_limited };
  const isListing = body.tool === "real-estate-ad-generator";
  const url = body.url?.trim();
  if (!url && !(isListing && listingUsable(body.listing))) return { ok: false, code: "bad_input", error: isListing ? "Add the area, price or beds, or paste the listing link." : PREVIEW_ERRORS.bad_input };
  let brand: SiteBrand | null = null;
  if (url) {
    try {
      const page = await fetchSiteHtml(url);
      brand = parseBrandFromHtml(page.html, page.url);
    } catch (e) {
      const code = e instanceof PreviewError ? e.code : "unreadable";
      // A listing with typed facts still works without its page.
      if (!(isListing && listingUsable(body.listing))) {
        await trackGeneratorUse(body.tool, { outcome: code });
        return { ok: false, code, error: e instanceof Error && e.message ? e.message : PREVIEW_ERRORS[code] };
      }
    }
  }
  const listing = isListing && listingUsable(body.listing) ? body.listing : null;
  const fallback = listing ? quickListingDrafts(listing, brand?.name ?? null) : brand ? quickDrafts(brand) : [];
  const source = listing ? listingSource(listing, brand) : `${brand?.description ?? ""} ${brand?.offer ?? ""} ${brand?.text ?? ""}`;
  const ai = fallback.length ? await aiDrafts(body, brand, source, fallback) : null;
  await trackGeneratorUse(body.tool, { outcome: "ok", drafts: ai ? "ai" : "quick" });
  return { ok: true, brand, drafts: ai ?? fallback, source: ai ? "ai" : "quick" };
}
