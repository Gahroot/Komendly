import { AD_DEPARTMENT_USAGE_MULTIPLE, ADS_GUARANTEE } from "./billing-config";
import { AUTOPILOT_GUARANTEE_LINE, AUTOPILOT_SELLING, HERO_OUTCOME, HERO_PRICE_LINE, PUBLIC_OFFER } from "./public-offer";
// Page copy for the public offer, written as the buyer's dream (Hormozi value equation): outcome, likelihood, time, effort.
// Facts (prices, free-ad count, founding spots) stay in public-offer.ts / billing-config.ts. Pure: client-safe.
// Hard rules: never promise a number of leads, sales or revenue; no invented results or proof; never say publishing is
// one tap (Meta is connected WITH the owner).
// Two versions, picked by THE switch (billing-config AUTOPILOT_ON_SALE, via AUTOPILOT_SELLING): DFY_* = Growth Autopilot
// (done for you, paused for new buyers since 1 Dec 2026, kept intact for when it returns); DIY_* = Ozzy Ad Department
// (do it yourself: the owner posts the ads). DREAM_* / OBJECTION_STACK / LEAD_* are what the pages show today.

// ---- Done for you (Growth Autopilot). Shown only while it is on sale. ----
export const DFY_HEADLINE = "Local businesses: get a steady flow of customers asking for quotes while we run your Facebook ads";
export const DFY_HEADLINE_EM = "customers asking for quotes";
export const DFY_SUB = "For roofers, plumbers, HVAC pros, cleaners and other local businesses. We run your Facebook and Instagram ads. Every lead lands in your inbox within minutes. You set one budget and read one email a week.";
export const DFY_PROCESS = "How it works: we read your website. We make ads with your own logo, colors and services. You connect Meta in a minute and set your budget. Each day we pause ads that waste money. Each week we add fresh ones.";
export const DFY_OBJECTION_STACK: readonly { worry: string; answer: string }[] = [
  { worry: "Worried you can't run ads?", answer: "We run them for you. Your ads go live on Facebook and Instagram. You never touch Ads Manager." },
  { worry: "Worried Facebook is complicated?", answer: "You authorize your Meta account in a minute right on your team page — no Ads Manager setup needed, and we never see your password." },
  { worry: "Worried about wasting money?", answer: "We pause ads that waste money every day. You set a hard monthly limit, and spend stays inside it. You pay Meta directly." },
  { worry: "Worried the ads will look generic?", answer: "We make every ad from your own website, logo and colors. You see 10 of them free before you pay." },
  { worry: "Worried about leads getting lost?", answer: "We email you every inquiry within minutes. Call back while it's still on their mind." },
  { worry: "Worried it'll go stale?", answer: "We add fresh ads every week. You have nothing to remember." },
  { worry: "Worried about the time?", answer: "Your ads are ready in minutes. Going live takes one quick Meta connect and a budget limit. Then you read one email a week." },
  { worry: "Worried about being stuck?", answer: "Cancel anytime online. Your first 30 days are covered by Ozzy's 30-Day Work Guarantee: not happy with the work, full refund of your first payment." },
];

// ---- Do it yourself (Ozzy Ad Department). The owner posts the ads; we never launch or run them. ----
// Positioning 2026-12-10 (docs/product/offer-hormozi-2026-12.md): outcome-first, "AI ad department" not "ad generator".
// Market (founder, 3 Dec 2026): online stores, ideally ones already running Facebook/Instagram ads. Not local trades.
// Founder: headline says "fresh ads", not "Facebook and Instagram" (they post them anywhere); the "For online stores" callout sits in the label above.
export const DIY_HEADLINE = "Your ads handled every week: Ozzy makes them, you approve";
export const DIY_HEADLINE_EM = "Ozzy makes them, you approve";
export const DIY_SUB = "For Shopify stores and other online shops. Ozzy reads your store, makes new ads and a short video every week, and a coach tells you what's working. You approve and post. See your free ads and a free account audit first, no card.";
export const DIY_PROCESS = "How it works: Ozzy reads your store. He makes ads with your own logo, colors and products. Every Monday you get fresh ones and a short video. You post them on Facebook and Instagram.";
export const DIY_OBJECTION_STACK: readonly { worry: string; answer: string }[] = [
  { worry: "Worried the ads will look generic?", answer: `Ozzy makes every ad from your own website, logo and colors. You see ${PUBLIC_OFFER.freeAds} of them free before you pay.` },
  { worry: "Worried it'll go stale?", answer: "Fresh ads and a short video land every Monday. You always have something new to post." },
  { worry: "Worried you won't know what works?", answer: "Ask Ozzy Ad Coach about any ad. He tells you what to keep and what to drop, and makes more like the winners." },
  { worry: "Worried about posting them?", answer: "Every ad comes in every size, with the text to paste. A 30-day ad plan tells you what to post and when." },
  { worry: "Worried your website lets you down?", answer: "A website check-up looks at the page your ads send people to." },
  { worry: "Worried about the words?", answer: "A hook and caption library gives you openers and captions written for your brand." },
  { worry: "Worried about the price going up?", answer: "Your price stays the same for as long as you stay subscribed." },
  { worry: "Worried about being stuck?", answer: "Cancel anytime online. Your first 30 days are covered by Ozzy's 30-Day Work Guarantee: not happy with the work, full refund of your first payment." },
];
/** What the DIY plan includes, as short lines (only real features; bonuses match AD_DEPARTMENT_STACK). */
export const DIY_GETS: readonly string[] = [
  "Fresh ads from your website every week, plus a short video",
  "Ozzy Ad Coach: what to keep, what to drop, more like the winners",
  "Bonus: website check-up",
  "Bonus: 30-day ad plan",
  "Bonus: hook & caption library",
  `Bonus: ${AD_DEPARTMENT_USAGE_MULTIPLE}x Starter usage for your own ads and videos`,
];
/** What the owner does on the DIY plan. */
export const DIY_OWNER_STEPS: readonly string[] = [
  "See your free ads first",
  `Join within ${PUBLIC_OFFER.launchWindowHours} hours for the first-month price`,
  "Post the fresh ads Ozzy makes each week",
  "Ask the Ad Coach what to keep",
];
/** The DIY outcome in plain sentences (metadata, llms). */
export const DIY_OUTCOME = "Ozzy makes fresh Facebook and Instagram ads and a short video from your website every week. Ozzy Ad Coach tells you what's working. You post the ads yourself.";
/** "Ozzy Ad Department: $97 the first month if you start within 72 hours of your free ads, then $197/month. ..." */
export const DIY_OFFER_LINE = `${PUBLIC_OFFER.diyName}: ${PUBLIC_OFFER.diyFirstMonth} the first month if you start within ${PUBLIC_OFFER.launchWindowHours} hours of your free ads, then ${PUBLIC_OFFER.diyPrice}/month. Your price stays the same while you stay subscribed. Cancel anytime`;

// ---- What the pages show now (picked by the switch). ----
export const DREAM_HEADLINE = AUTOPILOT_SELLING ? DFY_HEADLINE : DIY_HEADLINE;
export const DREAM_HEADLINE_EM = AUTOPILOT_SELLING ? DFY_HEADLINE_EM : DIY_HEADLINE_EM;
export const DREAM_SUB = AUTOPILOT_SELLING ? DFY_SUB : DIY_SUB;
/** One line of plain-language process (Likelihood). */
export const DREAM_PROCESS = AUTOPILOT_SELLING ? DFY_PROCESS : DIY_PROCESS;
/** Every item answers a worry a local owner really has. */
export const OBJECTION_STACK: readonly { worry: string; answer: string }[] = AUTOPILOT_SELLING ? DFY_OBJECTION_STACK : DIY_OBJECTION_STACK;
/** The lead plan's outcome (metadata descriptions). */
export const LEAD_OUTCOME = AUTOPILOT_SELLING ? HERO_OUTCOME : DIY_OUTCOME;
/** The lead plan's price line (no trailing period). */
export const LEAD_PRICE_LINE = AUTOPILOT_SELLING ? HERO_PRICE_LINE : DIY_OFFER_LINE;
/** The risk-reversal line next to the lead plan. */
export const LEAD_GUARANTEE_LINE = AUTOPILOT_SELLING ? AUTOPILOT_GUARANTEE_LINE : `${ADS_GUARANTEE} We can't promise leads or sales.`;
