// `codex exec` on the owner's ChatGPT subscription (shared with the paying-customer engine, Kly and the blog engine).
// Polite by default: one process at a time, p2/p3 tasks only in the NY night window, skip when weekly plan usage is
// high or the engine has a queue, 24 h back-off after a usage-limit reply.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { cleanEnv, run, runAs, scrub, tail } from './exec.js';
import { materialiseCodexHome } from './codex-auth.js';

export const USAGE_URL = 'https://chatgpt.com/backend-api/wham/usage';

export function codexArgs(cfg, { cwd, outFile }) {
  const effort = /^[a-z]+$/.test(String(cfg.effort)) ? cfg.effort : 'high';
  const sandbox = cfg.sandbox === 'danger-full-access'
    ? ['--dangerously-bypass-approvals-and-sandbox']
    : ['--sandbox', cfg.sandbox === 'read-only' ? 'read-only' : 'workspace-write', '-c', 'approval_policy="never"'];
  return ['exec', '--skip-git-repo-check', '--ephemeral', ...sandbox, '-c', `model_reasoning_effort="${effort}"`,
    '--cd', cwd, '--json', '--output-last-message', outFile, '-m', cfg.model, '-'];
}

/** 'auth' | 'usage' | 'other' */
export function classifyError(text) {
  const s = String(text);
  if (/usage limit|rate.?limit|\b429\b|quota|too many requests|try again (in|at|later)/i.test(s)) return 'usage';
  if (/\b401\b|unauthori[sz]ed|not logged in|log ?in again|\bauth|token.*(expired|invalid|revoked)|refresh.?token/i.test(s)) return 'auth';
  return 'other';
}

export function nyHour(now = new Date()) {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(now));
}

export function isNight(cfg, now = new Date()) {
  const h = nyHour(now), s = cfg.nightStart, e = cfg.nightEnd;
  return s > e ? h >= s || h < e : h >= s && h < e;
}

/** Weekly plan usage { pct } from the Codex usage endpoint, or null. The token only goes in the header. */
export async function planUsage(creds, fetchImpl = fetch) {
  try {
    const headers = { authorization: `Bearer ${creds.accessToken}`, 'user-agent': 'codex_cli_rs', accept: 'application/json' };
    if (creds.accountId) headers['chatgpt-account-id'] = creds.accountId;
    const res = await fetchImpl(USAGE_URL, { headers, signal: AbortSignal.timeout(15_000) });
    if (!res || !res.ok) {
      void res?.body?.cancel?.().catch(() => {});
      return null;
    }
    const rl = (await res.json())?.rate_limit;
    const windows = [rl?.primary_window, rl?.secondary_window].filter((x) => x && typeof x === 'object');
    const w = windows.find((x) => Number(x.limit_window_seconds) === 604_800)
      ?? windows.sort((a, b) => Number(b.limit_window_seconds || 0) - Number(a.limit_window_seconds || 0))[0];
    const pct = Number(w?.used_percent);
    return w && w.used_percent != null && Number.isFinite(pct) ? { pct } : null;
  } catch { return null; }
}

/**
 * Why this task may not start now (null = go). p1 runs at any hour; p2/p3 wait for the night window
 * (23:00-08:00 NY) unless OPS_CODER_ANYTIME=1. Everything respects the back-off, the daily cap and plan usage.
 */
export function politeBlock({ cfg, task, now = new Date(), backoffUntil, claimsToday, usage, engineQueue }) {
  if (backoffUntil && new Date(backoffUntil).getTime() > now.getTime()) return `Codex backing off until ${backoffUntil}`;
  if (claimsToday >= cfg.maxTasksPerDay) return `daily cap reached (${claimsToday}/${cfg.maxTasksPerDay} tasks in 24 h)`;
  const urgent = task.severity === 'p1';
  if (!urgent && !cfg.anytime && !isNight(cfg, now)) return `${task.severity} waits for the Codex night window (${cfg.nightStart}:00-${cfg.nightEnd}:00 NY)`;
  if (usage && usage.pct >= cfg.maxUsagePct) return `weekly Codex usage ${usage.pct}% >= ${cfg.maxUsagePct}% (left for the customer engine)`;
  if (!urgent && engineQueue > cfg.maxEngineQueue) return `engine busy (${engineQueue} queued jobs)`;
  return null;
}

/** Runs codex exec in `cwd` with a leased login. Resolves { ok, text, kind?, error? }. */
export async function runCodex(prompt, { cfg, cwd, creds, spawnRun = run, tmpParent }) {
  const owner = runAs(cfg);
  const { home, cleanup } = await materialiseCodexHome(creds, { parent: tmpParent || path.join(cfg.dataDir, 'tmp'), owner });
  const outFile = path.join(home, 'last-message.txt');
  try {
    const r = await spawnRun('codex', codexArgs(cfg, { cwd, outFile }), {
      cwd, input: prompt, timeoutMs: cfg.codexTimeoutMs, tailOnOverflow: true, ...owner,
      env: cleanEnv({ CODEX_HOME: home, NODE_OPTIONS: '--max-old-space-size=4096' }),
    });
    let eventError = '';
    for (const line of String(r.stdout).split('\n')) {
      if (!line.startsWith('{')) continue;
      try {
        const ev = JSON.parse(line);
        if (ev && (ev.type === 'error' || ev.type === 'turn.failed')) eventError += ' ' + JSON.stringify(ev.error || ev.message || ev).slice(0, 300);
      } catch {}
    }
    let text = '';
    try { text = (await readFile(outFile, 'utf8')).trim(); } catch {}
    if (r.timedOut || r.code !== 0 || eventError) {
      const error = scrub(`${r.timedOut ? 'timeout' : `exit ${r.code}`}: ${eventError} ${tail(r.stderr, 600)}`).replace(/\s+/g, ' ').slice(0, 800);
      return { ok: false, text, kind: classifyError(eventError + ' ' + r.stderr), error };
    }
    return { ok: true, text: scrub(text) };
  } finally {
    await cleanup();
  }
}
