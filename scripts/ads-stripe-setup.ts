// Creates Komendly (ads) products + prices in Stripe (TEST mode by default) and prints the env vars.
// Idempotent: reuses prices found by lookup_key. Refuses live keys unless --live is passed.
// Usage: set -a; . ./.env.local; set +a; npx tsx scripts/ads-stripe-setup.ts [--live] [--api-key sk_...] [--only unlock_pack|unlimited_week|autopilot]
// --only autopilot: just the Growth Autopilot founding price ($297/month, product "Ozzy Growth Autopilot") (touches nothing else).
// --only bfcm: just the Black Friday annual prepay prices (Ad Department $1,497/yr, Growth Autopilot $2,497/yr) (touches nothing else).
// --only editor_pass: just the one-time "Ad editor pass" price (30 days of editing; amount = EDITOR_PASS_PRICE_CENTS) (touches nothing else).
// --only editor_pass --dry-run: prints the product + price it WOULD create and the env var name; needs no key and calls no Stripe API.
// --only unlock_pack: just the $9 "Unlock this pack" price + its "$9 off the first Starter month" coupon (touches nothing else).
import Stripe from "stripe";
import { ADS_PLANS, ADS_TOPUPS, BFCM_ANNUAL_PRICES, EDITOR_PASS, getPlan, annualCredits, annualPriceCents, LAUNCH_FIRST_MONTH_OFF_CENTS, LAUNCH_QUARTER, UNLIMITED_WEEK, UNLOCK_PACK, UNLOCK_PACK_COUPON_ENV } from "../src/lib/ads/billing-config";

const UNLOCK_COUPON_ID = `ads_unlock_pack_credit_${UNLOCK_PACK.priceCents}`;
/** The price is looked up by this key, so re-running is a no-op; a new amount (EDITOR_PASS_PRICE_CENTS) gets a new key and a new price. */
const editorPassLookupKey = () => `ads_${EDITOR_PASS.key}_${EDITOR_PASS.priceCents}`;

function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** Fixed-id coupon: $9 off once (the unlock_pack price credited off the first Starter invoice). Idempotent. */
async function ensureUnlockCoupon(stripe: Stripe): Promise<string> {
  try {
    return (await stripe.coupons.retrieve(UNLOCK_COUPON_ID)).id;
  } catch (e) {
    if (!(e instanceof Stripe.errors.StripeInvalidRequestError) || e.statusCode !== 404) throw e;
  }
  const coupon = await stripe.coupons.create({ id: UNLOCK_COUPON_ID, name: "Your pack unlock, credited", amount_off: UNLOCK_PACK.priceCents, currency: "usd", duration: "once", metadata: { product: "ads", offer: UNLOCK_PACK.key } });
  return coupon.id;
}

/** Founding first month: $100 off the first Ozzy Ad Department invoice ($197 -> $97), duration once. Idempotent. */
const FIRST_MONTH_COUPON_ID = `ads_founding_first_month_${LAUNCH_FIRST_MONTH_OFF_CENTS}`;
async function ensureFirstMonthCoupon(stripe: Stripe): Promise<string> {
  try {
    return (await stripe.coupons.retrieve(FIRST_MONTH_COUPON_ID)).id;
  } catch (e) {
    if (!(e instanceof Stripe.errors.StripeInvalidRequestError) || e.statusCode !== 404) throw e;
  }
  const coupon = await stripe.coupons.create({ id: FIRST_MONTH_COUPON_ID, name: "Founding first month", amount_off: LAUNCH_FIRST_MONTH_OFF_CENTS, currency: "usd", duration: "once", metadata: { product: "ads", offer: LAUNCH_QUARTER.key } });
  return coupon.id;
}

async function ensurePrice(stripe: Stripe, item: { name: string; priceCents: number; lookupKey: string; recurring: boolean; credits: number; intervalCount?: number; productName?: string; plan?: string }) {
  const existing = await stripe.prices.list({ lookup_keys: [item.lookupKey], active: true, limit: 1 });
  if (existing.data[0]) return existing.data[0].id;
  const product = await stripe.products.create({
    name: item.productName ?? `Komendly ${item.name}`, // customers see this on checkout and receipts: the brand is Komendly
    metadata: { product: "ads", credits: String(item.credits), ...(item.plan ? { plan: item.plan } : {}) },
  });
  const price = await stripe.prices.create({
    product: product.id,
    currency: "usd",
    unit_amount: item.priceCents,
    lookup_key: item.lookupKey,
    metadata: { product: "ads", credits: String(item.credits), ...(item.plan ? { plan: item.plan } : {}) },
    ...(item.recurring ? { recurring: { interval: "month" as const, interval_count: item.intervalCount ?? 1 } } : {}),
  });
  return price.id;
}

/** Growth Autopilot founding price ($297/month, locked while subscribed): its own product + a fixed lookup key. */
const AUTOPILOT = getPlan("autopilot")!;
export const AUTOPILOT_LOOKUP_KEY = "ads_autopilot_founding_monthly";
function ensureAutopilot(stripe: Stripe): Promise<string> {
  return ensurePrice(stripe, { name: `${AUTOPILOT.name} (monthly, founding)`, productName: "Ozzy Growth Autopilot", priceCents: AUTOPILOT.priceCents, lookupKey: AUTOPILOT_LOOKUP_KEY, recurring: true, credits: AUTOPILOT.monthlyCredits, plan: AUTOPILOT.key });
}

/** BFCM annual prepay prices: yearly recurring, own lookup keys, on the plan's existing product name. */
async function ensureBfcmAnnual(stripe: Stripe): Promise<string[]> {
  const out: string[] = [];
  for (const b of BFCM_ANNUAL_PRICES) {
    const p = getPlan(b.plan)!;
    const id = await ensurePrice(stripe, { name: `${p.name} (yearly, Black Friday 2026)`, productName: b.plan === "autopilot" ? "Ozzy Growth Autopilot (yearly, Black Friday 2026)" : `Komendly ${p.name} (yearly, Black Friday 2026)`, priceCents: b.priceCents, lookupKey: `ads_${b.plan}_bfcm2026_annual_${b.priceCents}`, recurring: true, intervalCount: 12, credits: annualCredits(p), plan: b.plan });
    out.push(`${b.priceEnv}=${id}`);
  }
  return out;
}

async function main() {
  if (process.argv.includes("--dry-run")) {
    if (argValue("--only") !== EDITOR_PASS.key) throw new Error("--dry-run is only wired for --only editor_pass.");
    console.log(JSON.stringify({ dryRun: true, product: { name: `Komendly ${EDITOR_PASS.name}`, metadata: { product: "ads", credits: "0" } }, price: { currency: "usd", unit_amount: EDITOR_PASS.priceCents, lookup_key: editorPassLookupKey(), recurring: null, metadata: { product: "ads", credits: "0" } }, env: `${EDITOR_PASS.priceEnv}=<the new price id>` }, null, 2));
    return;
  }
  const key = argValue("--api-key") ?? process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("STRIPE_SECRET_KEY is not set: nothing to do.");
  const live = key.startsWith("sk_live_") || key.startsWith("rk_live_");
  if (live && !process.argv.includes("--live")) throw new Error("Refusing to run with a LIVE key. Pass --live if you really mean it.");
  const stripe = new Stripe(key, { typescript: true });
  const lines: string[] = [];
  if (argValue("--only") === "bfcm") {
    console.log(`# Black Friday annual prices (${live ? "LIVE" : "test"} mode). Add to your env:\n${(await ensureBfcmAnnual(stripe)).join("\n")}`);
    return;
  }
  if (argValue("--only") === EDITOR_PASS.key) {
    const id = await ensurePrice(stripe, { name: EDITOR_PASS.name, priceCents: EDITOR_PASS.priceCents, lookupKey: editorPassLookupKey(), recurring: false, credits: 0 });
    console.log(`# ${EDITOR_PASS.name} (${live ? "LIVE" : "test"} mode). Add to your env:\n${EDITOR_PASS.priceEnv}=${id}`);
    return;
  }
  const unlockId = await ensurePrice(stripe, { name: UNLOCK_PACK.name, priceCents: UNLOCK_PACK.priceCents, lookupKey: `ads_${UNLOCK_PACK.key}_${UNLOCK_PACK.priceCents}_${UNLOCK_PACK.credits}`, recurring: false, credits: UNLOCK_PACK.credits });
  lines.push(`${UNLOCK_PACK.priceEnv}=${unlockId}`, `${UNLOCK_PACK_COUPON_ENV}=${await ensureUnlockCoupon(stripe)}`);
  if (argValue("--only") === UNLIMITED_WEEK.key) {
    const id = await ensurePrice(stripe, { name: UNLIMITED_WEEK.name, priceCents: UNLIMITED_WEEK.priceCents, lookupKey: `ads_${UNLIMITED_WEEK.key}_${UNLIMITED_WEEK.priceCents}`, recurring: false, credits: 0 });
    console.log(`# ${UNLIMITED_WEEK.name} (${live ? "LIVE" : "test"} mode). Add to your env:\n${UNLIMITED_WEEK.priceEnv}=${id}`);
    return;
  }
  if (argValue("--only") === UNLOCK_PACK.key) {
    console.log(`# ${UNLOCK_PACK.name} (${live ? "LIVE" : "test"} mode). Add to your env:`);
    console.log(lines.join("\n"));
    return;
  }
  if (argValue("--only") === "autopilot") {
    console.log(`# Growth Autopilot (${live ? "LIVE" : "test"} mode). Add to your env:\n${AUTOPILOT.priceEnv}=${await ensureAutopilot(stripe)}`);
    return;
  }
  for (const p of ADS_PLANS) {
    const id = p.key === AUTOPILOT.key
      ? await ensureAutopilot(stripe)
      : await ensurePrice(stripe, { name: `${p.name} (monthly)`, priceCents: p.priceCents, lookupKey: `ads_${p.key}_monthly_${p.priceCents}_${p.monthlyCredits}`, recurring: true, credits: p.monthlyCredits });
    lines.push(`${p.priceEnv}=${id}`);
  }
  // Annual price for the hero plan (the other plans' annual prices already exist; live product prod_VbxU5EorFQcPJJ).
  for (const p of ADS_PLANS.filter((x) => x.key === "ad_department" && x.annualPriceEnv)) {
    const id = await ensurePrice(stripe, { name: `${p.name} (yearly)`, priceCents: annualPriceCents(p), lookupKey: `ads_${p.key}_annual_${annualPriceCents(p)}_${annualCredits(p)}`, recurring: true, intervalCount: 12, credits: annualCredits(p) });
    lines.push(`${p.annualPriceEnv}=${id}`);
  }
  for (const t of ADS_TOPUPS) {
    const id = await ensurePrice(stripe, { name: `Top-up ${t.name}`, priceCents: t.priceCents, lookupKey: `ads_${t.key}_${t.priceCents}_${t.credits}`, recurring: false, credits: t.credits });
    lines.push(`${t.priceEnv}=${id}`);
  }
  // Post-trial launch offer = the hero plan's monthly price + a once coupon (no separate price).
  // The legacy Launch Quarter price (STRIPE_ADS_LAUNCH_QUARTER_PRICE_ID) stays for existing subscribers; never archive it.
  if (LAUNCH_QUARTER.couponEnv) lines.push(`${LAUNCH_QUARTER.couponEnv}=${await ensureFirstMonthCoupon(stripe)}`);
  console.log(`# Komendly Stripe prices (${live ? "LIVE" : "test"} mode). Add to your env:`);
  console.log(lines.join("\n"));
  console.log("# Also create a webhook endpoint -> /api/ads-billing/webhook (checkout.session.completed, invoice.paid,");
  console.log("# customer.subscription.updated, customer.subscription.deleted, charge.refunded) and set STRIPE_ADS_WEBHOOK_SECRET.");
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
