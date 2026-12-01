// Facts pack for the ops agent: the ONLY things a customer reply may claim. Built from the code of record
// (billing-config plans/prices/credits, public-offer inclusions + guarantee wording, the support KB) plus the
// customer's own DB state (engine supplies it). Every fact has an id; the drafter cites ids and the verifier checks
// each claim against them. Pure TS: engine COPYs src/lib/ops/.
import { ADS_GUARANTEE, ADS_TOPUPS, GUARANTEE_DAYS, PLANS_FOR_SALE, UNLOCK_PACK, planDisplayName } from "../../ads/billing-config";
import {
  AD_SPEND_LINE, AUTOPILOT_GUARANTEE_LINE, AUTOPILOT_SELLING, DIY_INCLUDES, DIY_PRICE_LINE, FREE_PACK_LINE, HERO_INCLUDES, HERO_PRICE_LINE,
  LAUNCH_PRICE_NOTE, NO_GUARANTEE_LINE, UNLOCK_LINE,
} from "../../ads/public-offer";
import { KB } from "../kb";

export interface Fact { id: string; text: string }

const usd = (c: number) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0 })}`;

/** Static product facts (same for every customer). */
export function productFacts(): Fact[] {
  const f: Fact[] = [];
  const add = (id: string, text: string) => f.push({ id, text });
  // Growth Autopilot (done for you) only while it's for sale (paused for new buyers 1 Dec 2026).
  if (AUTOPILOT_SELLING) {
    add("offer.hero_price", HERO_PRICE_LINE);
    add("offer.hero_includes", `Ozzy's AI Marketing Team includes ${HERO_INCLUDES}.`);
    add("offer.hero_guarantee", AUTOPILOT_GUARANTEE_LINE);
  } else {
    add("offer.autopilot_paused", "Growth Autopilot (Ozzy's AI Marketing Team, the done-for-you plan where we run the ads) is not open to new customers right now. Never offer it or say we can run their ads. Point new buyers to Ozzy Ad Department, where the customer posts the ads themselves, or the one-time Unlock this pack.");
  }
  add("offer.diy_price", DIY_PRICE_LINE);
  add("offer.diy_includes", `Ozzy Ad Department includes ${DIY_INCLUDES}.`);
  add("offer.diy_not_published", "Ozzy Ad Department, Starter and the $9 unlock are do-it-yourself: Komendly does not publish or run ads on Meta for them. The customer posts the ads.");
  add("offer.launch_price", LAUNCH_PRICE_NOTE);
  add("offer.free_pack", FREE_PACK_LINE);
  add("offer.unlock", `${UNLOCK_LINE}. It costs ${usd(UNLOCK_PACK.priceCents)} once and adds ${UNLOCK_PACK.credits} credits.`);
  add("offer.ad_spend", AD_SPEND_LINE);
  add("offer.no_results_promise", NO_GUARANTEE_LINE);
  add("offer.refund_guarantee", `${ADS_GUARANTEE} The ${GUARANTEE_DAYS}-day refund covers the first payment of a plan, once per customer. Customers can use "Refund my first payment" under Billing, or ask us by email.`);
  for (const p of PLANS_FOR_SALE) {
    add(`plan.${p.key}`, `${planDisplayName(p)}: ${usd(p.priceCents)}/month. ${p.highlights.join(". ")}.`);
  }
  for (const t of ADS_TOPUPS) add(`topup.${t.key}`, `Credit pack "${t.name}": ${usd(t.priceCents)} once for ${t.credits} credits.`);
  for (const e of KB) add(`kb.${e.id}`, `${e.title}: ${e.answer}`);
  add("support.how", "Support is by email only. We do not do phone calls or texts. A person (Nolan, the founder) reviews anything about money outside the guarantee, legal questions and complaints.");
  add("support.fix_and_redo", "When an ad or video fails on our side, we can re-run it at no cost, and credits for ads that failed are returned to the account automatically.");
  add("support.no_email_verification", "Customers do not need to verify their email to use Komendly.");
  add("company", "Komendly (komendly.com) makes ads from a business's website. Ozzy is Komendly's AI assistant; this email comes from Komendly's support team.");
  return f;
}

export interface CustomerState {
  email: string;
  name: string | null;
  workspaceId: string | null;
  businessName: string | null;
  plan: string | null;
  subscriptionStatus: string | null;
  creditBalance: number | null;
  /** Purchases from the ledger (topups, unlock packs, plan grants). */
  purchases: string[];
  runs: { id: string; status: string; createdAt: string; readyAds: number; failedAds: number; totalAds: number }[];
  refunds: string[];
  goodwillGranted: string[];
  metaConnected: boolean | null;
  adsLive: boolean | null;
  optedOut: boolean;
  /** Our own previous emails to this person (subject + date), newest first. */
  recentEmails: string[];
}

export function customerFacts(s: CustomerState | null): Fact[] {
  if (!s) return [{ id: "cust.unknown", text: "This sender has no Komendly account we could find." }];
  const f: Fact[] = [];
  const add = (id: string, text: string) => f.push({ id, text });
  add("cust.account", `Account ${s.email}${s.name ? ` (${s.name})` : ""}${s.businessName ? `, business ${s.businessName}` : ""}.`);
  add("cust.plan", `Plan: ${s.plan ?? "none"}; subscription status: ${s.subscriptionStatus ?? "none"}; credit balance: ${s.creditBalance ?? "unknown"}.`);
  add("cust.purchases", s.purchases.length ? `Purchases: ${s.purchases.join("; ")}.` : "No purchases.");
  s.runs.slice(0, 5).forEach((r, i) => add(`cust.run${i + 1}`, `Ad pack ${r.id} from ${r.createdAt.slice(0, 10)}: status ${r.status}, ${r.readyAds} of ${r.totalAds} ads ready, ${r.failedAds} failed.`));
  if (!s.runs.length) add("cust.runs", "No ad packs yet.");
  add("cust.refunds", s.refunds.length ? `Refunds already given: ${s.refunds.join("; ")}.` : "No refunds given.");
  if (s.goodwillGranted.length) add("cust.goodwill", `Goodwill credits already given: ${s.goodwillGranted.join("; ")}.`);
  if (s.metaConnected !== null) add("cust.meta", `Meta connected: ${s.metaConnected ? "yes" : "no"}; ads live: ${s.adsLive ? "yes" : "no"}.`);
  if (s.optedOut) add("cust.opted_out", "This customer unsubscribed from marketing emails.");
  if (s.recentEmails.length) add("cust.emails", `Recent emails we sent: ${s.recentEmails.slice(0, 6).join("; ")}.`);
  return f;
}

export function factsText(facts: readonly Fact[]): string {
  return facts.map((x) => `[${x.id}] ${x.text}`).join("\n");
}
export const factIds = (facts: readonly Fact[]): Set<string> => new Set(facts.map((f) => f.id));
