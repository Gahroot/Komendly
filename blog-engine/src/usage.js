// ChatGPT plan usage (the weekly Codex window) and the "surplus" top-up rule.
// Reads the access token from $CODEX_HOME/auth.json (written by `codex login`); the token is only placed in the request
// header and is never logged, returned or stored. Any failure -> null, so callers simply don't top up.
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

const HOUR = 3_600_000;
export const USAGE_URL = 'https://chatgpt.com/backend-api/wham/usage';
export const USAGE_CACHE_MS = 15 * 60_000;

// Test seam: fetch implementation, auth reader, clock.
export const usageDeps = { fetch: null, readAuth: null, now: () => Date.now() };
let cache = null; // { at, value }
export function clearUsageCache() { cache = null; }

async function readAuth(env) {
  if (usageDeps.readAuth) return usageDeps.readAuth(env);
  const home = env.CODEX_HOME || path.join(homedir(), '.codex');
  const j = JSON.parse(await readFile(path.join(home, 'auth.json'), 'utf8'));
  const t = (j && j.tokens) || {};
  return { accessToken: typeof t.access_token === 'string' ? t.access_token : null, accountId: typeof t.account_id === 'string' ? t.account_id : null };
}

/** Parses a wham/usage body -> { pct, resetAt: Date } from the weekly (7-day) rate_limit window, or null. */
export function parseUsage(body, fetchedAt = Date.now()) {
  const rl = body && body.rate_limit;
  if (!rl || typeof rl !== 'object') return null;
  const windows = [rl.primary_window, rl.secondary_window].filter((w) => w && typeof w === 'object');
  const w = windows.find((x) => Number(x.limit_window_seconds) === 604_800)
    ?? windows.sort((a, b) => Number(b.limit_window_seconds || 0) - Number(a.limit_window_seconds || 0))[0];
  if (!w) return null;
  const pct = Number(w.used_percent);
  if (w.used_percent == null || !Number.isFinite(pct)) return null;
  let resetMs = null;
  if (w.reset_at != null && Number.isFinite(Number(w.reset_at)) && Number(w.reset_at) > 0) resetMs = Number(w.reset_at) * 1000;
  else if (w.reset_after_seconds != null && Number.isFinite(Number(w.reset_after_seconds))) resetMs = fetchedAt + Number(w.reset_after_seconds) * 1000;
  return { pct, resetAt: resetMs == null ? null : new Date(resetMs) };
}

/** Current weekly plan usage { pct, resetAt } or null on any failure. Cached ~15 min (failures too). */
export async function codexUsage(env = process.env) {
  const now = usageDeps.now();
  if (cache && now - cache.at < USAGE_CACHE_MS) return cache.value;
  let value = null;
  try {
    const { accessToken, accountId } = await readAuth(env);
    if (accessToken) {
      const f = usageDeps.fetch || globalThis.fetch;
      const headers = { authorization: `Bearer ${accessToken}`, 'user-agent': 'codex_cli_rs', accept: 'application/json' };
      if (accountId) headers['chatgpt-account-id'] = accountId;
      const res = await f(USAGE_URL, { headers, signal: AbortSignal.timeout(15_000) });
      if (res && res.ok) value = parseUsage(await res.json(), now);
      else res?.body?.cancel?.().catch(() => {});
    }
  } catch { value = null; } // never log: errors could echo request details
  cache = { at: now, value };
  return value;
}

const num = (v, d) => { const n = Number(v); return v != null && v !== '' && Number.isFinite(n) ? n : d; };
export const surplusEnabled = (env = process.env) => String(env.SURPLUS ?? '1') !== '0';
export const surplusWindowHours = (env = process.env) => num(env.SURPLUS_WINDOW_HOURS, 24);
export const surplusMaxPct = (env = process.env) => num(env.SURPLUS_MAX_PCT, 60);
export const surplusStopPct = (env = process.env) => num(env.SURPLUS_STOP_PCT, 85);
export const surplusExtraDrafts = (env = process.env) => Math.max(0, num(env.SURPLUS_EXTRA_DRAFTS, 4));
export const surplusExtraAudits = (env = process.env) => Math.max(0, num(env.SURPLUS_EXTRA_AUDITS, 4));
export const surplusMaxCalls = (env = process.env) => Math.max(0, num(env.SURPLUS_MAX_CALLS, 100));

const ms = (t) => (t instanceof Date ? t.getTime() : t == null ? NaN : Number(t));

/** Pure: true only when resetAt is known, now is within windowHours before it, and pct < maxPct. */
export function surplusMode({ pct, resetAt, now = Date.now(), windowHours = 24, maxPct = 60 } = {}) {
  const r = ms(resetAt), n = ms(now), p = Number(pct);
  if (!Number.isFinite(r) || !Number.isFinite(n) || pct == null || !Number.isFinite(p)) return false;
  return n < r && n >= r - windowHours * HOUR && p < maxPct;
}

/** Start of the surplus window for a reset time. */
export const windowStart = (resetAt, windowHours = 24) => new Date(ms(resetAt) - windowHours * HOUR);
