// The repo cache on the volume (/data/repo): a clone of Gahroot/Komendly reset to origin/main for every task
// (node_modules kept so `npm ci` only reruns when a lockfile or the Prisma schema changed). All repo commands run as the
// unprivileged runner with a clean env; the GitHub token goes only into fetch/push as an http header, never on disk.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { cleanEnv, run, runAs, scrub, tail } from './exec.js';

const CLEAN_KEEP = ['node_modules', '.prisma-schema'];

export function authArgs(_token) {
  return [];
}

export function authEnv(token) {
  if (!token) return {};
  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`,
  };
}

async function usesPrisma(base) {
  try {
    const pkg = JSON.parse(await readFile(path.join(base, 'package.json'), 'utf8'));
    return Boolean(pkg?.dependencies?.['@prisma/client'] || pkg?.devDependencies?.prisma || pkg?.dependencies?.prisma);
  } catch {
    return false;
  }
}

export function createRepo({ cfg, env = process.env, runner = run }) {
  const dir = path.join(cfg.dataDir, 'repo');
  const owner = runAs(cfg);
  const token = env.GITHUB_TOKEN;
  const gitEnv = (auth = false) => cleanEnv({ GIT_TERMINAL_PROMPT: '0', ...(auth ? authEnv(token) : {}) });

  async function git(args, { auth = false, cwd = dir, allowFail = false, timeoutMs = 10 * 60_000, maxOut } = {}) {
    const r = await runner('git', args, { cwd, env: gitEnv(auth), timeoutMs, ...(maxOut != null ? { maxOut } : {}), ...owner });
    if (r.code !== 0 && !allowFail) throw new Error(`git ${args[0]} failed: ${scrub(tail(r.stderr || r.stdout, 600))}`);
    return { ...r, out: r.stdout.trim() };
  }

  const repo = {
    dir,
    git,
    /** Fresh tree of origin/main (clone on first use). Returns the base sha. */
    async reset() {
      if (!existsSync(path.join(dir, '.git'))) {
        await git(['clone', '--no-tags', `https://github.com/${cfg.repo}.git`, dir], { auth: true, cwd: cfg.dataDir, timeoutMs: 20 * 60_000 });
      }
      await git(['fetch', '--no-tags', '--prune', 'origin', '+refs/heads/main:refs/remotes/origin/main'], { auth: true });
      await git(['reset', '-q', '--hard']);
      await git(['checkout', '-q', '-f', '--detach', 'origin/main']);
      await repo.clean();
      return (await git(['rev-parse', 'HEAD'])).out;
    },
    async clean() {
      await git(['clean', '-q', '-ffdx', ...CLEAN_KEEP.flatMap((p) => ['-e', p])]);
    },
    /** `npm ci` in each package dir ('' = root) whose lockfile/schema changed since the last install. */
    async install(pkgDirs) {
      const notes = [];
      for (const d of pkgDirs) {
        const base = path.join(dir, d);
        if (!existsSync(path.join(base, 'package-lock.json'))) continue;
        const h = createHash('sha256').update(await readFile(path.join(base, 'package-lock.json')));
        if ((d === '' || await usesPrisma(base)) && existsSync(path.join(dir, 'prisma/schema.prisma'))) {
          h.update(await readFile(path.join(dir, 'prisma/schema.prisma')));
        }
        const hash = h.digest('hex');
        const marker = path.join(base, 'node_modules', '.ops-coder-installed');
        let have = '';
        try { have = (await readFile(marker, 'utf8')).trim(); } catch {}
        if (have === hash) continue;
        const r = await runner('npm', ['ci', '--no-audit', '--no-fund', '--loglevel=error'], {
          cwd: base, timeoutMs: 30 * 60_000, ...owner,
          env: cleanEnv({ npm_config_cache: path.join(cfg.dataDir, 'npm-cache'), NODE_OPTIONS: '--max-old-space-size=4096' }),
        });
        if (r.code !== 0) throw new Error(`npm ci in ${d || '.'} failed: ${scrub(tail(r.stderr || r.stdout, 800))}`);
        await writeFile(marker, hash);
        notes.push(d || '.');
      }
      return notes;
    },
    /** Stages everything Codex changed; returns { files: [{path, add, del, binary, status}], patch }. */
    async staged() {
      await git(['add', '-A']);
      const num = (await git(['-c', 'core.quotePath=false', 'diff', '--cached', '--numstat', '--no-renames', 'HEAD'])).out;
      const ns = (await git(['-c', 'core.quotePath=false', 'diff', '--cached', '--name-status', '--no-renames', 'HEAD'])).out;
      const status = Object.fromEntries(ns.split('\n').filter(Boolean).map((l) => { const [s, ...p] = l.split('\t'); return [p.join('\t'), s]; }));
      const files = num.split('\n').filter(Boolean).map((l) => {
        const [a, d, ...p] = l.split('\t');
        const f = p.join('\t');
        return { path: f, add: a === '-' ? 0 : Number(a), del: d === '-' ? 0 : Number(d), binary: a === '-', status: status[f] || 'M' };
      });
      const patchRes = await git(['-c', 'core.quotePath=false', 'diff', '--cached', '--binary', '--no-renames', 'HEAD'], { maxOut: 64_000_000 });
      if (patchRes.truncated) throw new Error('staged diff exceeded 64 MB limit');
      return { files, patch: patchRes.stdout };
    },
    /** Working tree = base + only the given files from `patch` (to prove a new test fails without the fix). */
    async applyOnly(patchFile, paths) {
      await git(['reset', '-q', '--hard']);
      await repo.clean();
      if (!paths.length) return;
      await git(['apply', '--index', ...paths.flatMap((p) => ['--include', p]), patchFile]);
    },
    /** Working tree = base + the whole fix again. */
    async applyAll(patchFile) {
      await git(['reset', '-q', '--hard']);
      await repo.clean();
      await git(['apply', '--index', patchFile]);
    },
    async commit(message) {
      await git(['-c', `user.name=${cfg.gitName}`, '-c', `user.email=${cfg.gitEmail}`, 'commit', '-q', '--no-verify', '-m', message]);
      return (await git(['rev-parse', 'HEAD'])).out;
    },
    /** Push HEAD to main (never forced). { ok, sha } | { ok: false, behind: true } (main moved) | { ok: false, error }. */
    async push() {
      const r = await git(['push', 'origin', 'HEAD:refs/heads/main'], { auth: true, allowFail: true });
      if (r.code === 0) return { ok: true, sha: (await git(['rev-parse', 'HEAD'])).out };
      if (/non-fast-forward|fetch first|rejected/i.test(r.stderr)) return { ok: false, behind: true, error: 'main moved' };
      return { ok: false, error: scrub(tail(r.stderr, 600)) };
    },
    /** Replays our commit(s) onto the latest origin/main. false = conflict (aborted). */
    async rebase() {
      await git(['fetch', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main'], { auth: true });
      const rb = await git(['-c', `user.name=${cfg.gitName}`, '-c', `user.email=${cfg.gitEmail}`, 'rebase', 'origin/main'], { allowFail: true });
      if (rb.code === 0) return true;
      await git(['rebase', '--abort'], { allowFail: true });
      return false;
    },
    /** git revert <sha> as a new commit with our message (history is never rewritten). */
    async revert(sha, message) {
      await git(['revert', '--no-commit', sha]);
      return repo.commit(message);
    },
  };
  return repo;
}
