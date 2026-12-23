// After a push: wait for the commit's Vercel status (web) and check the site did not get worse.
import { scrub } from './exec.js';

export async function gh(method, route, body, env = process.env, fetchImpl = fetch) {
  const res = await fetchImpl(`https://api.github.com${route}`, {
    method,
    headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'komendly-ops-coder', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(scrub(`GitHub ${method} ${route} -> ${res.status}: ${text.slice(0, 300)}`));
  return text ? JSON.parse(text) : null;
}

/** 'success' | 'failure' | 'error' | 'timeout' for the commit's status with the given context. */
export async function waitForStatus(sha, { cfg, env = process.env, getStatus, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now, pollMs = 30_000 }) {
  const get = getStatus || (async () => {
    const s = await gh('GET', `/repos/${cfg.repo}/commits/${sha}/status`, null, env);
    const hit = (s.statuses || []).find((x) => x.context === cfg.vercelContext);
    return hit ? hit.state : 'pending';
  });
  const end = now() + cfg.vercelTimeoutMs;
  while (now() < end) {
    let state = 'pending';
    try { state = await get(); } catch {}
    if (state === 'success' || state === 'failure' || state === 'error') return state;
    await sleep(pollMs);
  }
  return 'timeout';
}

/** { url: status } for the key pages (status 0 = network error). */
export async function probePages(cfg, fetchImpl = fetch) {
  const entries = await Promise.all(
    cfg.webPages.map(async (p) => {
      const url = cfg.siteUrl + p;
      try {
        const r = await fetchImpl(url, { redirect: 'follow', headers: { 'user-agent': 'komendly-ops-coder/1 healthcheck', 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(30_000) });
        void r?.body?.cancel?.().catch(() => {});
        return [p, r.status];
      } catch {
        return [p, 0];
      }
    }),
  );
  return Object.fromEntries(entries);
}

/** Pages that were healthy at baseline but are not now (a page already broken before the push is not our regression). */
export function regressions(baseline, after) {
  return Object.keys(after).filter((p) => (baseline[p] ?? 200) < 400 && baseline[p] !== 0 && !(after[p] >= 200 && after[p] < 400));
}

/**
 * Web health after deploy: probe the pages `rounds` times over the window. Worse = a page that was OK at baseline
 * fails on 2+ probes (one blip is tolerated).
 */
export async function webHealth(baseline, { cfg, probe = () => probePages(cfg), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), rounds = 4 }) {
  const fails = {};
  const gap = Math.max(1, Math.round((cfg.webWindowMin * 60_000) / rounds));
  for (let i = 0; i < rounds; i++) {
    const after = await probe();
    for (const p of regressions(baseline, after)) fails[p] = (fails[p] || 0) + 1;
    if (i < rounds - 1) await sleep(gap);
  }
  const bad = Object.entries(fails).filter(([, n]) => n >= 2).map(([p, n]) => `${p} failed ${n}/${rounds} probes`);
  return { ok: bad.length === 0, bad };
}
