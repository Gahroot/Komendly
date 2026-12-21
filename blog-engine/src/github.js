// GitHub REST (fetch) + git CLI helpers. The token is only ever passed via env/URL to git, never logged.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const CONTENT_DIR = 'content/blog';
export const IMAGE_DIR = 'public/blog';

export const repoName = (env = process.env) => env.GITHUB_REPO || 'Gahroot/Komendly';
export const githubConfigured = (env = process.env) => Boolean(env.GITHUB_TOKEN);

export async function gh(method, route, body, env = process.env) {
  const res = await fetch(`https://api.github.com${route}`, {
    method,
    headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'komendly-blog-engine', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60_000)
  });
  if (res.status === 204) return null;
  const text = await res.text();
  if (!res.ok) throw Object.assign(new Error(`GitHub ${method} ${route} -> ${res.status}: ${text.slice(0, 300)}`), { status: res.status });
  return text ? JSON.parse(text) : null;
}

/** Light check for /api/admin/status: can the token read the repo? Never returns the token. */
export async function githubStatus(env = process.env, ghImpl = gh) {
  if (!githubConfigured(env)) return { configured: false };
  try {
    const r = await ghImpl('GET', `/repos/${repoName(env)}`, null, env);
    return { configured: true, ok: true, repo: r.full_name, defaultBranch: r.default_branch, push: r.permissions ? Boolean(r.permissions.push) : null };
  } catch (e) { return { configured: true, ok: false, error: String(e.message).slice(0, 200) }; }
}

const scrub = (s, env) => String(s).split(env.GITHUB_TOKEN || '\u0000').join('***');

export async function git(cwd, args, env = process.env) {
  try {
    const { stdout } = await run('git', args, { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, maxBuffer: 20 * 1024 * 1024 });
    return stdout.trim();
  } catch (e) {
    throw new Error(`git ${args[0]} failed: ${scrub(e.stderr || e.message, env).slice(0, 500)}`);
  }
}

/** Shallow, sparse (content/blog only) clone into a temp dir; calls fn(dir); always cleans up. */
export async function withCheckout(fn, { branch, env = process.env } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'kblog-'));
  try {
    const url = `https://x-access-token:${env.GITHUB_TOKEN}@github.com/${repoName(env)}.git`;
    await git(tmpdir(), ['clone', '--depth', '5', '--filter=blob:none', '--sparse', ...(branch ? ['--branch', branch] : []), url, dir], env);
    await git(dir, ['sparse-checkout', 'set', '--no-cone', `/${CONTENT_DIR}/`, `/${IMAGE_DIR}/`, '/src/lib/ads/billing-config.ts'], env);
    await git(dir, ['config', 'user.name', env.GIT_AUTHOR_NAME || 'Komendly blog engine']);
    await git(dir, ['config', 'user.email', env.GIT_AUTHOR_EMAIL || 'blog-engine@komendly.com']);
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export const headSha = (dir) => git(dir, ['rev-parse', 'HEAD']);

/** Commits post files and their hero images (content/blog + public/blog) and pushes. */
export async function commitAndPush(dir, branch, message, env = process.env) {
  const paths = [CONTENT_DIR, ...(existsSync(path.join(dir, IMAGE_DIR)) ? [IMAGE_DIR] : [])];
  await git(dir, ['add', '-A', ...paths], env);
  const status = await git(dir, ['status', '--porcelain', ...paths]);
  if (!status) return false;
  await git(dir, ['commit', '-m', message], env);
  await git(dir, ['push', 'origin', `HEAD:refs/heads/${branch}`], env);
  return true;
}

/** Opens or updates (comments on) a GitHub issue with the given label + exact title. */
export async function upsertIssue({ title, body, label, assignees }, env = process.env) {
  const repo = repoName(env);
  try { await gh('POST', `/repos/${repo}/labels`, { name: label, color: label === 'engine-alert' || label === 'needs-review' ? 'd73a4a' : '0e8a16' }, env); } catch {}
  const open = await gh('GET', `/repos/${repo}/issues?state=open&labels=${encodeURIComponent(label)}&per_page=100`, null, env);
  const existing = open.find((i) => i.title === title && !i.pull_request);
  if (existing) {
    await gh('POST', `/repos/${repo}/issues/${existing.number}/comments`, { body }, env);
    return existing.html_url;
  }
  const created = await gh('POST', `/repos/${repo}/issues`, { title, body, labels: [label], ...(assignees ? { assignees } : {}) }, env);
  return created.html_url;
}

/** Filenames of all post files on main (single directory listing API call). */
export async function listMainPostNames(env = process.env, ghImpl = gh) {
  const repo = repoName(env);
  const files = await ghImpl('GET', `/repos/${repo}/contents/${CONTENT_DIR}?ref=main`, null, env);
  return (Array.isArray(files) ? files : []).filter((f) => /\.mdx?$/.test(f.name)).map((f) => f.name);
}

/** All post files on main: [{ name, path, text }] */
export async function listMainPosts(env = process.env, ghImpl = gh, concurrency = 6) {
  const repo = repoName(env);
  const names = await listMainPostNames(env, ghImpl);
  if (!names.length) return [];
  const out = new Array(names.length);
  const limit = Math.max(1, Math.min(concurrency, names.length));
  let next = 0;
  let failed = false;
  async function worker() {
    while (!failed && next < names.length) {
      const i = next++;
      const name = names[i];
      try {
        const file = await ghImpl('GET', `/repos/${repo}/contents/${CONTENT_DIR}/${encodeURIComponent(name)}?ref=main`, null, env);
        out[i] = { name, path: `${CONTENT_DIR}/${name}`, text: Buffer.from(file.content || '', 'base64').toString('utf8') };
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  }
  await Promise.all(Array.from({ length: limit }, worker));
  return out;
}
