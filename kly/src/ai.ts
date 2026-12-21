// Kly's AI: text on the owner's Xiaomi MiMo Token Plan (Codex fallback per call), images + usage checks on the owner's
// Codex (ChatGPT) subscription, both through the engine's providers.
// CODEX_SHARED_STORE=db shares the rotating login with the engine via the CodexCredential row.
import type { z } from "zod";
import { CodexProvider } from "../../engine/src/providers/codex";
import { CodexAuth } from "../../engine/src/providers/codex-auth";
import { sharedCodexStore, type CredDb } from "../../engine/src/providers/codex-store";
import { loadPrices } from "../../engine/src/providers/cost";
import { Limiter } from "../../engine/src/providers/limiter";
import { withMimoText } from "../../engine/src/providers/mimo";
import { structured } from "../../engine/src/providers/structured";
import type { AIProvider, TextRequest, UsageMeter } from "../../engine/src/providers/types";

export type { AIProvider } from "../../engine/src/providers/types";
export const DEFAULT_MODEL = "gpt-6.2-sol";

export interface KlyAI {
  provider: AIProvider;
  auth: CodexAuth;
}

export function createKlyAI(db: CredDb | undefined, env: NodeJS.ProcessEnv = process.env): KlyAI | null {
  const auth = CodexAuth.fromEnv(env, sharedCodexStore(db, env, "kly"));
  if (!auth.configured) return null;
  // Text (qualifier, copy, judge, strategist, replies) on MiMo; images on Codex (engine/src/providers/mimo.ts).
  const provider = withMimoText(new CodexProvider({
    auth,
    prices: loadPrices(env),
    textModel: env.CODEX_TEXT_MODEL || DEFAULT_MODEL,
    limiter: new Limiter({ maxConcurrent: 4, maxPerWindow: 60, windowMs: 60_000 }),
    imageLimiter: new Limiter({ maxConcurrent: 1, maxPerWindow: 1, windowMs: 60_000 }),
  }), env, "kly", { maxConcurrent: 6, perMin: 90 });
  return { provider, auth };
}

/** Structured call (medium reasoning unless told otherwise) + its cost in micros. */
export async function ask<S extends z.ZodType>(provider: AIProvider, schema: S, req: Omit<TextRequest, "jsonSchema">): Promise<{ out: z.infer<S>; costMicros: number }> {
  const usage: UsageMeter[] = [];
  const out = await structured(provider, schema, { reasoning: "medium", ...req }, usage);
  return { out, costMicros: usage.reduce((s, u) => s + u.costMicros, 0) };
}

export interface WeeklyUsage {
  /** used_percent of the weekly window; null when unknown. */
  pct: number | null;
  /** When the weekly window resets; null when unknown. */
  resetAt: Date | null;
}

type UsageWindow = { used_percent?: unknown; limit_window_seconds?: unknown; reset_at?: unknown; reset_after_seconds?: unknown };

/** Weekly (7-day) window of the ChatGPT plan: used_percent + reset time (reset_at unix seconds, else now + reset_after_seconds). */
export function weeklyUsageFromBody(body: unknown, nowMs = Date.now()): WeeklyUsage {
  const rl = (body as { rate_limit?: Record<string, unknown> } | null)?.rate_limit;
  if (!rl) return { pct: null, resetAt: null };
  const windows = [rl.primary_window, rl.secondary_window].filter((w): w is UsageWindow => typeof w === "object" && w !== null);
  const weekly = windows.find((w) => w.limit_window_seconds === 604_800) ?? windows.sort((a, b) => Number(b.limit_window_seconds) - Number(a.limit_window_seconds))[0];
  const pct = typeof weekly?.used_percent === "number" ? weekly.used_percent : null;
  const ok = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
  const resetAt = ok(weekly?.reset_at) && weekly.reset_at > 0 ? new Date(weekly.reset_at * 1000) : ok(weekly?.reset_after_seconds) ? new Date(nowMs + weekly.reset_after_seconds * 1000) : null;
  return { pct, resetAt };
}

/** Weekly (7-day) window used_percent of the ChatGPT plan; null when unknown. */
export function weeklyPctFromUsage(body: unknown): number | null {
  return weeklyUsageFromBody(body).pct;
}

/** Same endpoint as engine/scripts/codex-usage.ts. Null when the endpoint fails. */
export async function codexWeeklyUsage(auth: CodexAuth, signal?: AbortSignal): Promise<WeeklyUsage | null> {
  const { accessToken, accountId } = await auth.resolve();
  const res = await fetch("https://chatgpt.com/backend-api/wham/usage", {
    headers: { authorization: `Bearer ${accessToken}`, ...(accountId ? { "chatgpt-account-id": accountId } : {}), "user-agent": "codex_cli_rs" },
    signal: signal ?? AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    return null;
  }
  return weeklyUsageFromBody(await res.json());
}

export async function codexWeeklyPct(auth: CodexAuth, signal?: AbortSignal): Promise<number | null> {
  return (await codexWeeklyUsage(auth, signal))?.pct ?? null;
}
