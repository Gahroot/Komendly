// Experiment arms (KlyArm): seeding, Thompson-sampling assignment, stats from lead outcomes, champions/retirement.
// Reward ladder (per contacted lead, in [0,1]): click 0.1 < positive reply 0.3 < signup 0.6 < paid 1.0 (+revenue).
import type { Prisma } from "@prisma/client";
import { AD_GOALS, AWARENESS_LEVELS } from "../../src/lib/ads/contracts";
import { checkVariant, EMAIL_FORMATS, GIFT_TIMINGS, NOLAN_COPY, NOLAN_SIGNOFF, SEED_COPY, type CopyDimension, type GiftTiming, type SeedCopy } from "../../src/lib/ads/outbound/copy";
import type { Db } from "./db";
import { partnerSeedArms, syncPartnerArms } from "./partner-segments";
import { decide } from "./settings";
import { LANDING_DIMENSION, LANDING_KEYS, isLandingKey, landingArmFor } from "../../src/lib/kly/landing-experiment";
import { activeNiches, METROS, NICHES, ONLINE_CITY, ONLINE_NICHES, type Audience } from "./targets";

export const DIMENSIONS = ["subject", "body", "opener_style", "followup", "format", "ad_angle", "segment", "gift_timing"] as const;
export type Dimension = (typeof DIMENSIONS)[number];
/**
 * Fixed-split experiments (NOT bandit dimensions: never sampled, promoted or retired by the stats). "landing" = the gift
 * page variant (docs/exec/experiments/kly-one-tap-claim.md), assigned 50/50 by lead id at the first send.
 */
export const EXPERIMENT_DIMENSIONS = [LANDING_DIMENSION] as const;
export type ExperimentDimension = (typeof EXPERIMENT_DIMENSIONS)[number];
export const MAX_ACTIVE = 5;
export const MAX_ACTIVE_SEGMENTS = 200;
export const MIN_SAMPLES = 50;
export const MIN_ACTIVE = 2;

export interface ArmStats {
  id: string;
  dimension: string;
  key: string;
  status: string;
  sends: number;
  clicks: number;
  positiveReplies: number;
  signups: number;
  paid: number;
  revenueCents: number;
}

/** Outcome of one contacted lead as a reward in [0,1]. */
export function leadReward(o: { clicked: boolean; positive: boolean; signedUp: boolean; paid: boolean; revenueCents: number }): number {
  if (o.paid) return Math.min(1, 0.85 + Math.min(o.revenueCents, 50_000) / 50_000 * 0.15);
  if (o.signedUp) return 0.6;
  if (o.positive) return 0.3;
  if (o.clicked) return 0.1;
  return 0;
}

/** Beta posterior from aggregate counts (each outcome counted at its highest rung). */
export function posterior(a: Pick<ArmStats, "sends" | "clicks" | "positiveReplies" | "signups" | "paid" | "revenueCents">): { alpha: number; beta: number } {
  const n = Math.max(0, a.sends);
  const paid = Math.min(a.paid, n);
  const signups = Math.min(Math.max(0, a.signups - paid), n - paid);
  const positive = Math.min(Math.max(0, a.positiveReplies - a.signups), n - paid - signups);
  const clicks = Math.min(Math.max(0, a.clicks - positive - signups - paid), n - paid - signups - positive);
  const revBonus = paid > 0 ? Math.min(paid * 0.15, (a.revenueCents / 50_000) * 0.15) : 0;
  const s = Math.min(n, paid * 0.85 + revBonus + signups * 0.6 + positive * 0.3 + clicks * 0.1);
  return { alpha: 1 + s, beta: 1 + n - s };
}

export function posteriorMean(a: Parameters<typeof posterior>[0]): number {
  const p = posterior(a);
  return p.alpha / (p.alpha + p.beta);
}

export type Rng = () => number;

/** Seeded deterministic RNG (mulberry32). */
export function seededRng(seed: number): Rng {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(rng: Rng): number {
  const u = Math.max(rng(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

/** Marsaglia-Tsang gamma sampler (shape >= 1 here since alpha, beta >= 1). */
function gamma(shape: number, rng: Rng): number {
  if (shape < 1) return gamma(shape + 1, rng) * Math.pow(Math.max(rng(), 1e-12), 1 / shape);
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number;
    let v: number;
    do {
      x = normal(rng);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rng();
    if (u < 1 - 0.0331 * x ** 4 || Math.log(Math.max(u, 1e-12)) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

export function sampleBeta(alpha: number, beta: number, rng: Rng): number {
  const x = gamma(alpha, rng);
  const y = gamma(beta, rng);
  return x / (x + y);
}

/** Thompson sampling with `explorationPct`% uniform exploration. Arms must be non-retired. */
export function pickArm<T extends Parameters<typeof posterior>[0] & { id: string }>(arms: readonly T[], rng: Rng, explorationPct: number): T | null {
  if (arms.length === 0) return null;
  const sorted = [...arms].sort((a, b) => a.id.localeCompare(b.id));
  if (rng() * 100 < explorationPct) return sorted[Math.floor(rng() * sorted.length)] ?? null;
  let best: T | null = null;
  let bestV = -1;
  for (const a of sorted) {
    const p = posterior(a);
    const v = sampleBeta(p.alpha, p.beta, rng);
    if (v > bestV) {
      bestV = v;
      best = a;
    }
  }
  return best;
}

export interface Verdicts {
  champion: string | null;
  retire: string[];
}

/** One-sided 95%. */
const RETIRE_Z = 1.645;

/**
 * Champion = best mean with >= MIN_SAMPLES; retire arms clearly worse than it. "Clearly" counts the uncertainty of BOTH arms:
 * the flat prior gives an arm with ~50 sends and no clicks a mean near 2%, so comparing against the champion's mean alone let
 * untested arms retire proven ones (partner copy with 34 clicks + 2 sign-ups lost to arms with 0-1 clicks, Dec 2026).
 */
export function judgeArms(arms: readonly ArmStats[], minSamples = MIN_SAMPLES): Verdicts {
  const live = arms.filter((a) => a.status !== "retired");
  const mature = live.filter((a) => a.sends >= minSamples).sort((a, b) => posteriorMean(b) - posteriorMean(a) || a.id.localeCompare(b.id));
  const champ = mature[0];
  if (!champ) return { champion: null, retire: [] };
  const est = (a: ArmStats): { mean: number; var: number } => {
    const p = posterior(a);
    const n = p.alpha + p.beta;
    const mean = p.alpha / n;
    return { mean, var: (mean * (1 - mean)) / (n + 1) };
  };
  const c = est(champ);
  const retire: string[] = [];
  let remaining = live.length;
  for (const a of mature.slice(1).reverse()) {
    if (remaining <= MIN_ACTIVE) break;
    const e = est(a);
    if (c.mean - e.mean > RETIRE_Z * Math.sqrt(c.var + e.var)) {
      retire.push(a.id);
      remaining--;
    }
  }
  return { champion: champ.id, retire };
}

const COPY_DIMENSIONS: ReadonlySet<string> = new Set(["subject", "body", "followup"]);

/**
 * Copy arms only compete inside their own audience. Agency partner copy has years of clicks from agencies; judged against it,
 * the 17 Dec store copy was retired after ~160 sends (18 Dec 14:17 UTC) and every store lead then got agency wording.
 * The champion stays the dimension-wide best (unchanged); retirements are decided per audience, and each audience keeps MIN_ACTIVE live arms.
 */
export function judgeArmsByAudience(arms: ReadonlyArray<ArmStats & { content?: unknown }>, dim: string, minSamples = MIN_SAMPLES): Verdicts {
  if (!COPY_DIMENSIONS.has(dim)) return judgeArms(arms, minSamples);
  const groups = new Map<string, Array<ArmStats & { content?: unknown }>>();
  for (const a of arms) {
    const k = armAudience(a.content);
    const g = groups.get(k);
    if (g) g.push(a);
    else groups.set(k, [a]);
  }
  return { champion: judgeArms(arms, minSamples).champion, retire: [...groups.values()].flatMap((g) => judgeArms(g, minSamples).retire) };
}

// ---------------------------------------------------------------------------
// Seeds

/** @deprecated kept for older imports; the catalog lives in ./targets. */
export const SEED_NICHES = NICHES.map((n) => n.niche);
export const SEED_CITIES = METROS;

/**
 * Nov 29 rewrite ($100M Leads, cold outreach: personalize, big fast value, one ask; audit in
 * docs/audit/cold-email-rewrite-2026-11-29.md). Each body opens with a callout (the lead's trade or city), then the
 * concrete outcome (free ads from their website), then one easy ask. Timing "any": true whether the ad is pre-made or drawn when they open {link}. These run NEXT TO
 * the q-* arms (kept live as the control), so the governor's no-positive window keeps counting from the q-* arms.
 */
export const NOV29_COPY: SeedCopy[] = [
  // Callout (trade + city), then the concrete outcome (ads from their own site, first 10 free), then one easy ask.
  { dimension: "body", key: "n29-found-you", timing: "any", template: ["I found {business} while looking up {niche} in {city}.", "", "I'm Nolan from Komendly. You get Facebook ads made from your own website, ready for you to post. Open this to see yours:", "", "{link}", "", "Your first 10 ads are free. No card needed.", "", "Want all 10? Reply yes.", "", NOLAN_SIGNOFF].join("\n") },
  { dimension: "body", key: "n29-city-ad", timing: "any", template: ["For {niche} in {city}: Facebook ads made from the {business} website.", "", "{link}", "", "I'm Nolan from Komendly. You get ads you can post on Facebook today. Your first 10 are free. No card needed.", "", "Reply with the one job you want more of. I'll aim your next ads at it.", "", NOLAN_SIGNOFF].join("\n") },
  { dimension: "body", key: "n29-facebook-q", timing: "any", template: ["Do people in {city} see {business} on Facebook?", "", "I'm Nolan from Komendly. We make Facebook ads for {niche} from their own website. Open this to see yours:", "", "{link}", "", "You get ads ready to post. Your first 10 are free. No card needed.", "", "Want them? Reply yes.", "", NOLAN_SIGNOFF].join("\n") },
  { dimension: "subject", key: "n29-trade-city", timing: "any", template: "for {niche} in {city}" },
];

export interface SeedArm {
  dimension: Dimension | ExperimentDimension;
  key: string;
  content: Record<string, unknown>;
}

export function seedArms(): SeedArm[] {
  const out: SeedArm[] = [
    ...[...SEED_COPY, ...NOV29_COPY].filter((c) => !c.retired).map((c) => ({ dimension: c.dimension as Dimension, key: c.key, content: { template: c.template, ...(c.audience ? { audience: c.audience } : {}), timing: c.timing } })),
    // Gift made before the email (ad in the email) vs drawn live when the prospect opens the link (no AI spend on
    // the ~98% who never click, so volume isn't capped by the Codex plan).
    { dimension: "gift_timing", key: "prebuilt", content: { timing: "prebuilt" } },
    { dimension: "gift_timing", key: "on-click", content: { timing: "on-click" } },
    { dimension: "format", key: "html-ozzy", content: { format: "html" } },
    { dimension: "format", key: "plain", content: { format: "plain" } },
    { dimension: "ad_angle", key: "auto", content: { goal: "auto", awarenessMix: { problem_aware: 1 } } },
    { dimension: "ad_angle", key: "leads-problem", content: { goal: "leads", awarenessMix: { problem_aware: 1 } } },
    { dimension: "ad_angle", key: "leads-solution", content: { goal: "leads", awarenessMix: { solution_aware: 1 } } },
    { dimension: "ad_angle", key: "traffic-product", content: { goal: "traffic", awarenessMix: { product_aware: 1 } } },
    ...LANDING_KEYS.map((k) => ({ dimension: LANDING_DIMENSION, key: k, content: { variant: k } })),
  ];
  for (const n of NICHES) out.push({ dimension: "segment", key: n.niche, content: { niche: n.niche, cities: METROS, audience: n.audience, tier: n.tier } });
  for (const n of ONLINE_NICHES) out.push({ dimension: "segment", key: n.niche, content: { niche: n.niche, cities: [ONLINE_CITY], audience: n.audience, tier: n.tier } });
  return out;
}

const NICHE_RE = /^[a-z][a-z ]{1,29}$/;
const CITY_RE = /^[A-Za-z .'-]{2,40}, [A-Z]{2}$/;

/** Validate an arm's content for its dimension (seeds, strategist, manual). Returns an error or null. */
export function checkArmContent(dim: string, content: unknown): string | null {
  const c = (content ?? {}) as Record<string, unknown>;
  if (dim === "subject" || dim === "body" || dim === "followup") {
    if (c.timing !== undefined && c.timing !== "any" && !(GIFT_TIMINGS as readonly unknown[]).includes(c.timing)) return "bad timing";
    return typeof c.template === "string" ? checkVariant(dim as CopyDimension, c.template) : "template missing";
  }
  if (dim === "gift_timing") return (GIFT_TIMINGS as readonly unknown[]).includes(c.timing) ? null : "timing must be prebuilt|on-click";
  if (dim === LANDING_DIMENSION) return isLandingKey(c.variant) ? null : "landing variant must be control|one-tap";
  if (dim === "opener_style") return "opener_style is retired (AI openers read robotic)";
  if (dim === "format") return (EMAIL_FORMATS as readonly unknown[]).includes(c.format) ? null : "format must be html|plain";
  if (dim === "ad_angle") {
    if (!(AD_GOALS as readonly unknown[]).includes(c.goal)) return "bad goal";
    const mix = c.awarenessMix as Record<string, unknown> | undefined;
    if (!mix || typeof mix !== "object" || Object.keys(mix).length === 0) return "awarenessMix missing";
    for (const [k, v] of Object.entries(mix)) if (!(AWARENESS_LEVELS as readonly string[]).includes(k) || typeof v !== "number" || v <= 0) return "bad awarenessMix";
    return null;
  }
  if (dim === "segment") {
    // Niche-level: { niche, cities[], audience }. The old per-city shape ({ niche, city }) is retired in ensureSeeds.
    if (typeof c.niche !== "string" || !NICHE_RE.test(c.niche)) return "bad segment niche";
    if (!Array.isArray(c.cities) || c.cities.length === 0 || !c.cities.every((x) => typeof x === "string" && CITY_RE.test(x))) return "bad segment cities";
    if (c.audience === "online") return c.cities.length === 1 && c.cities[0] === ONLINE_CITY ? null : "online segments are not city-bound";
    return c.audience === undefined || c.audience === "local" || c.audience === "agency" ? null : "bad segment audience";
  }
  return "unknown dimension";
}

/** Add any missing seed arms (new seeds ship with code) and retire live arms whose content no longer passes the rules. */
/** Seed copy keys that are kept for history but must never be selected again (dimension:key). */
export const RETIRED_SEED_KEYS: ReadonlySet<string> = new Set(SEED_COPY.filter((c) => c.retired).map((c) => `${c.dimension}:${c.key}`));
const NOLAN_KEYS = new Set(NOLAN_COPY.map((c) => `${c.dimension}:${c.key}`));

/** Live arms the Nov 21 copy rewrite retires: the old local seeds, plus local AI body/follow-up arms older than the
 * founder variants (they pitched the old offer). Agency copy, subjects and newer AI arms keep running. */
export function rewriteRetirements(arms: ReadonlyArray<{ id: string; dimension: string; key: string; status: string; content: unknown; origin?: string | null; createdAt?: Date | null }>): string[] {
  const nolanAt = arms.filter((a) => NOLAN_KEYS.has(`${a.dimension}:${a.key}`) && a.createdAt).map((a) => (a.createdAt as Date).getTime());
  const cutoff = nolanAt.length ? Math.min(...nolanAt) : null;
  return arms
    .filter((a) => a.status !== "retired")
    .filter((a) => RETIRED_SEED_KEYS.has(`${a.dimension}:${a.key}`) || (cutoff !== null && a.origin === "ai" && (a.dimension === "body" || a.dimension === "followup") && armAudience(a.content) === "local" && (a.createdAt?.getTime() ?? Infinity) < cutoff))
    .map((a) => a.id);
}

/**
 * The market is the founder's pick (targets.ts ACTIVE_AUDIENCES / ACTIVE_ONLINE_NICHES), not the bandit's: a segment arm
 * for an active niche is never retired by the stats, and one that was gets reopened. Without its arm discovery stops
 * (3 Dec 2026: "online stores" was retired after 135 sends with 0 signups everywhere, and store discovery went silent).
 */
export function isPinnedSegment(a: { dimension: string; content: unknown }): boolean {
  if (a.dimension !== "segment") return false;
  const n = (a.content as { niche?: unknown } | null)?.niche;
  return typeof n === "string" && activeNiches().includes(n);
}

/** Retired segment arms of the active market that must be live again. */
export function pinnedReopens(arms: ReadonlyArray<{ id: string; dimension: string; status: string; content: unknown }>): string[] {
  return arms.filter((a) => a.status === "retired" && isPinnedSegment(a) && !checkArmContent(a.dimension, a.content)).map((a) => a.id);
}

/** Order-independent structural comparison for JSON values returned from Postgres jsonb. */
export function jsonEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => jsonEqual(v, b[i]));
  }
  const oa = a as Record<string, unknown>;
  const ob = b as Record<string, unknown>;
  const ka = Object.keys(oa);
  const kb = Object.keys(ob);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(ob, k) && jsonEqual(oa[k], ob[k]));
}

export async function ensureSeeds(db: Db): Promise<number> {
  const existing = await db.klyArm.findMany({ select: { id: true, dimension: true, key: true, status: true, retiredAt: true, content: true, origin: true, createdAt: true } });
  const have = new Set(existing.map((a) => `${a.dimension}:${a.key}`));
  const partnerOn = await syncPartnerArms(db, existing);
  // Seed wording fixes ship with code: refresh seed arms whose stored content differs from the current seed.
  // Postgres jsonb reorders object keys, so compare structurally rather than via JSON.stringify.
  const allSeeds = seedArms();
  const rows = [...allSeeds, ...(partnerOn ? partnerSeedArms() : [])].filter((a) => !have.has(`${a.dimension}:${a.key}`) && !checkArmContent(a.dimension, a.content));
  const r = rows.length ? await db.klyArm.createMany({ data: rows.map((a) => ({ dimension: a.dimension, key: a.key, content: a.content as Prisma.InputJsonValue, origin: "seed" })), skipDuplicates: true }) : { count: 0 };
  if (r.count) await decide(db, "arm_new", existing.length ? `Added ${r.count} new starting variants: ${rows.map((a) => `${a.dimension}/${a.key}`).slice(0, 12).join(", ")}.` : `Seeded ${r.count} starting variants (copy, ad angles and ${SEED_NICHES.length} niches x ${SEED_CITIES.length} metros).`, { count: r.count });
  const seeds = new Map(allSeeds.map((a) => [`${a.dimension}:${a.key}`, a.content]));
  for (const a of existing) {
    const want = seeds.get(`${a.dimension}:${a.key}`);
    if (want && a.status !== "retired" && !jsonEqual(want, a.content) && !checkArmContent(a.dimension, want)) {
      await db.klyArm.update({ where: { id: a.id }, data: { content: want as Prisma.InputJsonValue } });
      a.content = want as typeof a.content;
    }
  }
  // Copy rewrite: old local bodies/follow-ups stop being selected (rows and stats stay for history).
  const all = r.count ? await db.klyArm.findMany({ select: { id: true, dimension: true, key: true, status: true, content: true, origin: true, createdAt: true } }) : existing;
  const rewrite = rewriteRetirements(all ?? existing);
  if (rewrite.length) {
    await db.klyArm.updateMany({ where: { id: { in: rewrite } }, data: { status: "retired", retiredAt: new Date() } });
    await decide(db, "arm_retire", `Retired ${rewrite.length} old copy variants for the founder rewrite (Ozzy Ad Department pitch).`, { ids: rewrite });
    for (const a of existing) if (rewrite.includes(a.id)) a.status = "retired";
  }
  const reopen = pinnedReopens(existing);
  if (reopen.length) {
    await db.klyArm.updateMany({ where: { id: { in: reopen } }, data: { status: "active", retiredAt: null } });
    await decide(db, "arm_new", `Reopened ${reopen.length} segment variants of the active market (the founder picks the market, not the stats).`, { ids: reopen });
    for (const a of existing) if (reopen.includes(a.id)) a.status = "active";
  }
  const stale = existing.filter((a) => a.status !== "retired" && checkArmContent(a.dimension, a.content));
  if (stale.length) {
    await db.klyArm.updateMany({ where: { id: { in: stale.map((a) => a.id) } }, data: { status: "retired", retiredAt: new Date() } });
    await decide(db, "arm_retire", `Retired ${stale.length} variants that no longer meet the copy rules: ${stale.map((a) => `${a.dimension}/${a.key}`).slice(0, 12).join(", ")}.`, { ids: stale.map((a) => a.id) });
  }
  return r.count;
}

export type ArmRow = NonNullable<Awaited<ReturnType<Db["klyArm"]["findFirst"]>>>;

/** Copy arms carry content.audience ("agency" | "online"); unmarked arms are for local businesses. Other dimensions ignore it. */
export function armAudience(content: unknown): Audience {
  const a = (content as { audience?: unknown } | null)?.audience;
  return a === "agency" || a === "online" ? a : "local";
}

/** Which gift timing a copy arm fits. Unmarked (older or strategist-written) copy assumes the ad already exists. */
export function armTiming(content: unknown): GiftTiming | "any" {
  const t = (content as { timing?: unknown } | null)?.timing;
  return t === "any" || t === "on-click" ? t : "prebuilt";
}

/**
 * The lead's "landing" experiment arm id: kept when already stamped, else the stable 50/50 pick by lead id. Null when
 * the arms are missing (not seeded yet) or the experiment was stopped (both arms retired).
 */
export function landingArmId(leadId: string, leadArmIds: readonly string[], arms: ReadonlyArray<{ id: string; dimension: string; key: string; status: string }>): string | null {
  const landing = arms.filter((a) => a.dimension === LANDING_DIMENSION);
  const have = landing.find((a) => leadArmIds.includes(a.id));
  if (have) return have.id;
  const want = landing.find((a) => a.key === landingArmFor(leadId) && a.status !== "retired");
  return want?.id ?? null;
}

export async function chooseArm(db: Db, dim: Dimension, rng: Rng, explorationPct: number, audience?: Audience, timing?: GiftTiming): Promise<ArmRow | null> {
  const all = await db.klyArm.findMany({ where: { dimension: dim, status: { not: "retired" } } });
  const isCopy = ["subject", "body", "followup"].includes(dim);
  // Timing is a hard rule (on-click copy must never claim the ad is already made); audience is a preference.
  const arms = isCopy && timing ? all.filter((a) => armTiming(a.content) === "any" || armTiming(a.content) === timing) : all;
  return pickArm(fitArms(arms, isCopy ? audience : undefined), rng, explorationPct);
}

/**
 * Copy for a lead's audience, else (nothing live for it) any copy EXCEPT agency partner copy: "would you hand this ad to a client?"
 * is meaningless to a store owner (18-21 Dec 2026: ~1,400 store leads got it once the store arms had been retired).
 */
export function fitArms<T extends { content: unknown }>(arms: readonly T[], audience?: Audience): readonly T[] {
  if (!audience) return arms;
  const fit = arms.filter((a) => armAudience(a.content) === audience);
  if (fit.length) return fit;
  const safe = audience === "agency" ? arms : arms.filter((a) => armAudience(a.content) !== "agency");
  return safe.length ? safe : arms;
}

/**
 * Recompute arm stats from lead outcomes (idempotent, crash-safe: no "already credited" bookkeeping).
 * A trial = a contacted lead (step >= 1; follow-up arms: step >= 2). Segments also count assigned leads.
 */
export async function refreshArmStats(db: Db): Promise<number> {
  type ArmRow = {
    id: string; dimension: string; assigned: number; sends: number; clicks: number;
    replies: number; positiveReplies: number; signups: number; paid: number; revenueCents: number; costMicros: bigint;
  };
  const arms = await db.klyArm.findMany({
    select: {
      id: true, dimension: true, assigned: true, sends: true, clicks: true,
      replies: true, positiveReplies: true, signups: true, paid: true, revenueCents: true, costMicros: true,
    },
  });
  type Acc = { assigned: number; sends: number; clicks: number; replies: number; positiveReplies: number; signups: number; paid: number; revenueCents: number; costMicros: bigint };
  const zero = (): Acc => ({ assigned: 0, sends: 0, clicks: 0, replies: 0, positiveReplies: 0, signups: 0, paid: 0, revenueCents: 0, costMicros: 0n });
  const prevById = new Map(arms.map((a) => [a.id, a]));
  const acc = new Map<string, Acc>(arms.map((a) => [a.id, zero()]));

  const sqlRows = typeof (db as { $queryRaw?: unknown }).$queryRaw === "function"
    ? await db.$queryRaw<Array<{
        id: string; assigned: number | bigint; sends: number | bigint; clicks: number | bigint;
        replies: number | bigint; positiveReplies: number | bigint; signups: number | bigint;
        paid: number | bigint; revenueCents: number | bigint; costMicros: bigint | number | string;
      }>>`
        SELECT arm_id AS "id",
          COUNT(*)::int AS "assigned",
          COALESCE(SUM(l."costMicros"), 0)::bigint AS "costMicros",
          COUNT(*) FILTER (WHERE l.step >= CASE WHEN a.dimension = 'followup' THEN 2 ELSE 1 END)::int AS "sends",
          COUNT(*) FILTER (WHERE l.step >= CASE WHEN a.dimension = 'followup' THEN 2 ELSE 1 END AND (l."clickedAt" IS NOT NULL OR l.status = 'clicked'))::int AS "clicks",
          COUNT(*) FILTER (WHERE l.step >= CASE WHEN a.dimension = 'followup' THEN 2 ELSE 1 END AND l."repliedAt" IS NOT NULL)::int AS "replies",
          COUNT(*) FILTER (WHERE l.step >= CASE WHEN a.dimension = 'followup' THEN 2 ELSE 1 END AND l."replyIntent" IN ('interested', 'question'))::int AS "positiveReplies",
          COUNT(*) FILTER (WHERE l.step >= CASE WHEN a.dimension = 'followup' THEN 2 ELSE 1 END AND (l."paidAt" IS NOT NULL OR l.status = 'paid' OR l."signedUpAt" IS NOT NULL OR l.status = 'signed_up'))::int AS "signups",
          COUNT(*) FILTER (WHERE l.step >= CASE WHEN a.dimension = 'followup' THEN 2 ELSE 1 END AND (l."paidAt" IS NOT NULL OR l.status = 'paid'))::int AS "paid",
          COALESCE(SUM(l."revenueCents") FILTER (WHERE l.step >= CASE WHEN a.dimension = 'followup' THEN 2 ELSE 1 END), 0)::int AS "revenueCents"
        FROM "OutboundLead" l
        CROSS JOIN LATERAL unnest(l."armIds") AS arm_id
        JOIN "KlyArm" a ON a.id = arm_id
        GROUP BY arm_id
      `.catch(() => null)
    : null;

  if (Array.isArray(sqlRows)) {
    for (const r of sqlRows) {
      if (!acc.has(r.id)) continue;
      acc.set(r.id, {
        assigned: Number(r.assigned),
        sends: Number(r.sends),
        clicks: Number(r.clicks),
        replies: Number(r.replies),
        positiveReplies: Number(r.positiveReplies),
        signups: Number(r.signups),
        paid: Number(r.paid),
        revenueCents: Number(r.revenueCents),
        costMicros: typeof r.costMicros === "bigint" ? r.costMicros : BigInt(r.costMicros ?? 0),
      });
    }
  } else {
    const dimOf = new Map(arms.map((a) => [a.id, a.dimension]));
    const leads = await db.outboundLead.findMany({
      where: { NOT: { armIds: { isEmpty: true } } },
      select: { armIds: true, step: true, clickedAt: true, repliedAt: true, replyIntent: true, signedUpAt: true, paidAt: true, status: true, revenueCents: true, costMicros: true },
    });
    for (const l of leads) {
      for (const id of l.armIds) {
        const a = acc.get(id);
        if (!a) continue;
        a.assigned++;
        a.costMicros += l.costMicros;
        if (l.step < (dimOf.get(id) === "followup" ? 2 : 1)) continue;
        a.sends++;
        const paid = Boolean(l.paidAt) || l.status === "paid";
        const signed = paid || Boolean(l.signedUpAt) || l.status === "signed_up";
        if (l.clickedAt || l.status === "clicked") a.clicks++;
        if (l.repliedAt) a.replies++;
        if (l.replyIntent === "interested" || l.replyIntent === "question") a.positiveReplies++;
        if (signed) a.signups++;
        if (paid) a.paid++;
        a.revenueCents += l.revenueCents;
      }
    }
  }

  const changed = ([...acc.entries()] as Array<[string, Acc]>)
    .sort(([x], [y]) => x.localeCompare(y))
    .filter(([id, a]) => {
      const p: ArmRow | undefined = prevById.get(id);
      return (
        !p ||
        p.assigned !== a.assigned ||
        p.sends !== a.sends ||
        p.clicks !== a.clicks ||
        p.replies !== a.replies ||
        p.positiveReplies !== a.positiveReplies ||
        p.signups !== a.signups ||
        p.paid !== a.paid ||
        p.revenueCents !== a.revenueCents ||
        p.costMicros !== a.costMicros
      );
    });
  for (let i = 0; i < changed.length; i += 8) {
    await Promise.all(changed.slice(i, i + 8).map(([id, a]) => db.klyArm.update({ where: { id }, data: a })));
  }
  return acc.size;
}

/** Mark champions and retire clearly worse arms, per dimension; logs each change. */
export async function promoteAndRetire(db: Db, now: Date): Promise<void> {
  const allArms = await db.klyArm.findMany({ orderBy: { id: "asc" } });
  const byDim = new Map<string, typeof allArms>();
  for (const a of allArms) {
    let list = byDim.get(a.dimension);
    if (!list) {
      list = [];
      byDim.set(a.dimension, list);
    }
    list.push(a);
  }
  for (const dim of DIMENSIONS) {
    const arms = byDim.get(dim) ?? [];
    const v = judgeArmsByAudience(arms, dim);
    v.retire = v.retire.filter((id) => !isPinnedSegment(arms.find((x) => x.id === id) ?? { dimension: "", content: null }));
    for (const id of v.retire) {
      const a = arms.find((x) => x.id === id);
      await db.klyArm.update({ where: { id }, data: { status: "retired", retiredAt: now } });
      await decide(db, "arm_retire", `Retired ${dim} variant "${a?.key}" after ${a?.sends} sends: clearly worse than the leader.`, { armId: id, dimension: dim, mean: a ? posteriorMean(a) : null });
    }
    if (!v.champion) continue;
    const cur = arms.find((a) => a.status === "champion");
    if (cur?.id === v.champion) continue;
    if (cur) await db.klyArm.update({ where: { id: cur.id }, data: { status: "active" } });
    const c = arms.find((a) => a.id === v.champion);
    await db.klyArm.update({ where: { id: v.champion }, data: { status: "champion" } });
    await decide(db, "champion", `New ${dim} champion: "${c?.key}" (${c?.sends} sends, ${c?.signups} signups, ${c?.paid} paid).`, { armId: v.champion, dimension: dim, previous: cur?.id ?? null });
  }
}
