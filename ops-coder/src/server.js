// ops-coder: /api/health (no secrets) + a poll loop (OPS_CODER_POLL_MS, default 60 s). SCHEDULER=off = API only.
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { createPool, flagOn } from './db.js';
import { loadConfig } from './config.js';
import { createWorker } from './worker.js';
import { createCodexAuth } from './codex-auth.js';

export function createServer({ pool, worker, env = process.env }) {
  return http.createServer(async (req, res) => {
    const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    let p;
    try { p = new URL(req.url || '/', 'http://x').pathname; } catch { return send(400, { error: 'bad_request' }); }
    if (p === '/api/health') return send(200, { ok: true });
    if (p === '/api/status') {
      const cfg = loadConfig(env);
      const out = { dry: cfg.dry, model: cfg.model, worker: { ...worker.state } };
      try { out.flag = await flagOn(pool); } catch (e) { out.flag = `error: ${e.message}`; }
      try { out.codexLogin = await createCodexAuth({ pool, env }).info(); } catch (e) { out.codexLogin = { error: String(e.message).slice(0, 120) }; }
      out.githubToken = Boolean(env.GITHUB_TOKEN);
      out.railwayToken = Boolean(env.RAILWAY_TOKEN);
      return send(200, out);
    }
    return send(404, { error: 'not_found' });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  const pool = createPool(env.DATABASE_URL);
  const worker = createWorker({ pool, env });
  const server = createServer({ pool, worker, env }).listen(Number(env.PORT) || 8080, () => console.log(`[ops-coder] listening on ${env.PORT || 8080}, dry=${loadConfig(env).dry}`));
  let bootTimer = null;
  let pollTimer = null;
  let activeTick = null;
  let stopping = false;
  if (String(env.SCHEDULER || '').toLowerCase() !== 'off') {
    const every = loadConfig(env).pollMs;
    const loop = () => {
      if (stopping || activeTick) return;
      activeTick = Promise.resolve(worker.tick())
        .catch((e) => console.error('[ops-coder] tick', e.message))
        .finally(() => { activeTick = null; });
    };
    bootTimer = setTimeout(loop, 5_000);
    pollTimer = setInterval(loop, every);
  }
  const stop = () => {
    if (stopping) return;
    stopping = true;
    console.log('[ops-coder] stopping');
    if (bootTimer) clearTimeout(bootTimer);
    if (pollTimer) clearInterval(pollTimer);
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    server.close(() => {
      Promise.resolve(activeTick)
        .catch(() => {})
        .then(() => pool.end())
        .catch(() => {})
        .finally(() => {
          clearTimeout(force);
          process.exit(0);
        });
    });
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
