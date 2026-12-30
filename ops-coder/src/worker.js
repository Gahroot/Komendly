// Orchestrator: one task at a time. Input = AdsEvent 'ops_task' (props.kind 'code_fix'); output = AdsEvent
// 'ops_task_update' { key, status: claimed|shipped|rolled_back|failed|needs_human, note, commit? }.
import { SEVERITY_RANK, loadConfig } from './config.js';
import { TERMINAL, acquireLocks, addUpdate, claimsLastDay, engineQueueDepth, flagOn, loadTasks } from './db.js';
import { politeBlock, planUsage } from './codex.js';
import { createCodexAuth } from './codex-auth.js';
import { createRepo } from './repo.js';
import { resolveSandbox } from './sandbox.js';
import { fixTask } from './fix.js';
import { scrub } from './exec.js';

const AREAS = ['web', 'engine', 'kly', 'blog-engine', 'unknown'];
const SEVS = ['p1', 'p2', 'p3'];

/** Normalises an ops_task row's props into a task, or null when it is not a valid code_fix task. */
export function parseTask(row) {
  const p = row && row.props;
  if (!p || p.kind !== 'code_fix' || typeof p.key !== 'string' || !p.key.trim()) return null;
  return {
    key: p.key.trim(),
    title: String(p.title || p.key).slice(0, 300),
    detail: typeof p.detail === 'string' ? p.detail : JSON.stringify(p.detail ?? ''),
    area: AREAS.includes(p.area) ? p.area : 'unknown',
    severity: SEVS.includes(p.severity) ? p.severity : 'p3',
    createdBy: p.createdBy ?? null,
    createdAt: row.createdAt,
  };
}

/** Next task: no terminal update yet, fewer than maxClaims claims; p1 first, then oldest. Also returns exhausted ones. */
export function pickTask(rows, updates, cfg) {
  const byKey = new Map();
  for (const u of updates) {
    const s = byKey.get(u.key) || { claims: 0, terminal: false };
    if (u.status === 'claimed') s.claims++;
    if (TERMINAL.includes(u.status)) s.terminal = true;
    byKey.set(u.key, s);
  }
  const open = [], exhausted = [];
  for (const row of rows) {
    const t = parseTask(row);
    if (!t) continue;
    const s = byKey.get(t.key) || { claims: 0, terminal: false };
    if (s.terminal) continue;
    if (s.claims >= cfg.maxClaims) exhausted.push(t);
    else open.push({ ...t, claims: s.claims });
  }
  open.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || new Date(a.createdAt) - new Date(b.createdAt));
  return { next: open[0] || null, exhausted, open: open.length };
}

export function createWorker({ pool, env = process.env, log = console, deps = {} }) {
  const state = { busy: false, current: null, lastTick: null, lastResult: null, lastBlock: null, sandbox: null, backoffUntil: null };

  async function tick() {
    if (state.busy) return { skipped: 'busy' };
    state.busy = true;
    state.lastTick = new Date().toISOString();
    try {
      const cfg = loadConfig(env);
      if (!(await flagOn(pool))) { state.lastBlock = 'AdsFeatureFlag ops_coder is off'; return { skipped: state.lastBlock }; }
      const { tasks, updates } = await loadTasks(pool);
      const { next, exhausted } = pickTask(tasks, updates, cfg);
      if (!next && !exhausted.length) { state.lastBlock = 'no open tasks'; return { skipped: 'idle' }; }

      if (!next) {
        const lock = await acquireLocks(pool, exhausted[0].key);
        if (!lock) { state.lastBlock = 'another ops-coder holds the lock'; return { skipped: 'locked' }; }
        try {
          const again = await loadTasks(pool);
          const freshExhausted = pickTask(again.tasks, again.updates, cfg).exhausted;
          for (const t of freshExhausted) await addUpdate(pool, { key: t.key, status: 'failed', note: `gave up after ${cfg.maxClaims} attempts (the worker restarted or crashed mid-task)` });
        } finally {
          await lock.release();
        }
        state.lastBlock = 'no open tasks';
        return { skipped: 'idle' };
      }

      const claimsToday = await claimsLastDay(pool);
      const earlyBlock = politeBlock({ cfg, task: next, backoffUntil: state.backoffUntil, claimsToday, usage: null, engineQueue: 0 });
      if (earlyBlock) { state.lastBlock = `${next.key}: ${earlyBlock}`; return { skipped: earlyBlock }; }

      const engineQueue = await engineQueueDepth(pool);
      const queueBlock = politeBlock({ cfg, task: next, backoffUntil: state.backoffUntil, claimsToday, usage: null, engineQueue });
      if (queueBlock) { state.lastBlock = `${next.key}: ${queueBlock}`; return { skipped: queueBlock }; }

      const lock = await acquireLocks(pool, next.key);
      if (!lock) { state.lastBlock = 'another ops-coder holds the lock'; return { skipped: 'locked' }; }
      try {
        // Re-check under the lock: someone may have finished it meanwhile.
        const again = await loadTasks(pool);
        const picked = pickTask(again.tasks, again.updates, cfg);
        for (const t of picked.exhausted) await addUpdate(pool, { key: t.key, status: 'failed', note: `gave up after ${cfg.maxClaims} attempts (the worker restarted or crashed mid-task)` });
        const fresh = picked.next;
        if (!fresh || fresh.key !== next.key) return { skipped: 'raced' };

        const auth = deps.auth || createCodexAuth({ pool, env });
        const creds = await auth.lease(cfg.codexTimeoutMs + 15 * 60_000);
        const usage = await (deps.planUsage || planUsage)(creds);
        const block = politeBlock({ cfg, task: fresh, backoffUntil: state.backoffUntil, claimsToday, usage, engineQueue });
        if (block) { state.lastBlock = `${fresh.key}: ${block}`; return { skipped: block }; }

        state.current = fresh.key;
        state.lastBlock = null;
        await addUpdate(pool, { key: fresh.key, status: 'claimed', note: `ops-coder ${cfg.dry ? '(DRY: pushes nothing)' : '(LIVE)'} working on it (attempt ${fresh.claims + 1})` });
        state.sandbox = state.sandbox || (await (deps.resolveSandbox || resolveSandbox)(cfg, { env }));
        let out;
        try {
          out = await (deps.fixTask || fixTask)(next, { cfg, creds, sandbox: state.sandbox, log, repo: deps.repo || createRepo({ cfg, env }), ...(deps.fixDeps || {}) });
        } catch (e) {
          const msg = scrub(String(e?.message || e)).slice(0, 1500);
          if (e?.kind === 'usage') state.backoffUntil = new Date(Date.now() + 24 * 3_600_000).toISOString();
          out = { status: 'failed', note: `${e?.kind === 'auth' ? 'Codex login problem: ' : ''}${msg}` };
        }
        const note = `${out.note}\n\n[sandbox: ${state.sandbox.mode}]`;
        await addUpdate(pool, { key: next.key, status: out.status, note, ...(out.commit ? { commit: out.commit } : {}) });
        state.lastResult = { key: next.key, status: out.status, at: new Date().toISOString(), dry: Boolean(out.dry) };
        log.info?.(`[ops-coder] ${next.key} -> ${out.status}`);
        return state.lastResult;
      } finally {
        state.current = null;
        await lock.release();
      }
    } catch (e) {
      state.lastBlock = `tick error: ${scrub(String(e?.message || e)).slice(0, 300)}`;
      log.error?.(`[ops-coder] ${state.lastBlock}`);
      return { error: state.lastBlock };
    } finally {
      state.busy = false;
    }
  }

  return { tick, state };
}
