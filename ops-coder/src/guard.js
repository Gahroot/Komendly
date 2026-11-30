// Guardrails on Codex's diff. Anything here -> the task goes to 'needs_human' (nothing is pushed).
import { secretValues } from './exec.js';

export const FORBIDDEN_PATHS = [
  [/^prisma\//, 'prisma/ (schema changes and db push are founder-only)'],
  [/^src\/lib\/agent-keys\/policy\.ts$/, 'src/lib/agent-keys/policy.ts (published CLI versions depend on it)'],
  [/^src\/lib\/ads\/billing-config\.ts$/, 'billing prices'],
  [/stripe/i, 'Stripe code'],
  [/coupon|promo/i, 'coupons/promotions'],
  [/^src\/lib\/ads\/credits\.ts$/, 'the ads credits ledger'],
  [/^src\/lib\/ads\/outbound\/policy\.ts$/, 'email sending caps'],
  [/^src\/lib\/ops\/control\/emergency\.ts$/, 'the kill switch'],
  [/^src\/middleware\.ts$/, 'auth middleware'],
  [/(^|\/)package(-lock)?\.json$/, 'dependencies'],
  [/(^|\/)\.env/, 'env files'],
  [/^\.github\//, 'GitHub workflows'],
  [/^ops-coder\//, 'ops-coder itself'],
  [/(^|\/)railway\.json$|^vercel\.json$|^next\.config\.ts$/, 'deploy config'],
];

export const FORBIDDEN_CONTENT = [
  [/prisma\s+(db\s+push|migrate)|--accept-data-loss/i, 'prisma db push / migrations'],
  [/stripe\s*\.\s*(prices|coupons|promotionCodes|products|plans)\b/i, 'Stripe prices/coupons/products'],
  [/\b(DAILY_CAP|dailyCap|SEND_?CAP|MAX_SENDS|sendLimit|warmupLimit)\b/, 'email sending caps'],
  [/push\b.*(--force|\s-f\b)/, 'force push'],
];

export const isTestPath = (p) => /(^|\/)(__tests__|test)\/.*\.test\.(t|j)sx?$|\.test\.(t|j)sx?$/.test(p);

/** { file -> changed lines ('+x' / '-x') } from a unified diff. */
export function changedLines(patch) {
  const out = {};
  let cur = null;
  for (const line of String(patch).split('\n')) {
    const m = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
    if (m) { cur = m[2]; out[cur] = []; continue; }
    if (!cur || line.startsWith('+++') || line.startsWith('---')) continue;
    if ((line.startsWith('+') || line.startsWith('-')) && !line.startsWith('+++')) out[cur].push(line);
  }
  return out;
}

/** -> { ok, empty, reasons[], lines, files } */
export function checkDiff({ files, patch }, cfg, env = process.env) {
  const reasons = [];
  if (!files.length) return { ok: false, empty: true, reasons: ['Codex changed nothing'], lines: 0, files: 0 };
  const lines = files.reduce((n, f) => n + f.add + f.del, 0);
  if (files.length > cfg.maxFiles) reasons.push(`${files.length} files changed (cap ${cfg.maxFiles})`);
  if (lines > cfg.maxLines) reasons.push(`${lines} lines changed (cap ${cfg.maxLines})`);
  const byFile = changedLines(patch);
  for (const f of files) {
    for (const [re, why] of FORBIDDEN_PATHS) if (re.test(f.path)) reasons.push(`${f.path}: ${why} is off-limits`);
    if (f.binary) reasons.push(`${f.path}: binary change`);
    if (/(^|\/)Dockerfile$/.test(f.path)) {
      const bad = (byFile[f.path] || []).filter((l) => !/^\+COPY\s+\S+\s+\S+\s*$/.test(l));
      if (bad.length) reasons.push(`${f.path}: only added COPY lines are allowed in Dockerfiles`);
    }
  }
  for (const [file, ls] of Object.entries(byFile)) {
    for (const [re, why] of FORBIDDEN_CONTENT) if (ls.some((l) => re.test(l))) reasons.push(`${file}: touches ${why}`);
  }
  const text = String(patch);
  if (secretValues(env).some((v) => text.includes(v))) reasons.push('the diff contains a secret value from the service env');
  return { ok: reasons.length === 0, empty: false, reasons: [...new Set(reasons)], lines, files: files.length };
}
