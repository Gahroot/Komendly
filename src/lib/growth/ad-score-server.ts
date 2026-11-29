// Server side of the ad score: kill switch (sys_free_tools, like the other AI free tools), 3 per IP per day
// (AdsRateLimit), the rule score, and ONE rewrite via the AI gateway (fails closed: score only).
import { rateLimit } from "@/lib/ads/abuse";
import { gatewayText } from "@/lib/ai-gateway/client";
import { freeToolsEnabled, hashIp, trackToolUse } from "@/lib/growth/free-tools-server";
import { FREEBIE_WINDOW_SECONDS, freebieDailyLimit, freebieMessage, freebieRateKey } from "@/lib/growth/freebies";
import { AD_SCORE_TOOL_SLUG, checkRewrite, parseAdScoreInput, rewritePrompt, scoreAd, type AdRewrite, type AdScore } from "@/lib/growth/ad-score";

export const adScoreEnabled = freeToolsEnabled;

export type AdScoreResult =
  | { ok: true; score: AdScore; rewrite: AdRewrite | null; rewriteScore: number | null }
  | { ok: false; status: number; error: string; limited?: boolean };

export async function scoreAndRewrite(body: unknown, ip: string): Promise<AdScoreResult> {
  const parsed = parseAdScoreInput(body);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
  if (!(await rateLimit(freebieRateKey(AD_SCORE_TOOL_SLUG, hashIp(ip)), freebieDailyLimit(AD_SCORE_TOOL_SLUG, process.env), FREEBIE_WINDOW_SECONDS))) {
    return { ok: false, status: 429, error: freebieMessage(AD_SCORE_TOOL_SLUG, "rate_limited", process.env), limited: true };
  }
  const ad = parsed.input;
  const score = scoreAd(ad);
  let rewrite: AdRewrite | null = null;
  try {
    const res = await gatewayText(rewritePrompt(ad, score), { purpose: "ad_score_rewrite", requester: "web", timeoutMs: 40_000 });
    rewrite = checkRewrite(res.json ?? res.text, ad);
  } catch {
    rewrite = null; // gateway off / timeout: the score still shows
  }
  await trackToolUse(AD_SCORE_TOOL_SLUG).catch(() => undefined);
  return { ok: true, score, rewrite, rewriteScore: rewrite ? scoreAd(rewrite).score : null };
}
