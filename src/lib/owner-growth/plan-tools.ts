import {
  AD_DEPARTMENT_PLAN_KEYS, ADS_TOPUPS, PLANS_FOR_SALE, TEAM_PLAN_KEYS,
  type AdsPlanTier,
} from '@/lib/ads/billing-config';
import { CREDIT_COST } from '@/lib/ads/contracts';
import { TESTIMONIALS_PER_MONTH } from '@/lib/hub/money-model';
import { STUDIO_MAX_SECONDS, STUDIO_PRICE } from '@/lib/studio/contracts';

export const MONTHLY_ITEMS = [
  { key: 'statics', label: 'Static ads', rate: CREDIT_COST.staticPerRatio },
  { key: 'animated', label: 'Animated ads', rate: CREDIT_COST.motion },
  { key: 'short', label: `Studio videos up to ${STUDIO_PRICE.longOverSeconds}s`, rate: STUDIO_PRICE.newShort },
  { key: 'long', label: `Studio videos over ${STUDIO_PRICE.longOverSeconds}s to ${STUDIO_MAX_SECONDS.paid}s`, rate: STUDIO_PRICE.newLong },
] as const;

export type MonthlyCounts = Record<typeof MONTHLY_ITEMS[number]['key'], string>;

// Empty fields are unused. Don't silently round, clamp or accept scientific notation.
export function readCount(value: string) {
  return /^\d*$/.test(value) && Number(value) <= 9999 ? Number(value) : null;
}

export function credits(count: number) {
  return `${count} credit${count === 1 ? '' : 's'}`;
}

export function creditEstimate(counts: MonthlyCounts, balance: number | null) {
  const subtotals: number[] = [];
  const mix: string[] = [];
  for (const item of MONTHLY_ITEMS) {
    const count = readCount(counts[item.key]);
    if (count === null) return null;
    subtotals.push(count * item.rate);
    if (count) mix.push(`${item.label}: ${count}`);
  }
  const monthly = subtotals.reduce((sum, subtotal) => sum + subtotal, 0);
  // A balance is only a snapshot: it may include credits that expire at renewal.
  const available = balance !== null && Number.isSafeInteger(balance) && balance >= 0 ? balance : null;
  const difference = available === null ? null : available - monthly;
  const packs = monthly === 0 ? [] : ADS_TOPUPS.map(pack => ({
    credits: pack.credits,
    months: Math.floor(pack.credits / monthly),
    left: pack.credits % monthly,
  }));
  const coverage = difference === null ? '' : difference < 0 ? ' My balance falls short.' : ' My balance covers one month.';
  const summary = monthly ? `Monthly estimate (each static size counted separately): ${mix.join(', ')}. Total: ${credits(monthly)}.${coverage}` : '';
  return { subtotals, monthly, available, difference, packs, summary };
}

// Use the public usage multiples, not the underlying grant on larger plans.
function features(plan: AdsPlanTier) {
  const managed = TEAM_PLAN_KEYS.includes(plan.key);
  return {
    'Monthly usage': plan.usageMultiple ? `${plan.usageMultiple}× Starter` : credits(plan.monthlyCredits),
    'Who runs the ads': managed ? 'Ozzy runs Facebook and Instagram lead ads in your Meta account' : 'You approve and post',
    'Weekly ads and video': plan.weeklyDrop ? 'Included' : 'Not included',
    'Ad Coach, site check, 30-day plan and caption library': AD_DEPARTMENT_PLAN_KEYS.includes(plan.key) ? 'Included' : 'Not included',
    'AI testimonial videos per month': String(TESTIMONIALS_PER_MONTH[plan.key]),
    'Gift packs per month': String(plan.giftsPerMonth),
    'Runs at once': String(plan.concurrent ?? 1),
  };
}

export function comparePlans(keys: readonly string[]) {
  if (keys.length < 1 || keys.length > 2 || new Set(keys).size !== keys.length) return null;
  const plans = keys.map(key => PLANS_FOR_SALE.find(plan => plan.key === key)).filter((plan): plan is AdsPlanTier => !!plan);
  if (plans.length !== keys.length) return null;
  const columns = plans.map(features);
  const labels = Object.keys(columns[0]) as (keyof ReturnType<typeof features>)[];
  const rows = labels.map(label => ({ label, values: columns.map(column => column[label]) }))
    .filter(row => plans.length === 1 || row.values[0] !== row.values[1]);
  const names = plans.map(plan => plan.name);
  const summary = names.length === 1 ? `I’m looking at the features of ${names[0]}.`
    : `I’m comparing ${names.join(' and ')}. Differences: ${rows.map(row => row.label.toLowerCase()).join('; ')}.`;
  return { names, rows, summary, managed: plans.some(plan => TEAM_PLAN_KEYS.includes(plan.key)), agency: keys.includes('agency') };
}
