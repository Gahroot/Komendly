// Hourly weekly "top-up": in the last SURPLUS_WINDOW_HOURS (24) before the ChatGPT plan's weekly reset, if usage is still
// under SURPLUS_MAX_PCT (60%), spend spare capacity on extra work: first up to SURPLUS_EXTRA_DRAFTS extra drafts (beyond
// DRAFTS_PER_DAY), then up to SURPLUS_EXTRA_AUDITS extra audits, one per run. Once a window has started it continues until
// usage reaches SURPLUS_STOP_PCT (85%). These runs skip the night window and CODEX_MAX_CALLS_PER_WEEK (they count against
// SURPLUS_MAX_CALLS instead) but still respect the usage-limit back-off. Every draft/audit goes through the normal
// finalize -> PR -> gate flow. SURPLUS=0 disables.
import * as draft from './draft.js';
import * as audit from './audit.js';
import { getState, codexAvailable, SURPLUS_RUN_MARK } from '../codex.js';
import { codexUsage, surplusMode, surplusEnabled, surplusWindowHours, surplusMaxPct, surplusStopPct, surplusExtraDrafts, surplusExtraAudits, windowStart } from '../usage.js';

export const CODEX_JOBS = ['research', 'draft', 'gate', 'optimize', 'audit', 'ai_visibility', 'codex_keepalive'];

const asObj = (v) => { if (typeof v !== 'string') return v || null; try { return JSON.parse(v); } catch { return null; } };

/** Counts this window's surplus runs: drafts/audits used, and whether the backlog ran dry. */
export function tally(runs) {
  const c = { drafts: 0, audits: 0, draftsExhausted: false, auditsExhausted: false, started: false };
  for (const row of runs) {
    const r = asObj(row.result);
    if (!r || !r.kind) continue;
    c.started = true;
    if (r.kind === 'draft') { if (!r.skipped) c.drafts++; else if (!/already tracked/.test(r.skipped)) c.draftsExhausted = true; }
    if (r.kind === 'audit') { if (r.skipped) c.auditsExhausted = true; else c.audits += r.error ? 1 : Math.max(1, Number(r.audited) || 0); }
  }
  return c;
}

/** Pure decision: { action: 'draft' | 'audit' | null, reason }. */
export function decide({ env = process.env, usage, now = new Date(), runs = [], codexRunning = [], backoffUntil = null }) {
  if (!surplusEnabled(env)) return { action: null, reason: 'disabled (SURPLUS=0)' };
  if (!usage) return { action: null, reason: 'plan usage unknown' };
  const windowHours = surplusWindowHours(env), stop = surplusStopPct(env);
  if (usage.pct >= stop) return { action: null, reason: `plan usage ${usage.pct}% >= ${stop}%` };
  const c = tally(runs);
  const on = surplusMode({ pct: usage.pct, resetAt: usage.resetAt, now, windowHours, maxPct: surplusMaxPct(env) })
    || (c.started && surplusMode({ pct: usage.pct, resetAt: usage.resetAt, now, windowHours, maxPct: stop }));
  if (!on) return { action: null, reason: `not in surplus window (usage ${usage.pct}%, reset ${usage.resetAt ? usage.resetAt.toISOString() : 'unknown'})` };
  if (backoffUntil && new Date(backoffUntil).getTime() > now.getTime()) return { action: null, reason: `codex backing off until ${backoffUntil}` };
  if (codexRunning.length) return { action: null, reason: `codex job running: ${codexRunning.join(', ')}` };
  if (!c.draftsExhausted && c.drafts < surplusExtraDrafts(env)) return { action: 'draft', reason: `extra draft ${c.drafts + 1}/${surplusExtraDrafts(env)}` };
  if (!c.auditsExhausted && c.audits < surplusExtraAudits(env)) return { action: 'audit', reason: `extra audit ${c.audits + 1}/${surplusExtraAudits(env)}` };
  return { action: null, reason: `surplus work done this window (${c.drafts} drafts, ${c.audits} audits)` };
}

export async function run({ db, env = process.env, log = console, deps = {} }) {
  const d = { usage: codexUsage, available: codexAvailable, draft: draft.run, audit: audit.run, now: () => new Date(), ...deps };
  if (!surplusEnabled(env)) return { skipped: 'disabled (SURPLUS=0)' };
  if (!(await d.available(env))) return { skipped: 'codex not available' };
  const [usage, runningRes, backoffUntil] = await Promise.all([
    d.usage(env),
    db.query("SELECT DISTINCT job FROM job_runs WHERE status = 'running' AND job <> 'surplus'"),
    getState(db, 'backoff_until'),
  ]);
  const now = d.now();
  let runs = [];
  if (usage && usage.resetAt) {
    runs = (await db.query("SELECT result FROM job_runs WHERE job = 'surplus' AND started_at >= $1", [windowStart(usage.resetAt, surplusWindowHours(env))])).rows;
  }
  const codexRunning = runningRes.rows.map((r) => r.job).filter((j) => CODEX_JOBS.includes(j));
  const pick = decide({ env, usage, now, runs, codexRunning, backoffUntil });
  if (!pick.action) return { skipped: pick.reason, ...(usage ? { pct: usage.pct } : {}) };
  log.log(`[surplus] ${pick.reason} (plan usage ${usage.pct}%)`);
  const runEnv = { ...env, [SURPLUS_RUN_MARK]: '1', ...(pick.action === 'audit' ? { AUDIT_MAX_PER_RUN: '1' } : {}) };
  let r;
  try {
    r = pick.action === 'draft' ? await d.draft({ db, env: runEnv, log, surplus: true }) : await d.audit({ db, env: runEnv, log });
  } catch (e) {
    if (e && e.defer) throw e; // not counted; retried next hour
    log.error(`[surplus] ${pick.action} failed: ${e && e.message}`);
    return { kind: pick.action, error: String((e && e.message) || e).slice(0, 500), pct: usage.pct };
  }
  return { ...(r || {}), kind: pick.action, pct: usage.pct };
}
