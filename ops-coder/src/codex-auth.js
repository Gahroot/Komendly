// The Codex login is the ONE login the engine and Kly already share: CodexCredential row 'codex' (tokens AES-GCM sealed
// with ADS_TOKEN_KEY, format of src/lib/ads/meta/core/crypto.ts). ChatGPT refresh tokens rotate, so a second copy that
// refreshes on its own would log the others out. Rules here (same protocol as engine/src/providers/codex-store.ts):
//  - Before a run we LEASE an access token valid for the whole run. If it is too close to expiry we refresh exactly like
//    the engine: in a transaction holding pg_advisory_xact_lock(hashtext('codex-credential')), re-read the row, adopt a
//    pair another process already rotated, else refresh and write the new pair back.
//  - The auth.json handed to `codex exec` carries the access token but a PLACEHOLDER refresh token and a fresh
//    last_refresh, so the CLI never refreshes (it only does when the token is < 5 min from expiry or 8 days stale) and,
//    even on a 401, can never spend or rotate the shared refresh token.
//  - The per-run CODEX_HOME is deleted after the run. Tokens are never logged.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmod, chown, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const CODEX_CREDENTIAL_ID = 'codex';
const CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann';
const TOKEN_URL = 'https://auth.openai.com/oauth/token';
const JWT_CLAIM_PATH = 'https://api.openai.com/auth';
export const PLACEHOLDER_REFRESH = 'ops-coder-leased-no-refresh';

export function tokenKey(raw) {
  if (!raw) throw new Error('ADS_TOKEN_KEY is not set');
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) throw new Error('ADS_TOKEN_KEY must be 32 bytes, base64-encoded');
  return key;
}

export function encryptToken(plaintext, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}

export function decryptToken(sealed, key) {
  const [v, iv, tag, ct] = String(sealed).split('.');
  if (v !== 'v1' || !iv || !tag || ct === undefined) throw new Error('Unrecognised token format');
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
}

export function accountIdFromToken(token) {
  const payload = String(token).split('.')[1];
  if (!payload) return undefined;
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    const a = claims[JWT_CLAIM_PATH];
    return a && typeof a.chatgpt_account_id === 'string' ? a.chatgpt_account_id : undefined;
  } catch { return undefined; }
}

async function readRow(q, key) {
  const { rows } = await q.query('SELECT "accessToken", "refreshToken", "expiresAt", "accountId" FROM "CodexCredential" WHERE id = $1', [CODEX_CREDENTIAL_ID]);
  const r = rows[0];
  if (!r) return null;
  try {
    return { accessToken: decryptToken(r.accessToken, key), refreshToken: decryptToken(r.refreshToken, key), expiresAt: Number(r.expiresAt), ...(r.accountId ? { accountId: r.accountId } : {}) };
  } catch { return null; }
}

async function writeRow(q, c, key) {
  await q.query(`INSERT INTO "CodexCredential" (id, "accessToken", "refreshToken", "expiresAt", "accountId", "refreshedBy", "updatedAt")
    VALUES ($1, $2, $3, $4, $5, 'ops-coder', now())
    ON CONFLICT (id) DO UPDATE SET "accessToken" = EXCLUDED."accessToken", "refreshToken" = EXCLUDED."refreshToken",
      "expiresAt" = EXCLUDED."expiresAt", "accountId" = EXCLUDED."accountId", "refreshedBy" = EXCLUDED."refreshedBy", "updatedAt" = now()`,
  [CODEX_CREDENTIAL_ID, encryptToken(c.accessToken, key), encryptToken(c.refreshToken, key), String(Math.round(c.expiresAt)), c.accountId ?? null]);
}

export function createCodexAuth({ pool, env = process.env, fetchImpl = fetch, now = Date.now }) {
  const key = () => tokenKey(env.ADS_TOKEN_KEY);

  async function refreshLocked(minMs) {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query("SET LOCAL statement_timeout = '60s'");
      await c.query("SELECT pg_advisory_xact_lock(hashtext('codex-credential'))");
      const stored = await readRow(c, key());
      if (!stored) throw new Error('Codex login missing (CodexCredential row)');
      // Another process rotated it already (or it is still fresh enough): adopt, don't refresh.
      if (now() < stored.expiresAt - minMs) { await c.query('COMMIT'); return stored; }
      const res = await fetchImpl(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: stored.refreshToken, client_id: CLIENT_ID }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) {
        void res.body?.cancel?.().catch(() => {});
        throw Object.assign(new Error(`Codex token refresh failed (${res.status}); log in again`), { kind: 'auth' });
      }
      const d = await res.json();
      const expiresIn = Number(d?.expires_in);
      if (typeof d?.access_token !== 'string' || !d.access_token || typeof d?.refresh_token !== 'string' || !d.refresh_token || !Number.isFinite(expiresIn) || expiresIn <= 0) {
        throw Object.assign(new Error('Codex token refresh returned an invalid payload; log in again'), { kind: 'auth' });
      }
      const next = { accessToken: d.access_token, refreshToken: d.refresh_token, expiresAt: now() + expiresIn * 1000, accountId: accountIdFromToken(d.access_token) ?? stored.accountId };
      await writeRow(c, next, key());
      await c.query('COMMIT');
      return next;
    } catch (e) {
      try { await c.query('ROLLBACK'); } catch {}
      throw e;
    } finally { c.release(); }
  }

  return {
    /** Creds valid for at least minMs (refreshing under the shared lock if needed). */
    async lease(minMs) {
      const cur = await readRow(pool, key());
      if (!cur) throw Object.assign(new Error('Codex login missing (CodexCredential row) or sealed with another ADS_TOKEN_KEY'), { kind: 'auth' });
      if (now() < cur.expiresAt - minMs) return cur;
      return refreshLocked(minMs);
    },
    /** Expiry only (status page). */
    async info() {
      const cur = await readRow(pool, key());
      return cur ? { present: true, expiresAt: new Date(cur.expiresAt).toISOString() } : { present: false };
    },
  };
}

/** auth.json for `codex exec`: chatgpt mode, leased access token, placeholder refresh token, fresh last_refresh. */
export function authJsonFor(creds, nowMs = Date.now()) {
  const accountId = creds.accountId ?? accountIdFromToken(creds.accessToken) ?? null;
  return {
    auth_mode: 'chatgpt',
    OPENAI_API_KEY: null,
    // id_token must be a JWT carrying the chatgpt auth claims; the access token is one.
    tokens: { id_token: creds.accessToken, access_token: creds.accessToken, refresh_token: PLACEHOLDER_REFRESH, account_id: accountId },
    last_refresh: new Date(nowMs).toISOString(),
  };
}

/** Writes a private per-run CODEX_HOME (owned by the runner user when we are root). Returns { home, cleanup }. */
export async function materialiseCodexHome(creds, { parent, owner } = {}) {
  await mkdir(parent, { recursive: true });
  const home = await mkdtemp(path.join(parent, 'codex-'));
  await writeFile(path.join(home, 'auth.json'), JSON.stringify(authJsonFor(creds)), { mode: 0o600 });
  await writeFile(path.join(home, 'config.toml'), 'cli_auth_credentials_store = "file"\n', { mode: 0o600 });
  if (owner && owner.uid != null) {
    for (const f of ['', 'auth.json', 'config.toml']) await chown(path.join(home, f), owner.uid, owner.gid);
  }
  await chmod(home, 0o700);
  return { home, cleanup: () => rm(home, { recursive: true, force: true }) };
}
