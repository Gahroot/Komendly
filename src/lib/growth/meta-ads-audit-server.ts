// Server side of the Meta ads audit: 3 per IP per day (AdsRateLimit) on top of the Meta Ad Check queue (same engine
// scan, kill switch sys_ad_check), then the audit is computed on read from the engine's AdCheckReport + benchmark.
import { rateLimit } from "@/lib/ads/abuse";
import { adCheckByToken, adCheckEnabled, queueAdCheck } from "@/lib/growth/ad-check-server";
import { parseAdlibTarget } from "@/lib/growth/adlib-scan";
import { loadAdlibReport } from "@/lib/growth/adlib-report-server";
import { hashIp, trackToolUse } from "@/lib/growth/free-tools-server";
import { FREEBIE_WINDOW_SECONDS, freebieDailyLimit, freebieMessage, freebieRateKey } from "@/lib/growth/freebies";
import { AUDIT_TOOL_SLUG, auditAds, auditBenchmark, type MetaAdsAudit } from "@/lib/growth/meta-ads-audit";

export const auditEnabled = adCheckEnabled;

export type AuditQueue = { ok: true; token: string } | { ok: false; status: number; error: string; limited?: boolean };

export async function queueAudit(body: { url?: unknown }, ip: string): Promise<AuditQueue> {
  const url = typeof body.url === "string" ? body.url.trim().slice(0, 300) : "";
  if (!parseAdlibTarget(url)) return { ok: false, status: 400, error: "Paste your Facebook Page link (facebook.com/yourpage) or your website (yourbusiness.com)." };
  if (!(await rateLimit(freebieRateKey(AUDIT_TOOL_SLUG, hashIp(ip)), freebieDailyLimit(AUDIT_TOOL_SLUG, process.env), FREEBIE_WINDOW_SECONDS))) {
    return { ok: false, status: 429, error: freebieMessage(AUDIT_TOOL_SLUG, "rate_limited", process.env), limited: true };
  }
  const r = await queueAdCheck({ url }, ip);
  if (!r.ok) return { ...r, limited: r.status === 429 };
  await trackToolUse(AUDIT_TOOL_SLUG).catch(() => undefined);
  return r;
}

export type AuditStatus =
  | { status: "queued" | "running" }
  | { status: "done"; ok: false; reason: "not_found" | "unavailable"; error: string }
  | { status: "done"; ok: true; audit: MetaAdsAudit };

export async function auditByToken(token: string, trade: string | null): Promise<AuditStatus | null> {
  const s = await adCheckByToken(token);
  if (!s) return null;
  if (s.status !== "done") return { status: s.status };
  const res = s.result;
  if (!res || !res.ok) {
    const reason = res && !res.ok ? res.reason : "unavailable";
    return { status: "done", ok: false, reason, error: freebieMessage(AUDIT_TOOL_SLUG, reason) };
  }
  const r = res.report;
  const bench = auditBenchmark(await loadAdlibReport(), trade);
  return { status: "done", ok: true, audit: auditAds({ pageName: r.pageName, pageId: r.pageId, scannedAt: r.scannedAt, ads: r.ads, total: r.liveCount }, bench) };
}
