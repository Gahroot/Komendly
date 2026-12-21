// "Ozzy runs your ads": the ONE main offer on the public site (founder decision, 21 Dec 2026). Pure: client-safe.
// Prices and counts come from public-offer.ts / billing-config.ts. Every sentence about what Ozzy does is backed by live code:
//   - free pack, no card: bonus-access FREE_TRIAL_ADS (FREE_PACK_LINE)
//   - tell him what to push, fresh ads every week: weekly-drop.ts (every Monday, Ad Department, steered by the owner's focus)
//   - chat with Ozzy for video ads from your words: Ozzy Studio, included (LQ_STUDIO_LINE, src/lib/studio/bridge.ts)
//   - set up in your own Facebook ad account when you say OK, paused, you set the budget and the monthly limit: Meta publishing
//     is paid-plan only (src/lib/ads/meta/access.ts), creates everything PAUSED (meta/core/mapping.ts) and the owner types the
//     budget and monthly limit (meta-publish-dialog.tsx); goals include sales (meta/core/publish.ts PUBLISH_GOALS)
//   - which ads to keep and which to stop, in plain words: Ozzy Ad Coach reads the results the owner sends (screenshot or
//     export: src/lib/ads/coach/contracts.ts) and is in the plan (billing-config AD_DEPARTMENT_STACK)
// Not claimed here: in-chat launches (engine/src/captain). The chat is ON in production (AdsFeatureFlag sys_ozzy_captain, 18 Dec),
// but for customer ad accounts it can only launch LEAD campaigns; purchase launches are limited to Komendly's own account
// (src/lib/captain/server.ts SELF_AD_ACCOUNT). Stores need sales campaigns, which today go through the publish dialog.
// Never: lead/sales/ROI promises, "unlimited", "one click", the in-app feature name, invented numbers.
import { FREE_TRIAL_ADS } from "./bonus-access";
import { PUBLIC_OFFER } from "./public-offer";

export const OZZY_HEADLINE = "Ozzy runs your store's Facebook and Instagram ads";
/** The emphasised part of the headline. */
export const OZZY_HEADLINE_EM = "Facebook and Instagram ads";
export const OZZY_SUB = `Paste your store link and get ${FREE_TRIAL_ADS} free ads, no card. Then Ozzy makes fresh ads every week, sets them up in your own Facebook ad account when you say OK, and tells you which ones to keep.`;

/** The three steps, everywhere the offer is explained. Step 1 is the free pack; steps 2 and 3 are Ozzy Ad Department ("Paid plan"). */
export const OZZY_STEPS: readonly { n: string; title: string; text: string; tag: string }[] = [
  { n: "1", title: `Get ${FREE_TRIAL_ADS} free ads`, text: "Paste your store link. Ozzy makes ads with your logo, colors and products. No card needed.", tag: "Free" },
  { n: "2", title: "Chat with Ozzy", text: "Tell him what to push. Every Monday he makes fresh ads from your store, and in chat he makes video ads from your words.", tag: "Paid plan" },
  { n: "3", title: "Say OK and Ozzy sets them up", text: "He puts the ads you pick in your own Facebook ad account, paused, so nothing runs until you turn it on. Send him your results and he tells you in plain words which ads to keep and which to stop.", tag: "Paid plan" },
];

/** Ad spend, stated next to the offer (founder's words). */
export const OZZY_SPEND_LINE = "You pay Facebook directly for your ad spend. You set the limit.";
/** Every launch or change waits for the owner. */
export const OZZY_OK_LINE = "Nothing goes live or changes until you say OK.";
/** The launch step in one line (value stacks, plan lists). */
export const OZZY_LAUNCH_LINE = "Say OK and Ozzy sets your ads up in your own Facebook ad account, paused until you turn them on";

/** Ozzy Ad Department, the recommended plan, in one line. */
export const OZZY_DEPT_ONE_LINE = "Ozzy makes fresh ads every week, sets them up in your own Facebook ad account when you say OK, and tells you which ones to keep.";
/** The price line for Ozzy Ad Department: first-month price, its window, then the monthly price (all from PUBLIC_OFFER). */
export const OZZY_DEPT_PRICE_LINE = `${PUBLIC_OFFER.diyFirstMonth} the first month if you start within ${PUBLIC_OFFER.launchWindowHours} hours of your free ads, then ${PUBLIC_OFFER.diyPrice}/month`;
