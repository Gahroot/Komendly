import { AUTOPILOT_GUARANTEE_LINE } from "./public-offer";
// Page copy for the public offer, written as the buyer's dream (Hormozi value equation): outcome, likelihood, time, effort.
// Facts (prices, free-ad count, founding spots) stay in public-offer.ts / billing-config.ts. Pure: client-safe.
// Hard rules: never promise a number of leads, sales or revenue; no invented results or proof; never say publishing is
// one tap (Meta is connected WITH the owner).
export const DREAM_HEADLINE = "Local businesses: get a steady flow of customers asking for quotes while we run your Facebook ads";
export const DREAM_HEADLINE_EM = "customers asking for quotes";
export const DREAM_SUB = "For roofers, plumbers, HVAC pros, cleaners and other local businesses. We run your Facebook and Instagram ads. Every lead lands in your inbox within minutes. You set one budget and read one email a week.";
/** One line of plain-language process (Likelihood). */
export const DREAM_PROCESS = "How it works: we read your website. We make ads with your own logo, colors and services. We set up Facebook with you. Each day we pause ads that waste money. Each week we add fresh ones.";

/** Every item answers a worry a local owner really has. */
export const OBJECTION_STACK: readonly { worry: string; answer: string }[] = [
  { worry: "Worried you can't run ads?", answer: "We run them for you. Your ads go live on Facebook and Instagram. You never touch Ads Manager." },
  { worry: "Worried Facebook is complicated?", answer: "When you join, we connect it with you step by step. You never set it up alone." },
  { worry: "Worried about wasting money?", answer: "We pause ads that waste money every day. You set a hard monthly limit, and spend stays inside it. You pay Meta directly." },
  { worry: "Worried the ads will look generic?", answer: "We make every ad from your own website, logo and colors. You see 10 of them free before you pay." },
  { worry: "Worried about leads getting lost?", answer: "We email you every inquiry within minutes. Call back while it's still on their mind." },
  { worry: "Worried it'll go stale?", answer: "We add fresh ads every week. You have nothing to remember." },
  { worry: "Worried about the time?", answer: "Your ads are ready in minutes. Going live takes one short setup together. Then you read one email a week." },
  { worry: "Worried about being stuck?", answer: "Cancel anytime online. Your first 30 days come with a full refund." },
];
