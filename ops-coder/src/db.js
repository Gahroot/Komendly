// The app's Postgres (DATABASE_URL). ops-coder owns NO tables (a prod `prisma db push` would drop unknown ones):
// tasks are AdsEvent 'ops_task' rows, progress is AdsEvent 'ops_task_update' rows, the kill switch is AdsFeatureFlag
// 'ops_coder', and one-at-a-time is a session advisory lock.
import pg from 'pg';
import { randomBytes } from 'node:crypto';

export const TERMINAL = ['shipped', 'rolled_back', 'failed', 'needs_human'];
export const FLAG = 'ops_coder';

export function createPool(url = process.env.DATABASE_URL) {
  if (!url) throw new Error('DATABASE_URL is not set');
  const local = /localhost|127\.0\.0\.1|\.railway\.internal/.test(url);
  return new pg.Pool({ connectionString: url, max: 4, ssl: local ? false : { rejectUnauthorized: false } });
}

/** cuid-shaped id (AdsEvent.id has a Prisma-side default only). */
export function newId() {
  return 'c' + Date.now().toString(36) + randomBytes(10).toString('hex').slice(0, 16);
}

export async function flagOn(db) {
  const { rows } = await db.query('SELECT enabled FROM "AdsFeatureFlag" WHERE key = $1', [FLAG]);
  return Boolean(rows[0] && rows[0].enabled);
}

/** code_fix tasks of the last 30 days (first row per key) + every update for those keys. */
export async function loadTasks(db) {
  const t = await db.query(`SELECT DISTINCT ON (props->>'key') id, props, "createdAt" FROM "AdsEvent"
    WHERE name = 'ops_task' AND props->>'kind' = 'code_fix' AND coalesce(props->>'key', '') <> '' AND "createdAt" > now() - interval '30 days'
    ORDER BY props->>'key', "createdAt" ASC`);
  if (!t.rows.length) return { tasks: [], updates: [] };
  const keys = t.rows.map((r) => r.props.key);
  const u = await db.query(`SELECT props->>'key' AS key, props->>'status' AS status, "createdAt" FROM "AdsEvent"
    WHERE name = 'ops_task_update' AND props->>'key' = ANY($1::text[])`, [keys]);
  return { tasks: t.rows, updates: u.rows };
}

export async function addUpdate(db, { key, status, note, commit }) {
  const props = { key, status, note: String(note ?? '').slice(0, 9000), ...(commit ? { commit } : {}) };
  await db.query(`INSERT INTO "AdsEvent" (id, name, props, "createdAt") VALUES ($1, 'ops_task_update', $2::jsonb, now())`, [newId(), JSON.stringify(props)]);
  return props;
}

/** Tasks ops-coder claimed in the last 24 h (the daily cap). */
export async function claimsLastDay(db) {
  const { rows } = await db.query(`SELECT COUNT(*)::int AS n FROM "AdsEvent" WHERE name = 'ops_task_update' AND props->>'status' = 'claimed' AND "createdAt" > now() - interval '24 hours'`);
  return rows[0].n;
}

/** Customer jobs waiting to run right now (the engine is busy: leave the subscription to it). */
export async function engineQueueDepth(db) {
  const { rows } = await db.query(`SELECT COUNT(*)::int AS n FROM "AdJob" WHERE status = 'queued' AND "runAt" <= now()`);
  return rows[0].n;
}

/**
 * Takes the global ops-coder lock and the per-key lock on one dedicated connection (session locks, held until
 * release()). Returns null when either is taken (another process is working).
 */
export async function acquireLocks(pool, key) {
  const c = await pool.connect();
  try {
    const g = await c.query("SELECT pg_try_advisory_lock(hashtext('ops-coder')) AS ok");
    if (!g.rows[0].ok) { c.release(); return null; }
    const k = await c.query("SELECT pg_try_advisory_lock(hashtext('ops-coder:key:' || $1)) AS ok", [key]);
    if (!k.rows[0].ok) { await c.query("SELECT pg_advisory_unlock(hashtext('ops-coder'))"); c.release(); return null; }
  } catch (e) { c.release(true); throw e; }
  return {
    async release() {
      try { await c.query("SELECT pg_advisory_unlock(hashtext('ops-coder:key:' || $1))", [key]); await c.query("SELECT pg_advisory_unlock(hashtext('ops-coder'))"); c.release(); }
      catch { c.release(true); }
    },
  };
}

// ---- health signals ----
export async function heartbeats(db, pattern) {
  const { rows } = await db.query(`SELECT id, ok, "updatedAt" FROM "EngineHeartbeat" WHERE id LIKE $1`, [pattern]);
  return rows;
}

/** Customer jobs finished in [from, to): { ok, bad }. bad = dead (retries exhausted; a retryable 'failed' has no finishedAt). */
export async function jobOutcomes(db, from, to) {
  const { rows } = await db.query(`SELECT COUNT(*) FILTER (WHERE status = 'succeeded')::int AS ok, COUNT(*) FILTER (WHERE status = 'dead')::int AS bad
    FROM "AdJob" WHERE "finishedAt" >= $1 AND "finishedAt" < $2`, [from, to]);
  return rows[0];
}
