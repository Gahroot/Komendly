// Which test suites a diff needs, and running them. web: `npx vitest run` on the changed test files + `vitest related`
// for changed source, and `tsc --noEmit` errors in touched files only (pre-existing errors elsewhere don't block).
// engine / kly / blog-engine: `npm test` in that folder (engine/kly also catch missing Dockerfile COPY lines).
import path from 'node:path';
import { cleanEnv, run, runAs, scrub, tail } from './exec.js';
import { isTestPath } from './guard.js';

export const SERVICE_DIRS = ['engine', 'kly', 'blog-engine', 'packages/komendly-cli', 'packages/komendly-extension', 'packages/komendly-zapier'];

const SHARED_PREFIXES = ['src/', 'engine/src/', 'docs/ops/', 'public/brand/'];

/** COPY'd shared paths from a service Dockerfile (handles multi-source COPY lines and --flags). */
export function sharedPaths(dockerfile) {
  const out = [];
  for (const raw of String(dockerfile || '').split('\n')) {
    const line = raw.trim();
    if (!line.startsWith('COPY ')) continue;
    const tokens = line.slice(5).trim().split(/\s+/).filter((t) => t && !t.startsWith('--'));
    if (tokens.length < 2) continue;
    for (const src of tokens.slice(0, -1)) {
      if (SHARED_PREFIXES.some((p) => src.startsWith(p))) out.push(src);
    }
  }
  return out;
}

/**
 * Areas touched by the diff (plus the task's own area). A web file that engine/kly COPY in their Dockerfile
 * (shared = { engine: [paths], kly: [paths] }) also needs that service's tests and a Railway deploy.
 */
export function areasFor(paths, taskArea, shared = {}) {
  const a = new Set();
  if (SERVICE_DIRS.includes(taskArea) || taskArea === 'web') a.add(taskArea);
  for (const p of paths) {
    const svc = SERVICE_DIRS.find((d) => p === d || p.startsWith(`${d}/`));
    if (svc) a.add(svc);
    else a.add('web');
    for (const [name, list] of Object.entries(shared)) if (list.some((x) => (x.endsWith('/') ? p.startsWith(x) : p === x))) a.add(name);
  }
  if (!a.size) a.add('web');
  return [...a];
}

/** Package dirs to `npm ci` for the areas ('' = repo root). */
export const installDirsFor = (areas) => areas.map((x) => (x === 'web' ? '' : x));

const isWebSource = (p) => /^src\/.*\.(ts|tsx)$/.test(p) && !isTestPath(p);
const isWebTest = (p) => /^src\//.test(p) && isTestPath(p);

/** Plan of commands: [{ area, label, cmd, args, cwd, tscFiles? }] */
export function planChecks(paths, areas) {
  const steps = [];
  if (areas.includes('web')) {
    const tests = paths.filter(isWebTest);
    const src = paths.filter(isWebSource);
    if (tests.length) steps.push({ area: 'web', label: `vitest run ${tests.join(' ')}`, cmd: 'npx', args: ['vitest', 'run', ...tests], cwd: '' });
    if (src.length) steps.push({ area: 'web', label: `vitest related ${src.join(' ')}`, cmd: 'npx', args: ['vitest', 'related', '--run', '--passWithNoTests', ...src], cwd: '' });
    const ts = paths.filter((p) => /^src\/.*\.(ts|tsx)$/.test(p));
    if (ts.length) steps.push({ area: 'web', label: 'tsc --noEmit (errors in touched files)', cmd: 'npx', args: ['tsc', '--noEmit', '--pretty', 'false'], cwd: '', tscFiles: ts });
  }
  for (const s of SERVICE_DIRS) {
    if (!areas.includes(s)) continue;
    if (s === 'packages/komendly-cli') {
      steps.push({ area: s, label: `${s}: npm run typecheck`, cmd: 'npm', args: ['run', 'typecheck'], cwd: s });
      steps.push({ area: s, label: `${s}: npm run build`, cmd: 'npm', args: ['run', 'build'], cwd: s });
    }
    steps.push({ area: s, label: `${s}: npm test`, cmd: 'npm', args: ['test'], cwd: s });
  }
  return steps;
}

/** tsc output -> only the error lines in `files`. */
export function tscErrorsIn(output, files) {
  return String(output).split('\n').filter((l) => files.some((f) => l.startsWith(f + '(')) && /error TS\d+/.test(l));
}

export async function runChecks(steps, { cfg, repoDir, runner = run }) {
  const results = [];
  for (const s of steps) {
    const t0 = Date.now();
    const r = await runner(s.cmd, s.args, {
      cwd: path.join(repoDir, s.cwd), timeoutMs: 25 * 60_000, ...runAs(cfg),
      env: cleanEnv({ npm_config_cache: path.join(cfg.dataDir, 'npm-cache'), NODE_OPTIONS: '--max-old-space-size=4096', NODE_ENV: 'test' }),
    });
    const out = scrub(`${r.stdout}\n${r.stderr}`);
    let ok = r.code === 0 && !r.timedOut;
    let detail = tail(out, 1500);
    if (s.tscFiles) {
      const errs = tscErrorsIn(out, s.tscFiles);
      ok = !r.timedOut && errs.length === 0;
      detail = errs.length ? errs.slice(0, 20).join('\n') : 'no type errors in touched files';
    }
    results.push({ label: s.label, ok, secs: Math.round((Date.now() - t0) / 1000), detail });
  }
  return { ok: results.length > 0 && results.every((r) => r.ok), results };
}

export function summarise(results) {
  return results.map((r) => `${r.ok ? 'PASS' : 'FAIL'} ${r.label} (${r.secs}s)${r.ok ? '' : `\n${tail(r.detail, 900)}`}`).join('\n');
}
