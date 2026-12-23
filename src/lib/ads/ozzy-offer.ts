// "Ozzy runs your ads": the ONE main offer on the public site (founder decision, 21 Dec 2026; 23 Dec: every business, not only stores, and Google too). Pure: client-safe.
// Prices and counts come from public-offer.ts / billing-config.ts. Every sentence about what Ozzy does is backed by live code:
//   - free pack, no card: bonus-access FREE_TRIAL_ADS (FREE_PACK_LINE)
//   - tell him what to push, fresh ads every week: weekly-drop.ts (every Monday, Ad Department, steered by the owner's focus)
//   - chat with Ozzy for video ads from your words: Ozzy Studio, included (LQ_STUDIO_LINE, src/lib/studio/bridge.ts)
//   - set up in your own Facebook ad account when you say OK, paused, you set the budget and the monthly limit: Meta publishing
//     is paid-plan only (src/lib/ads/meta/access.ts), creates everything PAUSED (meta/core/mapping.ts) and the owner types the
//     budget and monthly limit (meta-publish-dialog.tsx); goals include sales (meta/core/publish.ts PUBLISH_GOALS)
//   - Google Search ads in the owner's own Google Ads account, created PAUSED: any paid plan (src/lib/ads/google/access.ts, flag
//     google_publish, on since 27 Nov), from an ad pack or the chat (engine/src/captain/google-ads.ts). Search text ads only: never say Google image, video or Shopping ads
//   - which ads to keep and which to stop, in plain words: Ozzy Ad Coach reads the results the owner sends (screenshot or
//     export: src/lib/ads/coach/contracts.ts) and is in the plan (billing-config AD_DEPARTMENT_STACK)
// Not claimed here: in-chat launches (engine/src/captain). The chat is ON in production (AdsFeatureFlag sys_ozzy_captain, 18 Dec),
// but for customer ad accounts it can only launch LEAD campaigns; purchase launches are limited to Komendly's own account
// (src/lib/captain/server.ts SELF_AD_ACCOUNT). Stores need sales campaigns, which today go through the publish dialog.
// Never: lead/sales/ROI promises, "unlimited", "one click", the in-app feature name, invented numbers.
import { FREE_TRIAL_ADS } from "./bonus-access";
import { PUBLIC_OFFER } from "./public-offer";

/** Who the page is talking to. "business" is the default; the homepage switch (and ?for=) picks another. */
export const BIZ_KINDS = ["business", "store", "service"] as const;
export type BizKind = (typeof BIZ_KINDS)[number];
export const BIZ_LABELS: Record<BizKind, string> = { business: "Any business", store: "Online store", service: "Service business" };
/** ?for=store | service (anything else = any business). */
export function parseBizKind(v: unknown): BizKind {
  return BIZ_KINDS.find((k) => k === v) ?? "business";
}

export interface OzzyStep { n: string; title: string; text: string; tag: string }
export interface OzzyCopy {
  headline: string;
  /** The emphasised part of the headline. */
  em: string;
  sub: string;
  /** "Made from your own ..." */
  madeFrom: string;
  steps: readonly OzzyStep[];
}

function ozzyCopy(k: { headline: string; em: string; link: string; from: string; made: string; push: string }): OzzyCopy {
  return {
    headline: k.headline,
    em: k.em,
    sub: `On Facebook, Instagram and Google. Paste your ${k.link} and get ${FREE_TRIAL_ADS} free ads, no card. Then Ozzy makes fresh ads every week and sets them up in your own ad accounts when you say OK.`,
    madeFrom: `Made from your own ${k.from}`,
    steps: [
      { n: "1", title: `Get ${FREE_TRIAL_ADS} free ads`, text: `Paste your ${k.link}. Ozzy makes ads with your logo, colors and ${k.made}. No card needed.`, tag: "Free" },
      { n: "2", title: "Chat with Ozzy", text: `${k.push} Every Monday he makes fresh ads from your ${k.from}, and in chat he makes video ads from your words.`, tag: "Paid plan" },
      { n: "3", title: "Say OK and Ozzy sets them up", text: "He puts the ads you pick in your own Facebook ad account, and writes Google Search ads for your own Google Ads account. They start paused, so nothing runs until you turn it on. Ask him how they're doing and he tells you in plain words which ads to keep and which to stop.", tag: "Paid plan" },
    ],
  };
}

export const OZZY_COPY: Record<BizKind, OzzyCopy> = {
  business: ozzyCopy({ headline: "Ozzy runs your business's ads", em: "your business's ads", link: "website", from: "website", made: "photos", push: "Tell him what to push." }),
  store: ozzyCopy({ headline: "Ozzy runs your store's ads", em: "your store's ads", link: "store link", from: "store", made: "products", push: "Tell him which product to push." }),
  service: ozzyCopy({ headline: "Ozzy runs your service business's ads", em: "your service business's ads", link: "website", from: "website", made: "services", push: "Tell him which service to push." }),
};

export const OZZY_HEADLINE = OZZY_COPY.business.headline;
export const OZZY_HEADLINE_EM = OZZY_COPY.business.em;
export const OZZY_SUB = OZZY_COPY.business.sub;
/** The three steps, everywhere the offer is explained. Step 1 is the free pack; steps 2 and 3 are Ozzy Ad Department ("Paid plan"). */
export const OZZY_STEPS = OZZY_COPY.business.steps;

/** Ad spend, stated next to the offer. */
export const OZZY_SPEND_LINE = "You pay Facebook and Google directly for your ad spend. You set the limit.";
/** Every launch or change waits for the owner. */
export const OZZY_OK_LINE = "Nothing goes live or changes until you say OK.";
/** The launch step in one line (value stacks, plan lists). */
export const OZZY_LAUNCH_LINE = "Say OK and Ozzy sets your ads up in your own Facebook or Google ad account, paused until you turn them on";

/** Ozzy Ad Department, the recommended plan, in one line. */
export const OZZY_DEPT_ONE_LINE = "Ozzy makes fresh ads every week, sets them up in your own Facebook or Google ad account when you say OK, and tells you which ones to keep.";
/** The price line for Ozzy Ad Department: first-month price, its window, then the monthly price (all from PUBLIC_OFFER). */
export const OZZY_DEPT_PRICE_LINE = `${PUBLIC_OFFER.diyFirstMonth} the first month if you start within ${PUBLIC_OFFER.launchWindowHours} hours of your free ads, then ${PUBLIC_OFFER.diyPrice}/month`;
