// All settings come from env (read on every call, never at module load). Defaults are the safe ones: DRY unless
// OPS_CODER_DRY=0, p2/p3 only in the Codex night window, small diffs, few tasks a day.
const num = (v, d) => {
  if (v == null || String(v).trim() === '') return d;
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};
const on = (v) => ['1', 'true', 'yes'].includes(String(v ?? '').trim().toLowerCase());

export function loadConfig(env = process.env) {
  return {
    dry: String(env.OPS_CODER_DRY ?? '1').trim() !== '0',
    repo: env.GITHUB_REPO || 'Gahroot/Komendly',
    dataDir: env.OPS_CODER_DATA || '/data',
    model: env.CODEX_MODEL || 'gpt-6.2-sol',
    effort: env.CODEX_REASONING_EFFORT || 'high',
    sandbox: env.OPS_CODER_SANDBOX || 'workspace-write',
    codexTimeoutMs: num(env.CODEX_TIMEOUT_MS, 40 * 60_000),
    pollMs: num(env.OPS_CODER_POLL_MS, 60_000),
    maxTasksPerDay: num(env.OPS_CODER_MAX_TASKS_PER_DAY, 4),
    maxFiles: num(env.OPS_CODER_MAX_FILES, 15),
    maxLines: num(env.OPS_CODER_MAX_LINES, 400),
    maxRepairs: num(env.OPS_CODER_MAX_REPAIRS, 1),
    maxClaims: num(env.OPS_CODER_MAX_CLAIMS, 2),
    anytime: on(env.OPS_CODER_ANYTIME),
    nightStart: num(env.CODEX_NIGHT_START, 23),
    nightEnd: num(env.CODEX_NIGHT_END, 8),
    maxUsagePct: num(env.OPS_CODER_MAX_USAGE_PCT, 70),
    maxEngineQueue: num(env.OPS_CODER_MAX_ENGINE_QUEUE, 25),
    siteUrl: (env.SITE_URL || 'https://komendly.com').replace(/\/$/, ''),
    webPages: String(env.OPS_CODER_WEB_PAGES || '/,/pricing,/blog,/ads').split(',').map((s) => s.trim()).filter(Boolean),
    webWindowMin: num(env.OPS_CODER_WEB_WINDOW_MIN, 10),
    engineWindowMin: num(env.OPS_CODER_ENGINE_WINDOW_MIN, 15),
    vercelContext: env.GATE_STATUS_CONTEXT || 'Vercel',
    vercelTimeoutMs: num(env.OPS_CODER_VERCEL_TIMEOUT_MS, 30 * 60_000),
    railwayDeploy: Boolean(env.RAILWAY_TOKEN),
    blogEngineUrl: (env.BLOG_ENGINE_URL || '').replace(/\/$/, ''),
    gitName: env.GIT_AUTHOR_NAME || 'Komendly ops-coder',
    // GitHub noreply address of the repo owner, so Vercel attributes the push to a team member and deploys it.
    gitEmail: env.GIT_AUTHOR_EMAIL || '93417840+Gahroot@users.noreply.github.com',
    runUid: num(env.OPS_CODER_RUN_UID, 1000),
    runGid: num(env.OPS_CODER_RUN_GID, 1000),
  };
}

export const SEVERITY_RANK = { p1: 0, p2: 1, p3: 2 };
