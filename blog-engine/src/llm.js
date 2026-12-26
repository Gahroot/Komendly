// LLM access: Codex CLI only (owner's ChatGPT subscription, $0). Paid APIs are never called.
import { codexBlock, runCodex, handleFailure, recordSuccess, recordUsage, usageJob } from './codex.js';
import { codexOnly, DeferError } from './mode.js';

export const llmConfigured = (env = process.env) => codexOnly(env);

/** Runs one Codex call. Codex unavailable / usage limit / login problem -> DeferError; transient -> retryable error. */
export async function tryCodex(system, prompt, { db, env = process.env, job, now = new Date(), log = console, search = false, full = false } = {}) {
  const block = await codexBlock(db, job || 'adhoc', { env, now });
  if (block) throw new DeferError(`codex unavailable: ${block}`);
  try {
    const r = await runCodex(system ? `${system}\n\n---\n\n${prompt}` : prompt, { env, search });
    await recordUsage(db, { job: usageJob(job || 'adhoc', env), provider: 'codex', model: env.CODEX_MODEL || 'codex-default', ...r.usage });
    await recordSuccess(db);
    return full ? r : r.text;
  } catch (e) {
    const h = await handleFailure(db, e, { env, now });
    log.error(`[codex] ${job} failed (${h.kind})`);
    if (h.kind === 'usage' || h.kind === 'auth') throw new DeferError(`codex ${h.kind === 'usage' ? 'usage limit' : 'login'} problem: ${String(e.message).slice(0, 200)}`);
    throw Object.assign(new Error(String(e.message).slice(0, 400)), { retryable: true });
  }
}

/** opts: { env, db, job, now, search } */
export async function complete(system, prompt, opts = {}) {
  const env = opts.env || process.env;
  if (!codexOnly(env)) throw Object.assign(new Error('LLM_PROVIDER_ORDER must be "codex" (paid APIs are not supported)'), { retryable: false });
  return tryCodex(system, prompt, { db: opts.db, env, job: opts.job, now: opts.now, search: Boolean(opts.search) });
}

function stripTrailingCommas(json) {
  let out = '';
  let inString = false;
  let escape = false;
  for (let i = 0; i < json.length; i++) {
    const ch = json[i];
    if (inString) {
      out += ch;
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; out += ch; continue; }
    if (ch === ',') {
      let j = i + 1;
      while (j < json.length && /\s/.test(json[j])) j++;
      if (json[j] === '}' || json[j] === ']') continue;
    }
    out += ch;
  }
  return out;
}

function tryParseJson(candidate) {
  try { return { ok: true, value: JSON.parse(candidate) }; } catch {}
  try { return { ok: true, value: JSON.parse(stripTrailingCommas(candidate)) }; } catch (error) { return { ok: false, error }; }
}

function scanBalanced(text, start) {
  const open = text[start];
  const close = open === '{' ? '}' : ']';
  const stack = [close];
  let inString = false;
  let escape = false;
  for (let i = start + 1; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') stack.push('}');
    else if (ch === '[') stack.push(']');
    else if (ch === stack[stack.length - 1]) {
      stack.pop();
      if (stack.length === 0) return i;
    }
  }
  return -1;
}

function parseFromText(raw) {
  let firstError = null;
  let sawCandidate = false;
  let attempts = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== '{' && ch !== '[') continue;
    if (++attempts > 250) break;
    const end = scanBalanced(raw, i);
    if (end < 0) continue;
    sawCandidate = true;
    const parsed = tryParseJson(raw.slice(i, end + 1));
    if (parsed.ok) return { ok: true, value: parsed.value };
    firstError ??= parsed.error;
    // Skip past an inner brace-less prose bracket only when parsing failed; continue scanning from i + 1.
  }
  return { ok: false, sawCandidate, error: firstError };
}

export function extractJson(text) {
  try {
    const src = String(text);
    const jsonBlocks = [];
    const otherBlocks = [];
    for (const m of src.matchAll(/```([^\n`]*)\n?([\s\S]*?)```/g)) {
      const lang = m[1].trim().toLowerCase();
      if (lang === 'json') jsonBlocks.push(m[2]);
      else otherBlocks.push(m[2]);
    }
    let lastError = null;
    for (const block of [...jsonBlocks, ...otherBlocks]) {
      const direct = tryParseJson(block.trim());
      if (direct.ok) return direct.value;
      const scanned = parseFromText(block);
      if (scanned.ok) return scanned.value;
      lastError ??= scanned.error || direct.error;
    }
    const whole = tryParseJson(src.trim());
    if (whole.ok) return whole.value;
    const scanned = parseFromText(src);
    if (scanned.ok) return scanned.value;
    if (scanned.sawCandidate && scanned.error) throw scanned.error;
    if (lastError && !jsonBlocks.length) throw new Error('LLM did not return JSON');
    throw lastError || new Error('LLM did not return JSON');
  } catch (e) {
    throw Object.assign(e instanceof Error ? e : new Error(String(e)), { maxAttempts: 2 });
  }
}

export async function completeJson(system, prompt, opts) {
  return extractJson(await complete(system + '\nReply with JSON only.', prompt, opts));
}
