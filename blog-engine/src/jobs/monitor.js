// Daily: GSC page+query stats, URL inspection of published posts, Bing query stats, sitemap check. No Codex.
import { gscConfigured, searchAnalytics, inspectUrl, bingQueryStats } from '../gsc.js';

const isoDay = (d) => d.toISOString().slice(0, 10);

/** Hook: signups by UTM (utm_source=blog, utm_campaign=<slug>) from the Komendly app is NOT connected (owner's choice). */
export async function signupsByCampaign() { return null; }

const CHUNK_ROWS = 200;

async function upsertGscRows(db, rows) {
  const deduped = new Map();
  for (const r of rows) {
    const [day, page, query] = r.keys;
    deduped.set(`${day}\0${page}\0${query}`, [day, page, query, r.clicks, r.impressions, r.ctr, r.position]);
  }
  const vals = [...deduped.values()];
  for (let i = 0; i < vals.length; i += CHUNK_ROWS) {
    const slice = vals.slice(i, i + CHUNK_ROWS);
    const params = [];
    const tuples = slice.map((row) => {
      const o = params.length;
      params.push(...row);
      return `($${o + 1},'gsc',$${o + 2},$${o + 3},$${o + 4},$${o + 5},$${o + 6},$${o + 7})`;
    });
    await db.query(
      `INSERT INTO metrics_daily (day, provider, page, query, clicks, impressions, ctr, position) VALUES ${tuples.join(',')}
       ON CONFLICT (day, provider, page, query) DO UPDATE SET clicks = EXCLUDED.clicks, impressions = EXCLUDED.impressions, ctr = EXCLUDED.ctr, position = EXCLUDED.position`,
      params,
    );
  }
}

async function upsertBingRows(db, rows) {
  const deduped = new Map();
  for (const r of rows) {
    deduped.set(`${r.day}\0${r.query}`, [r.day, r.query, r.clicks, r.impressions, r.position]);
  }
  const vals = [...deduped.values()];
  for (let i = 0; i < vals.length; i += CHUNK_ROWS) {
    const slice = vals.slice(i, i + CHUNK_ROWS);
    const params = [];
    const tuples = slice.map((row) => {
      const o = params.length;
      params.push(...row);
      return `($${o + 1},'bing','',$${o + 2},$${o + 3},$${o + 4},$${o + 5})`;
    });
    await db.query(
      `INSERT INTO metrics_daily (day, provider, page, query, clicks, impressions, position) VALUES ${tuples.join(',')}
       ON CONFLICT (day, provider, page, query) DO UPDATE SET clicks = EXCLUDED.clicks, impressions = EXCLUDED.impressions, position = EXCLUDED.position`,
      params,
    );
  }
}

export async function run({ db, env = process.env, log = console, fetchImpl = globalThis.fetch, deps = {} }) {
  const d = { searchAnalytics, inspectUrl, bingQueryStats, signups: signupsByCampaign, ...deps };
  const notes = {};
  const site = (env.SITE_URL || 'https://komendly.com').replace(/\/$/, '');
  if (gscConfigured(env)) {
    try {
      const end = new Date(Date.now() - 2 * 86400e3), start = new Date(Date.now() - 9 * 86400e3);
      const rows = await d.searchAnalytics({ startDate: isoDay(start), endDate: isoDay(end) }, env);
      await upsertGscRows(db, rows);
      notes.gsc = `${rows.length} rows`;
      const posts = (await db.query("SELECT slug FROM posts WHERE status = 'published' ORDER BY slug")).rows;
      let cursor = 0;
      const workers = Array.from({ length: Math.min(5, posts.length) }, async () => {
        while (cursor < posts.length) {
          const p = posts[cursor++];
          try { await db.query('UPDATE posts SET index_status = $2 WHERE slug = $1', [p.slug, await d.inspectUrl(`${site}/blog/${p.slug}`, env)]); }
          catch (e) { log.error('[monitor] inspect', p.slug, e.message); }
        }
      });
      await Promise.all(workers);
      notes.inspected = posts.length;
    } catch (e) { log.error('[monitor] gsc', e.message.slice(0, 200)); notes.gsc = `error: ${e.message.slice(0, 200)}`; }
  } else notes.gsc = 'skipped: GSC_SERVICE_ACCOUNT_JSON not set';
  if (env.BING_API_KEY) {
    try {
      const rows = await d.bingQueryStats(env);
      await upsertBingRows(db, rows);
      notes.bing = `${rows.length} rows`;
    } catch (e) { log.error('[monitor] bing', e.message); notes.bing = `error: ${e.message}`; }
  } else notes.bing = 'skipped: BING_API_KEY not set';
  try {
    const res = await fetchImpl(`${site}/sitemap.xml`, { signal: AbortSignal.timeout(20_000) });
    let text = '';
    if (res.ok) text = await res.text();
    else void res.body?.cancel?.().catch(() => {});
    const urls = (text.match(/<loc>/g) || []).length;
    const blog = (text.match(/<loc>[^<]*\/blog\/[^<]+<\/loc>/g) || []).length;
    await db.query('INSERT INTO checks (day, name, ok, detail) VALUES (CURRENT_DATE, $1, $2, $3)', ['sitemap', res.ok && urls > 0, `${res.status}, ${urls} urls, ${blog} blog`]);
    notes.sitemap = `${res.status}, ${urls} urls, ${blog} blog`;
  } catch (e) {
    await db.query('INSERT INTO checks (day, name, ok, detail) VALUES (CURRENT_DATE, $1, false, $2)', ['sitemap', e.message]);
    notes.sitemap = `error: ${e.message}`;
  }
  const s = await d.signups(env);
  notes.signups = s ?? 'hook not connected';
  return notes;
}
