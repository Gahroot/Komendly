// Komendly product facts. Non-price facts: knowledge/komendly.md. Prices/credits: parsed at runtime from
// src/lib/ads/billing-config.ts on GitHub main (live prices); the knowledge file's fallback list is used if that fails.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gh as defaultGh, githubConfigured, repoName } from './github.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const KNOWLEDGE_PATH = path.join(ROOT, 'knowledge/komendly.md');
export const BILLING_CONFIG = 'src/lib/ads/billing-config.ts';

function parseLines(text) {
  const plans = [], topups = [];
  for (const line of String(text).split('\n')) {
    const m = line.match(/^-\s+(plan|topup):\s*(.+)$/);
    if (!m) continue;
    const parts = m[2].split('|').map((p) => p.trim());
    const f = Object.fromEntries(parts.slice(1).map((p) => { const i = p.indexOf(':'); return [p.slice(0, i).trim(), p.slice(i + 1).trim()]; }));
    (m[1] === 'plan' ? plans : topups).push({ name: parts[0], price: Number(f.price), credits: Number(f.credits) });
  }
  return { plans, topups };
}

/** Parses ADS_PLANS / ADS_TOPUPS object literals from billing-config.ts. */
export function parseBillingConfig(ts) {
  const block = (name) => { const m = String(ts).match(new RegExp(`${name}[^=]*=\\s*\\[([\\s\\S]*?)\\n\\];?`)); return m ? m[1] : ''; };
  const objs = (src) => [...src.matchAll(/\{([^{}]*?(?:\[[^\]]*\][^{}]*?)?)\}/g)].map((m) => m[1]);
  const field = (o, k) => { const m = o.match(new RegExp(`\\b${k}:\\s*("([^"]*)"|'([^']*)'|(\\d+))`)); return m ? (m[4] ?? m[2] ?? m[3]) : null; };
  const plans = objs(block('ADS_PLANS')).map((o) => ({ name: field(o, 'name'), price: Number(field(o, 'priceCents')) / 100, credits: Number(field(o, 'monthlyCredits')) }))
    .filter((p) => p.name && Number.isFinite(p.price) && p.credits);
  const topups = objs(block('ADS_TOPUPS')).map((o) => ({ name: field(o, 'name'), price: Number(field(o, 'priceCents')) / 100, credits: Number(field(o, 'credits')) }))
    .filter((p) => p.name && Number.isFinite(p.price) && p.credits);
  return { plans, topups };
}

const priceLines = ({ plans, topups }) => ['## Prices (live, from billing-config.ts on main; monthly USD)',
  ...plans.map((p) => `- plan: ${p.name} | price: ${p.price} | credits: ${p.credits}`),
  ...topups.map((t) => `- topup: ${t.name} | price: ${t.price} | credits: ${t.credits}`)].join('\n');

/** Growth Autopilot's sale switch (`export const AUTOPILOT_ON_SALE: boolean = false ...` in billing-config.ts); null = not found. */
export function parseAutopilotOnSale(ts) {
  const m = String(ts).match(/export const AUTOPILOT_ON_SALE\b[^=]*=\s*(true|false)\b/);
  return m ? m[1] === 'true' : null;
}

/** The paused-plan name as billing-config.ts spells it. */
export const AUTOPILOT_PLAN_NAME = 'Growth Autopilot';

/**
 * Builds the knowledge object; `prices` from billing-config (null = use the file's fallback list). `autopilotOnSale`
 * from billing-config (null = the file's "autopilot_on_sale" line). While Growth Autopilot is paused (1 Dec 2026) the
 * "[autopilot-on]" lines and its price are left out (so $297 fails the price lint) and the "[autopilot-off]" lines kept.
 */
export function buildKnowledge(fileText, prices = null, autopilotOnSale = null) {
  const fileSwitch = String(fileText).match(/^-\s+autopilot_on_sale:\s*(true|false)\s*$/m);
  const onSale = autopilotOnSale ?? (fileSwitch ? fileSwitch[1] === 'true' : false);
  const nonPrice = String(fileText).split(/\n## Fallback prices/)[0].trim().split('\n')
    .filter((l) => !(onSale ? /\[autopilot-off\]/ : /\[autopilot-on\]/).test(l))
    .map((l) => l.replace(/\[autopilot-(on|off)\]\s*/, '')).join('\n');
  const raw = prices && prices.plans.length ? prices : parseLines(fileText);
  const p = { plans: onSale ? raw.plans : raw.plans.filter((x) => x.name !== AUTOPILOT_PLAN_NAME), topups: raw.topups };
  return { text: `${nonPrice}\n\n${priceLines(p)}`, plans: p.plans, topups: p.topups, source: prices && prices.plans.length ? 'billing-config.ts (main)' : 'fallback', trial: { staticAds: 10, animatedAds: 1 }, guaranteeDays: 30, autopilotOnSale: onSale };
}

export function loadKnowledge(file = KNOWLEDGE_PATH) { return buildKnowledge(readFileSync(file, 'utf8')); }

/** Runtime facts: billing-config.ts from GitHub main (via contents API), else fallback. */
export async function runtimeKnowledge(env = process.env, ghImpl = defaultGh) {
  const file = readFileSync(KNOWLEDGE_PATH, 'utf8');
  if (!githubConfigured(env)) return buildKnowledge(file);
  try {
    const f = await ghImpl('GET', `/repos/${repoName(env)}/contents/${BILLING_CONFIG}?ref=main`, null, env);
    const ts = Buffer.from(f.content || '', 'base64').toString('utf8');
    return buildKnowledge(file, parseBillingConfig(ts), parseAutopilotOnSale(ts));
  } catch { return buildKnowledge(file); }
}

export function allowedNumbers(k) {
  const s = new Set(['10', '1', '30', '5', '3', '4', '9', '16', '0']);
  for (const p of [...k.plans, ...k.topups]) { s.add(String(p.price)); s.add(String(p.credits)); }
  return s;
}
export const allowedPrices = (k) => new Set([...k.plans, ...k.topups].map((p) => String(p.price)).concat(['0']));
