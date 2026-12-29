// One task end to end. Returns the terminal update { status, note, commit? } (the caller writes it).
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { runCodex } from './codex.js';
import { checkDiff, isTestPath } from './guard.js';
import { areasFor, installDirsFor, planChecks, runChecks, sharedPaths, summarise } from './checks.js';
import { probePages, waitForStatus, webHealth } from './deploy.js';
import { tail } from './exec.js';

export function diffStat(files) {
  const add = files.reduce((n, f) => n + f.add, 0), del = files.reduce((n, f) => n + f.del, 0);
  return `${files.length} files, +${add} -${del}\n` + files.map((f) => `  ${f.status} ${f.path} (+${f.add} -${f.del})`).join('\n');
}

export const commitMessage = (task) => `ops-coder: ${String(task.title).replace(/\s+/g, ' ').trim().slice(0, 120)} (task ${task.key})`;

/** deps: { cfg, repo, creds, sandbox, log, progress(note), codex?, checks?, deploy? } */
export async function fixTask(task, deps) {
  const { cfg, repo, log = console } = deps;
  const codex = deps.codex || runCodex;
  const checks = deps.checks || runChecks;
  const base = await repo.reset();
  log.info?.(`[fix] ${task.key} base ${base.slice(0, 7)}`);
  // Root deps for web are needed by Codex too (to run tests while working).
  const preAreas = areasFor([], task.area === 'unknown' ? 'web' : task.area);
  await repo.install(installDirsFor(preAreas));

  let claudeMd = '';
  try { claudeMd = await readFile(path.join(repo.dir, 'CLAUDE.md'), 'utf8'); } catch {}
  const { fixPrompt } = await import('./prompt.js');
  const res = await codex(fixPrompt(task, claudeMd), { cfg: { ...cfg, sandbox: deps.sandbox?.mode || cfg.sandbox }, cwd: repo.dir, creds: deps.creds });
  if (!res.ok) {
    const e = Object.assign(new Error(`codex failed: ${res.error}`), { kind: res.kind });
    throw e;
  }
  const diff = await repo.staged();
  const guard = checkDiff(diff, cfg);
  const stat = diff.files.length ? diffStat(diff.files) : '(no changes)';
  if (guard.empty) return { status: 'needs_human', note: `Codex made no change.\nCodex said: ${tail(res.text, 1500)}` };
  if (!guard.ok) return { status: 'needs_human', note: `Fix blocked by guardrails: ${guard.reasons.join('; ')}\n\nDiff:\n${stat}\n\nCodex said: ${tail(res.text, 800)}` };

  const paths = diff.files.map((f) => f.path);
  const shared = {};
  for (const svc of ['engine', 'kly']) { try { shared[svc] = sharedPaths(await readFile(path.join(repo.dir, svc, 'Dockerfile'), 'utf8')); } catch {} }
  const areas = areasFor(paths, task.area, shared);
  await repo.install(installDirsFor(areas));
  const steps = planChecks(paths, areas);
  if (!steps.length) return { status: 'needs_human', note: `No test suite covers this diff; not shipping untested code.\n\n${stat}` };
  const testPaths = paths.filter(isTestPath);
  if (!testPaths.length) return { status: 'needs_human', note: `Codex did not add or change a test reproducing the bug.\n\n${stat}` };

  const patchFile = path.join(cfg.dataDir, 'tmp', `fix-${task.key.replace(/[^\w-]/g, '_')}.patch`);
  let report;
  try {
    await writeFile(patchFile, diff.patch);
    // Reproduction: the new/changed tests on base + tests only (should fail when the diff also changes code).
    let repro = 'test-only change (nothing to reproduce)';
    const srcChanged = paths.some((p) => !isTestPath(p));
    if (srcChanged) {
      await repo.applyOnly(patchFile, testPaths);
      const r = await checks(planChecks(testPaths, areasFor(testPaths, '')).filter((s) => !s.tscFiles), { cfg, repoDir: repo.dir });
      repro = !r.results.length
        ? 'unable to run repro test (no matching test command)'
        : r.ok
          ? 'WARNING: the new test also passes without the fix'
          : 'the new test fails without the fix (bug reproduced)';
      await repo.applyAll(patchFile);
    }
    const result = await checks(steps, { cfg, repoDir: repo.dir });
    report = `Diff:\n${stat}\n\nRepro: ${repro}\n\nTests:\n${summarise(result.results)}\n\nCodex said: ${tail(res.text, 800)}`;
    if (!result.ok) return { status: 'failed', note: `Tests failed; nothing pushed.\n\n${report}` };
  } finally {
    await rm(patchFile, { force: true }).catch(() => {});
  }

  if (cfg.dry) {
    return { status: 'shipped', dry: true, note: `[DRY RUN: OPS_CODER_DRY=1, nothing committed or pushed] Would commit "${commitMessage(task)}" to main.\n\n${report}\n\nPatch:\n${tail(diff.patch, 3500)}` };
  }
  return shipLive(task, { ...deps, report, areas, steps });
}

async function shipLive(task, { cfg, repo, report, areas, steps = [], log = console, deploy = {}, progress = async () => {}, checks = runChecks }) {
  const webOnly = areas.every((a) => a === 'web');
  const baseline = webOnly ? await (deploy.probe || (() => probePages(cfg)))() : null;
  let sha = await repo.commit(commitMessage(task));
  let pushed = await repo.push();
  if (!pushed.ok && pushed.behind) {
    if (!(await repo.rebase())) return { status: 'needs_human', note: `main moved and the fix no longer applies cleanly; nothing pushed.\n\n${report}` };
    if (steps.length) {
      const rebased = await checks(steps, { cfg, repoDir: repo.dir });
      report = `${report}\n\nAfter rebase:\n${summarise(rebased.results)}`;
      if (!rebased.ok) return { status: 'failed', note: `Tests failed after rebasing onto main; nothing pushed.\n\n${report}` };
    }
    pushed = await repo.push();
  }
  if (!pushed.ok) return { status: 'failed', note: `push failed (${pushed.error}); nothing shipped.\n\n${report}` };
  sha = pushed.sha;
  log.info?.(`[fix] ${task.key} pushed ${sha.slice(0, 7)}`);
  if (!webOnly) {
    const svc = areas.filter((a) => a !== 'web').join(', ');
    return { status: 'needs_human', commit: sha, note: `pushed ${sha}, needs Railway deploy (${svc}): ops-coder has no RAILWAY_TOKEN yet.${areas.includes('web') ? ' The web part auto-deploys via Vercel.' : ''}\n\n${report}` };
  }
  await progress(`pushed ${sha.slice(0, 7)}, waiting for Vercel`);
  const wait = deploy.waitForStatus || ((s) => waitForStatus(s, { cfg }));
  const state = await wait(sha);
  let why = null;
  if (state !== 'success') why = `Vercel deploy ${state}`;
  else {
    const h = await (deploy.health || ((b) => webHealth(b, { cfg })))(baseline);
    if (!h.ok) why = `site got worse: ${h.bad.join('; ')}`;
  }
  if (!why) return { status: 'shipped', commit: sha, note: `Shipped ${sha} to main; Vercel success; key pages healthy for ${cfg.webWindowMin} min.\n\n${report}` };
  if (state === 'timeout') return { status: 'needs_human', commit: sha, note: `pushed ${sha} but the Vercel status did not finish in ${Math.round(cfg.vercelTimeoutMs / 60000)} min; not reverting blind.\n\n${report}` };
  // Roll back: a revert commit on top of the latest main (never a force-push).
  const revertMsg = `ops-coder: revert ${sha.slice(0, 7)} (${why.slice(0, 80)}) (task ${task.key})`;
  let rp = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    await repo.git(['fetch', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main'], { auth: true });
    await repo.git(['checkout', '-q', '-f', '--detach', 'origin/main']);
    try {
      await repo.revert(sha, revertMsg);
    } catch (e) {
      await repo.git(['revert', '--abort']).catch(() => {});
      return { status: 'needs_human', commit: sha, note: `ROLLBACK NEEDED: ${why}; automatic revert failed (${String(e?.message || e).slice(0, 300)}). Revert ${sha} by hand.\n\n${report}` };
    }
    rp = await repo.push();
    if (rp.ok || !rp.behind) break;
  }
  if (!rp || !rp.ok) return { status: 'needs_human', commit: sha, note: `ROLLBACK NEEDED: ${why}; the revert push failed (${rp?.error || 'unknown'}). Revert ${sha} by hand.\n\n${report}` };
  const rstate = await wait(rp.sha);
  return { status: 'rolled_back', commit: sha, note: `${why}. Reverted with ${rp.sha} (Vercel ${rstate}).\n\n${report}` };
}
