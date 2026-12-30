// OpenAI Codex CLI provider: runs `codex exec` on the owner's ChatGPT subscription ($0 marginal cost).
// ChatGPT-managed auth lives in $CODEX_HOME/auth.json on the persistent volume; Codex refreshes and rewrites it itself.
// The engine only READS auth_mode / last_refresh from it and never logs, copies or overwrites it.
// The SAME subscription powers Komendly's paying-customer ads engine, so this engine is polite: night-time only
// (NY), weekly cap (CODEX_MAX_CALLS_PER_WEEK, default 120), 24h back-off after a usage limit, one process at a time.
import { spawn as nodeSpawn } from 'node:child_process';
import { mkdtemp, readFile, rm, access, constants } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import path from 'node:path';
import { zonedParts } from './scheduler.js';
import { githubConfigured, upsertIssue } from './github.js';
import { codexOnly } from './mode.js';
import { codexUsage, surplusStopPct, surplusMaxCalls, surplusWindowHours } from './usage.js';

const DAY = 86_400_000;
export const TIMEOUT_MS = 10 * 60_000;
// High reasoning on long articles can take a while; Codex-only mode allows 25 minutes by default.
export const timeoutMs = (env = process.env) => Number(env.CODEX_TIMEOUT_MS) || 25 * 60_000;

// Test seam: replace spawn / availability / alert sink.
export const codexDeps = { spawn: nodeSpawn, available: null, notify: null };

export const codexHome = (env = process.env) => env.CODEX_HOME || path.join(homedir(), '.codex');

async function binaryPresent(env) {
  for (const dir of String(env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    try { await access(path.join(dir, 'codex'), constants.X_OK); return true; } catch {}
  }
  return false;
}

/** Reads auth.json without ever returning tokens. */
export async function authInfo(env = process.env) {
  try {
    const j = JSON.parse(await readFile(path.join(codexHome(env), 'auth.json'), 'utf8'));
    return { exists: true, chatgpt: j.auth_mode === 'chatgpt', lastRefresh: typeof j.last_refresh === 'string' ? j.last_refresh : null };
  } catch { return { exists: false, chatgpt: false, lastRefresh: null }; }
}

/** binary on PATH AND auth.json exists with auth_mode 'chatgpt'. */
export async function codexAvailable(env = process.env) {
  if (codexDeps.available) return codexDeps.available(env);
  const [bin, a] = await Promise.all([binaryPresent(env), authInfo(env)]);
  return bin && a.chatgpt;
}

// ---------- state (table codex_state) ----------
export async function getState(db, key) {
  if (!db) return null;
  const r = await db.query('SELECT value FROM codex_state WHERE key = $1', [key]);
  return r.rows.length ? r.rows[0].value : null;
}
export async function setState(db, key, value) {
  if (!db) return;
  await db.query(`INSERT INTO codex_state (key, value, updated_at) VALUES ($1,$2,now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [key, value]);
}

// Weekly runaway guard (the subscription is shared with the paying-customer ads engine).
export const weeklyCap = (env = process.env) => {
  const n = Number(env.CODEX_MAX_CALLS_PER_WEEK ?? 120);
  return Number.isFinite(n) && n >= 0 ? n : 120;
};

/** Writes one ai_usage row (Codex calls cost $0; kept for the weekly cap and the report). */
export async function recordUsage(db, u) {
  if (!db) return;
  await db.query('INSERT INTO ai_usage (job, provider, model, input_tokens, output_tokens, cache_read_tokens) VALUES ($1,$2,$3,$4,$5,$6)',
    [u.job || 'unknown', u.provider || 'codex', u.model || '', u.inputTokens || 0, u.outputTokens || 0, u.cacheReadTokens || 0]);
}

export async function codexCallsLastWeek(db, now = new Date()) {
  if (!db) return 0;
  const r = await db.query("SELECT COUNT(*)::int AS n FROM ai_usage WHERE provider = 'codex' AND job <> 'codex_keepalive' AND job NOT LIKE 'surplus:%' AND created_at > $1", [new Date(now.getTime() - 7 * DAY)]);
  return r.rows[0].n;
}

// Surplus (weekly top-up) runs: the `surplus` job passes a derived env with SURPLUS_RUN_MARK set. Their calls are recorded
// as job 'surplus:<job>', skip the night window and the weekly cap, and count against SURPLUS_MAX_CALLS instead.
export const SURPLUS_RUN_MARK = '_SURPLUS_RUN';
export const isSurplusRun = (env = process.env) => env[SURPLUS_RUN_MARK] === '1';
export const usageJob = (job, env = process.env) => (isSurplusRun(env) ? `surplus:${job}` : job);

export async function surplusCallsInWindow(db, now = new Date(), hours = 24) {
  if (!db) return 0;
  const r = await db.query("SELECT COUNT(*)::int AS n FROM ai_usage WHERE provider = 'codex' AND job LIKE 'surplus:%' AND created_at > $1", [new Date(now.getTime() - hours * 3_600_000)]);
  return r.rows[0].n;
}

// Night window in New York: Codex runs only 23:00-07:59 NY unless CODEX_ANYTIME=true, so daytime capacity stays with
// the customer-facing ads engine. CODEX_NIGHT_START / CODEX_NIGHT_END (hours) adjust it.
export function isNight(now = new Date(), env = process.env) {
  const h = zonedParts(now).hour;
  const start = Number(env.CODEX_NIGHT_START ?? 23), end = Number(env.CODEX_NIGHT_END ?? 8);
  return start > end ? h >= start || h < end : h >= start && h < end;
}

/** Why codex may not be used for this call right now (null = go). */
export async function codexBlock(db, job, { env = process.env, now = new Date() } = {}) {
  if (!codexOnly(env)) return 'LLM_PROVIDER_ORDER is not codex';
  if (!(await codexAvailable(env))) return 'not available (not installed or not logged in)';
  const surplus = isSurplusRun(env) && job !== 'codex_keepalive';
  if (job !== 'codex_keepalive' && !surplus && !isNight(now, env) && env.CODEX_ANYTIME !== 'true') return 'daytime (Codex runs 23:00-08:00 NY so the ads engine keeps the subscription)';
  const until = await getState(db, 'backoff_until');
  if (until && new Date(until).getTime() > now.getTime()) return `backing off until ${until}`;
  if (surplus) { // the usage-limit back-off above still applies
    const u = await codexUsage(env);
    if (!u) return 'surplus: plan usage unknown';
    if (u.pct >= surplusStopPct(env)) return `surplus: plan usage ${u.pct}% >= ${surplusStopPct(env)}%`;
    if (u.resetAt && now.getTime() >= u.resetAt.getTime()) return 'surplus: weekly window has reset';
    if ((await surplusCallsInWindow(db, now, surplusWindowHours(env))) >= surplusMaxCalls(env)) return 'surplus call cap reached';
    return null;
  }
  if (job !== 'codex_keepalive' && (await codexCallsLastWeek(db, now)) >= weeklyCap(env)) return 'weekly cap reached';
  return null;
}

/** 'auth' | 'usage' | 'other' */
export function classifyError(text) {
  const s = String(text);
  if (/usage limit|rate.?limit|\b429\b|quota|too many requests|try again (in|at|later)/i.test(s)) return 'usage';
  if (/\b401\b|unauthori[sz]ed|not logged in|login|log in|\bauth|token.*(expired|invalid|revoked)|refresh.?token/i.test(s)) return 'auth';
  return 'other';
}

// One codex process at a time (one auth.json per machine).
let chain = Promise.resolve();
const serial = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };

export function codexArgs(env, outFile, cwd, { search = false } = {}) {
  const effort = String(env.CODEX_REASONING_EFFORT || '').trim();
  return ['exec', '--skip-git-repo-check', '--ephemeral', '--sandbox', 'read-only', '-c', 'approval_policy="never"',
    ...(effort && /^[a-z]+$/.test(effort) ? ['-c', `model_reasoning_effort="${effort}"`] : []),
    ...(search ? ['-c', 'web_search="live"'] : []),
    '--cd', cwd, '--json', '--output-last-message', outFile, ...(env.CODEX_MODEL ? ['-m', env.CODEX_MODEL] : []), '-'];
}

/** Runs codex exec; resolves { text, usage }, rejects with { kind } on failure. Prompt goes on stdin. */
export function runCodex(prompt, { env = process.env, timeoutMs: limitMs = timeoutMs(env), search = false } = {}) {
  return serial(async () => {
    const cwd = await mkdtemp(path.join(tmpdir(), 'codex-cwd-'));
    const outDir = await mkdtemp(path.join(tmpdir(), 'codex-out-'));
    const outFile = path.join(outDir, 'last.txt');
    try {
      const childEnv = { PATH: env.PATH || process.env.PATH, HOME: env.HOME || process.env.HOME, CODEX_HOME: codexHome(env) };
      const { code, stdout, stderr, timedOut } = await new Promise((resolve, reject) => {
        const child = codexDeps.spawn('codex', codexArgs(env, outFile, cwd, { search }), { cwd, env: childEnv, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
        const MAX_OUT_BYTES = 2_000_000;
        const outChunks = [];
        let outBytes = 0, outTruncated = false, err = '', timedOut = false;
        const t = setTimeout(() => {
          timedOut = true;
          if (child.pid) {
            try { process.kill(-child.pid, 'SIGKILL'); return; } catch {}
          }
          child.kill('SIGKILL');
        }, limitMs);
        child.stdout.on('data', (d) => {
          const buf = Buffer.isBuffer(d) ? d : Buffer.from(d);
          outChunks.push(buf);
          outBytes += buf.byteLength;
          while (outBytes > MAX_OUT_BYTES && outChunks.length > 1) {
            outTruncated = true;
            outBytes -= outChunks.shift().byteLength;
          }
          if (outBytes > MAX_OUT_BYTES) {
            outTruncated = true;
            const only = outChunks[0];
            outChunks[0] = only.subarray(only.byteLength - MAX_OUT_BYTES);
            outBytes = outChunks[0].byteLength;
          }
        });
        child.stderr.on('data', (d) => { if (err.length < 2e5) err += d; });
        child.on('error', (e) => { clearTimeout(t); reject(e); });
        child.on('close', (c) => {
          clearTimeout(t);
          let out = Buffer.concat(outChunks, outBytes).toString('utf8');
          if (outTruncated) {
            const nl = out.indexOf('\n');
            out = nl === -1 ? '' : out.slice(nl + 1);
          }
          resolve({ code: c, stdout: out, stderr: err, timedOut });
        });
        child.stdin.on('error', () => {});
        child.stdin.end(prompt);
      });
      const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
      const urls = [];
      let eventError = '';
      for (const line of stdout.split('\n')) {
        let ev; try { ev = JSON.parse(line); } catch { continue; }
        if (ev && ev.usage) {
          usage.inputTokens += (ev.usage.input_tokens || 0) - (ev.usage.cached_input_tokens || 0);
          usage.cacheReadTokens += ev.usage.cached_input_tokens || 0;
          usage.outputTokens += ev.usage.output_tokens || 0;
        }
        const it = ev && ev.item;
        if (ev && ev.type === 'item.completed' && it && it.type === 'web_search') {
          for (const r of it.results || []) if (r && r.url) urls.push(r.url);
          const a = it.action || {};
          if (a.url) urls.push(a.url);
        }
        if (ev && (ev.type === 'error' || ev.type === 'turn.failed')) eventError += ' ' + JSON.stringify(ev.error || ev.message || ev).slice(0, 300);
      }
      let text = '';
      try { text = (await readFile(outFile, 'utf8')).trim(); } catch {}
      if (timedOut || code !== 0 || eventError || !text) {
        const msg = (timedOut ? `timeout after ${Math.round(limitMs / 60000)} min` : `exit ${code}`) + `: ${eventError} ${stderr}`.replace(/\s+/g, ' ').slice(0, 400);
        throw Object.assign(new Error(`codex ${msg}`), { kind: classifyError(eventError + ' ' + stderr), retryable: true });
      }
      return { text, usage, urls: [...new Set(urls)] };
    } finally {
      await rm(cwd, { recursive: true, force: true });
      await rm(outDir, { recursive: true, force: true });
    }
  });
}

export const RESEED = `Reseed the Codex login (separate device login on the server; your Mac stays signed in):
1. From blog-engine/: \`railway ssh --service blog-engine\`
2. In the container: \`codex login --device-auth\` and finish the sign-in in a browser (ChatGPT settings > Security may need "device code login" enabled for Codex).
3. Check \`/api/admin/status\` shows \`codex.loggedIn: true\`.
AI jobs wait and retry hourly until the login works again. Paid APIs are never used.`;

const defaultNotify = async ({ title, body }, env) => { if (githubConfigured(env)) await upsertIssue({ title, body, label: 'engine-alert' }, env); };

/** Records a codex failure: auth -> one alert per 7 days; usage -> 24h back-off, no alert (shown in weekly report). */
export async function handleFailure(db, err, { env = process.env, now = new Date() } = {}) {
  const kind = err.kind || 'other';
  await setState(db, 'last_error', JSON.stringify({ at: now.toISOString(), kind, message: String(err.message).slice(0, 300) }));
  if (kind === 'usage') {
    await setState(db, 'backoff_until', new Date(now.getTime() + DAY).toISOString());
    await setState(db, 'usage_limit_at', now.toISOString());
    return { alerted: false, kind };
  }
  if (kind !== 'auth') return { alerted: false, kind };
  const last = await getState(db, 'alert_auth_at');
  if (last && now.getTime() - new Date(last).getTime() < 7 * DAY) return { alerted: false, kind };
  await setState(db, 'alert_auth_at', now.toISOString());
  const notify = codexDeps.notify || defaultNotify;
  try { await notify({ title: 'Codex login needs renewing', body: `The engine's Codex CLI call failed with an auth error (${now.toISOString()}). AI jobs are paused (retrying hourly) until it is fixed.\n\n${RESEED}` }, env); }
  catch (e) { console.error('[codex] alert failed', e.message); }
  return { alerted: true, kind };
}

export async function recordSuccess(db, now = new Date()) { await setState(db, 'last_success', now.toISOString()); }

export async function codexStatus(db, env = process.env) {
  const [installed, a, le, lastSuccess, backoffUntil, callsLast7Days] = await Promise.all([
    binaryPresent(env),
    authInfo(env),
    getState(db, 'last_error').catch(() => null),
    getState(db, 'last_success').catch(() => null),
    getState(db, 'backoff_until').catch(() => null),
    codexCallsLastWeek(db).catch(() => null),
  ]);
  let lastError = null; try { lastError = le ? JSON.parse(le) : null; } catch {}
  return { installed, loggedIn: a.chatgpt, lastRefresh: a.lastRefresh, lastSuccess,
    lastError, nightOnly: env.CODEX_ANYTIME !== 'true', backoffUntil, callsLast7Days, weeklyCap: weeklyCap(env), model: env.CODEX_MODEL || null, reasoningEffort: env.CODEX_REASONING_EFFORT || null };
}

export const KEEPALIVE_SCHEDULE = { hour: 5, days: [6] }; // Sat 5:00 NY (night window)

/** Weekly keep-alive so Codex refreshes auth.json even in quiet weeks. */
export async function keepalive({ db, env = process.env, log = console }) {
  if (!(await codexAvailable(env))) return { skipped: 'codex not available (owner: codex login --device-auth)' };
  const block = await codexBlock(db, 'codex_keepalive', { env });
  if (block) return { skipped: `codex: ${block}` };
  try {
    const r = await runCodex('Reply with OK', { env });
    await recordUsage(db, { job: 'codex_keepalive', provider: 'codex', model: env.CODEX_MODEL || 'codex-default', ...r.usage });
    await recordSuccess(db);
    return { ok: true };
  } catch (e) {
    const h = await handleFailure(db, e, { env });
    log.error(`[codex] keepalive failed (${h.kind})`);
    return { skipped: `codex failed (${h.kind})` };
  }
}
