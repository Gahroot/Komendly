// Child processes. Everything that runs repo code (npm, vitest, tsc, Codex) gets a scrubbed env with no secrets and,
// when this service runs as root (the container), the unprivileged `node` user, so it cannot read our env either.
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';

/** Env for repo/Codex children: PATH, HOME, locale, CI. Never DATABASE_URL, tokens or keys. */
export function cleanEnv(extra = {}, env = process.env) {
  const out = { PATH: env.PATH || '/usr/local/bin:/usr/bin:/bin', HOME: extra.HOME || (runAsRoot() ? '/home/node' : homedir()), LANG: 'C.UTF-8', TZ: env.TZ || 'America/New_York', CI: '1' };
  for (const [k, v] of Object.entries(extra)) if (v != null) out[k] = String(v);
  return out;
}

export const runAsRoot = () => typeof process.getuid === 'function' && process.getuid() === 0;

/** { uid, gid } of the unprivileged runner when we are root, else {} (local dev/tests). */
export function runAs(cfg) {
  return runAsRoot() ? { uid: cfg.runUid, gid: cfg.runGid } : {};
}

/** Runs a command; never throws on a non-zero exit. Kills the whole process group on timeout. */
export function run(cmd, args, { cwd, env, timeoutMs = 30 * 60_000, input, uid, gid, maxOut = 4_000_000, tailOnOverflow = false } = {}) {
  return new Promise((resolve) => {
    const outChunks = [];
    let outBytes = 0, stderr = '', timedOut = false, truncated = false;
    let child;
    try {
      child = spawn(cmd, args, { cwd, env: env || cleanEnv(), detached: true, stdio: ['pipe', 'pipe', 'pipe'], ...(uid != null ? { uid, gid } : {}) });
    } catch (e) {
      resolve({ code: -1, stdout: '', stderr: String(e.message), timedOut: false, truncated: false });
      return;
    }
    const t = setTimeout(() => {
      timedOut = true;
      try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch {} }
    }, timeoutMs);
    child.stdout.on('data', (d) => {
      const buf = Buffer.isBuffer(d) ? d : Buffer.from(d);
      if (tailOnOverflow) {
        outChunks.push(buf);
        outBytes += buf.byteLength;
        while (outBytes > maxOut && outChunks.length > 1) {
          truncated = true;
          outBytes -= outChunks.shift().byteLength;
        }
        if (outBytes > maxOut) {
          truncated = true;
          const only = outChunks[0];
          outChunks[0] = only.subarray(only.byteLength - maxOut);
          outBytes = outChunks[0].byteLength;
        }
      } else if (outBytes < maxOut) {
        const take = Math.min(buf.byteLength, maxOut - outBytes);
        outChunks.push(take === buf.byteLength ? buf : buf.subarray(0, take));
        outBytes += take;
        if (take < buf.byteLength) truncated = true;
      } else {
        truncated = true;
      }
    });
    child.stderr.on('data', (d) => { if (stderr.length < maxOut) stderr += d; });
    child.on('error', (e) => { clearTimeout(t); resolve({ code: -1, stdout: Buffer.concat(outChunks, outBytes).toString('utf8'), stderr: stderr + String(e.message), timedOut, truncated }); });
    child.on('close', (code) => {
      clearTimeout(t);
      let stdout = Buffer.concat(outChunks, outBytes).toString('utf8');
      if (tailOnOverflow && truncated) {
        const nl = stdout.indexOf('\n');
        stdout = nl === -1 ? '' : stdout.slice(nl + 1);
      }
      resolve({ code: code ?? -1, stdout, stderr, timedOut, truncated });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');
  });
}

/** Replaces every secret-looking env value in `text` (tokens never reach logs or task notes). */
export function scrub(text, env = process.env) {
  let s = String(text ?? '');
  for (const v of secretValues(env)) s = s.split(v).join('[secret]');
  return s.replace(/x-access-token:[^@\s]+@/g, 'x-access-token:[secret]@').replace(/(basic|bearer)\s+[A-Za-z0-9+/=._-]{20,}/gi, '$1 [secret]');
}

export function secretValues(env = process.env) {
  const out = [];
  for (const [k, v] of Object.entries(env)) {
    if (!v || v.length < 8) continue;
    if (/TOKEN|SECRET|KEY|PASSWORD|DATABASE_URL|_URL_NON_POOLING/i.test(k) && !/^(NODE_|npm_)/.test(k)) out.push(v);
  }
  return out;
}

export const tail = (s, n = 3000) => { const t = String(s ?? ''); return t.length > n ? '…' + t.slice(-n) : t; };
