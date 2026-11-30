// ops-coder: /api/health (no secrets) + a poll loop (OPS_CODER_POLL_MS, default 60 s). SCHEDULER=off = API only.
import http from 'node:http';
import { createPool, flagOn } from './db.js';
import { loadConfig } from './config.js';
import { createWorker } from './worker.js';
import { createCodexAuth } from './codex-auth.js';

export function createServer({ pool, worker, env = process.env }) {
  return http.createServer(async (req, res) => {
    const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    const p = new URL(req.url, 'http://x').pathname;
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

if (import.meta.url === `file://${process.argv[1]}`) {
  const env = process.env;
  const pool = createPool(env.DATABASE_URL);
  const worker = createWorker({ pool, env });
  createServer({ pool, worker, env }).listen(Number(env.PORT) || 8080, () => console.log(`[ops-coder] listening on ${env.PORT || 8080}, dry=${loadConfig(env).dry}`));
  if (String(env.SCHEDULER || '').toLowerCase() !== 'off') {
    const every = loadConfig(env).pollMs;
    const loop = () => worker.tick().catch((e) => console.error('[ops-coder] tick', e.message));
    setTimeout(loop, 5_000);
    setInterval(loop, every);
  }
  const stop = () => { console.log('[ops-coder] stopping'); process.exit(0); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
