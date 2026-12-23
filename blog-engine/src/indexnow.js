// IndexNow ping after a merge goes live (key file served at https://komendly.com/<key>.txt).
export const DEFAULT_KEY = '78c8478292a52ad65d0087edc113df99';
export const indexNowKey = (env = process.env) => env.INDEXNOW_KEY || DEFAULT_KEY;

export async function pingIndexNow(urls, { env = process.env, fetchImpl = globalThis.fetch, db } = {}) {
  const site = (env.SITE_URL || 'https://komendly.com').replace(/\/$/, '');
  const host = new URL(site).host;
  const key = indexNowKey(env);
  const res = await fetchImpl('https://api.indexnow.org/indexnow', {
    method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ host, key, keyLocation: `${site}/${key}.txt`, urlList: urls }), signal: AbortSignal.timeout(30_000)
  });
  void res?.body?.cancel?.().catch(() => {});
  if (db && urls.length) {
    const params = [];
    const tuples = urls.map((u) => {
      const o = params.length;
      params.push(u, res.status);
      return `($${o + 1},$${o + 2})`;
    });
    await db.query(`INSERT INTO indexnow_pings (url, status) VALUES ${tuples.join(',')}`, params);
  }
  return { status: res.status, ok: res.status >= 200 && res.status < 300 };
}

/** Waits until the URL serves 200 (Vercel production deploy finished), up to timeoutMs. */
export async function waitLive(url, { fetchImpl = globalThis.fetch, timeoutMs = 10 * 60_000, everyMs = 30_000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now() } = {}) {
  const start = now();
  for (;;) {
    try {
      const r = await fetchImpl(url, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(20_000) });
      void r?.body?.cancel?.().catch(() => {});
      if (r.status === 200) return true;
    } catch {}
    if (now() - start >= timeoutMs) return false;
    await sleep(everyMs);
  }
}
