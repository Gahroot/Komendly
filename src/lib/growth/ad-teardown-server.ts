// Server side of the competitor ad teardown: kill switch (sys_ad_check: the engine scanner), name + city lookup,
// 3 per IP per day (AdsRateLimit), daily cap, job queue, and the AI write-up via the AI gateway (cached on the job).
// Web never fetches the Ad Library: the engine fills AdJob `adlib_scan` rows (engine/src/growth/ad-check.ts).
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/ads/abuse";
import { gatewayText } from "@/lib/ai-gateway/client";
import { adCheckEnabled } from "@/lib/growth/ad-check-server";
import { dailyCap, startOfUtcDay } from "@/lib/growth/free-tools";
import { hashIp, trackToolUse } from "@/lib/growth/free-tools-server";
import { FREEBIE_WINDOW_SECONDS, freebieDailyLimit, freebieMessage, freebieRateKey } from "@/lib/growth/freebies";
import {
  TEARDOWN_JOB_TYPE, TEARDOWN_PURPOSE, TEARDOWN_TOOL_SLUG, buildTeardown, buildTeardownPayload, checkTeardownAi, isTeardownToken,
  parseTeardownInput, parseTeardownResult, placeToScanInput, teardownPrompt, type Teardown, type TeardownAi,
} from "@/lib/growth/ad-teardown";

export const teardownEnabled = adCheckEnabled;

export type TeardownQueue = { ok: true; token: string } | { ok: false; status: number; error: string; limited?: boolean };

/** Business name + city -> scanner input, from the KlyPlace directory (public listings). Null = no match. */
async function findByName(name: string, city: string): Promise<string | null> {
  const rows = await prisma.klyPlace.findMany({
    where: { name: { contains: name, mode: "insensitive" }, cityKey: city.trim().toLowerCase() },
    orderBy: [{ confidence: "desc" }, { id: "asc" }], take: 5, select: { id: true, domain: true, website: true },
  }).catch(() => []);
  const adlib = rows.find((r) => r.id.startsWith("adlib:"));
  for (const r of adlib ? [adlib, ...rows] : rows) { const v = placeToScanInput(r); if (v) return v; }
  return null;
}

export async function queueTeardown(body: unknown, ip: string): Promise<TeardownQueue> {
  const parsed = parseTeardownInput(body);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
  const input = parsed.target.kind === "scan" ? parsed.target.input : await findByName(parsed.target.name, parsed.target.city);
  if (!input) return { ok: false, status: 404, error: "We couldn't match that name and city to a business. Paste their Facebook Page link (facebook.com/theirpage) or their website instead." };
  const ipHash = hashIp(ip);
  if (!(await rateLimit(freebieRateKey(TEARDOWN_TOOL_SLUG, ipHash), freebieDailyLimit(TEARDOWN_TOOL_SLUG, process.env), FREEBIE_WINDOW_SECONDS))) {
    return { ok: false, status: 429, error: freebieMessage(TEARDOWN_TOOL_SLUG, "rate_limited", process.env), limited: true };
  }
  const today = await prisma.adJob.count({ where: { type: TEARDOWN_JOB_TYPE, createdAt: { gte: startOfUtcDay(new Date()) } } });
  if (today >= dailyCap(process.env)) return { ok: false, status: 429, error: freebieMessage(TEARDOWN_TOOL_SLUG, "daily_cap"), limited: true };
  const token = randomBytes(24).toString("base64url");
  await prisma.adJob.create({ data: { type: TEARDOWN_JOB_TYPE, payload: { ...buildTeardownPayload(token, input), ipHash } as object, maxAttempts: 2 } });
  await trackToolUse(TEARDOWN_TOOL_SLUG).catch(() => undefined);
  return { ok: true, token };
}

export type TeardownStatus =
  | { status: "queued" | "running" }
  | { status: "done"; ok: false; reason: "not_found" | "unavailable"; error: string }
  | { status: "done"; ok: true; teardown: Teardown; ai: TeardownAi | null };

/** Job state by token. When the scan is done, builds the teardown and (once) the AI write-up. Null = unknown token. */
export async function teardownByToken(token: string): Promise<TeardownStatus | null> {
  if (!isTeardownToken(token)) return null;
  const job = await prisma.adJob.findFirst({
    where: { type: TEARDOWN_JOB_TYPE, AND: [{ payload: { path: ["token"], equals: token } }, { payload: { path: ["purpose"], equals: TEARDOWN_PURPOSE } }] },
    select: { id: true, status: true, result: true },
  }).catch(() => null);
  if (!job) return null;
  if (job.status !== "succeeded" && job.status !== "dead" && job.status !== "canceled") return { status: job.status === "running" ? "running" : "queued" };
  const r = parseTeardownResult(job.result);
  if (r.kind !== "ok") return { status: "done", ok: false, reason: r.kind, error: freebieMessage(TEARDOWN_TOOL_SLUG, r.kind) };
  const teardown = buildTeardown(r.scan, r.total);
  let ai = r.ai;
  if (!ai && teardown.ads.length) {
    try {
      const res = await gatewayText(teardownPrompt(teardown), { purpose: "competitor_teardown", requester: "web", timeoutMs: 40_000 });
      ai = checkTeardownAi(res.json ?? res.text, teardown);
      if (ai) await prisma.adJob.update({ where: { id: job.id }, data: { result: { ...(job.result as object), teardownAi: ai } as object } }).catch(() => undefined);
    } catch {
      ai = null; // gateway off / timeout: the rule-based teardown still shows
    }
  }
  return { status: "done", ok: true, teardown, ai };
}
