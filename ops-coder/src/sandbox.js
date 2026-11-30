// Which Codex sandbox works in this container. OPS_CODER_SANDBOX=auto (default) probes the Linux sandbox
// (Landlock/seccomp/bwrap) once; if it cannot run, Codex runs unsandboxed (danger-full-access) but still as the
// unprivileged `node` user, with a scrubbed env (no DB url, tokens or keys) and only the repo cache writable to it.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { cleanEnv, run, runAs } from './exec.js';

let cached = null;

export async function resolveSandbox(cfg, { runner = run, env = process.env } = {}) {
  const want = String(env.OPS_CODER_SANDBOX || 'auto');
  if (want !== 'auto') return { mode: want, probe: 'set by OPS_CODER_SANDBOX' };
  if (cached) return cached;
  const dir = await mkdtemp(path.join(cfg.dataDir, 'tmp', 'sbx-'));
  try {
    const owner = runAs(cfg);
    if (owner.uid != null) { const { chown } = await import('node:fs/promises'); await chown(dir, owner.uid, owner.gid); }
    await writeFile(path.join(dir, 'config.toml'), '');
    const tries = [['sandbox', 'linux', '--full-auto', '--', 'sh', '-c', 'echo ok > probe.txt'], ['debug', 'landlock', '--full-auto', '--', 'sh', '-c', 'echo ok > probe.txt']];
    let last = '';
    for (const args of tries) {
      const r = await runner('codex', args, { cwd: dir, timeoutMs: 60_000, ...owner, env: cleanEnv({ CODEX_HOME: dir }) });
      if (r.code === 0) { cached = { mode: 'workspace-write', probe: `codex ${args.slice(0, 2).join(' ')} ok` }; return cached; }
      last = `codex ${args.slice(0, 2).join(' ')}: exit ${r.code} ${String(r.stderr).replace(/\s+/g, ' ').slice(0, 200)}`;
    }
    cached = { mode: 'danger-full-access', probe: `Linux sandbox unavailable (${last}); running as the unprivileged user` };
    return cached;
  } finally { await rm(dir, { recursive: true, force: true }); }
}
