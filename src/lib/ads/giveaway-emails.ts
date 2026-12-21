// Giveaway email copy (pure). Sent by ./giveaway-server.ts behind AdsFeatureFlag giveaway_emails (default OFF).
// Copy rules: no promised leads, sales, results or ROI; no "unlimited" / "one click"; no fake scarcity; nobody is
// "selected": every eligible non-winner gets the same $97 first month, as the Official Rules say up front.
import type { LifecycleEmailInput } from "./lifecycle/template";
import type { GiveawayEmailKind } from "./giveaway";
import {
  DRAW_AT, ENTRANT_FREE_ADS, GIVEAWAY_NAME, PRIZE_ARV_CENTS, PRIZE_MONTHS, PRIZE_PLAN_NAME, RUNNER_UP_ENDS_AT, RUNNER_UP_FIRST_MONTH_CENTS, RUNNER_UP_THEN_CENTS, SPONSOR, usd, whenWords, winnerReplyBy,
} from "./giveaway-config";

export interface GiveawayEmailContext { appUrl: string; unsubscribeUrl: string; postalAddress: string; drawnAt?: Date }

function footer(postal: string): string {
  return `${GIVEAWAY_NAME} is run by ${SPONSOR.name}, ${SPONSOR.role}, ${postal}. Not sponsored by or associated with Meta, Facebook or Instagram.`;
}

export function giveawayEmail(kind: GiveawayEmailKind, c: GiveawayEmailContext): LifecycleEmailInput {
  const rules = `${c.appUrl}/giveaway/rules`;
  const offerLine = `${usd(RUNNER_UP_FIRST_MONTH_CENTS)} for the first month of ${PRIZE_PLAN_NAME}, then ${usd(RUNNER_UP_THEN_CENTS)}/month, until ${whenWords(RUNNER_UP_ENDS_AT)}`;
  const base = { appUrl: c.appUrl, unsubscribeUrl: c.unsubscribeUrl, ps: { text: "Every detail is in the", linkLabel: "Official Rules", href: rules } };
  switch (kind) {
    case "entry":
      return {
        ...base,
        subject: "You're entered in the Ozzy giveaway",
        preheader: `The winner is drawn ${whenWords(DRAW_AT, "short")}.`,
        paragraphs: [
          `Thanks for entering "${GIVEAWAY_NAME}". Your entry is in. One entry per person and per business, so there's nothing more to do.`,
          `One winner is drawn at random on ${whenWords(DRAW_AT)}. The prize is ${PRIZE_MONTHS} months of ${PRIZE_PLAN_NAME} (about ${usd(PRIZE_ARV_CENTS)}). Ad spend is not included.`,
          `Everyone else who entered can get ${offerLine}. That's in the rules for every entrant.`,
          `Your ${ENTRANT_FREE_ADS} free ads are made from your store. We email you when they're ready.`,
          footer(c.postalAddress),
        ],
        cta: { label: "See your free ads", href: `${c.appUrl}/ads/app` },
      };
    case "winner": {
      const by = winnerReplyBy(c.drawnAt ?? DRAW_AT);
      return {
        ...base,
        subject: "You won a year of Ozzy",
        preheader: `Reply by ${whenWords(by, "short")} to accept your prize.`,
        paragraphs: [
          `Your entry was drawn at random in "${GIVEAWAY_NAME}". You won ${PRIZE_MONTHS} months of ${PRIZE_PLAN_NAME}, worth about ${usd(PRIZE_ARV_CENTS)}.`,
          `To accept, reply to this email by ${whenWords(by)}. If we don't hear from you by then, we draw another entry.`,
          "Before we switch it on we may ask you to sign a short form saying you're eligible, and for a W-9. Because the prize is worth $600 or more, we send you an IRS Form 1099. Any taxes are yours.",
          "Ad spend is not included: you pay Meta directly for your own Facebook and Instagram ads. There's no cash instead, and the prize can't be transferred. You can cancel any time.",
          "May we name your business as the winner on our giveaway page? Tell us yes or no in your reply. We only share it if you say yes.",
          footer(c.postalAddress),
        ],
        cta: { label: "Read the Official Rules", href: rules },
        ps: undefined,
      };
    }
    case "result":
      return {
        ...base,
        subject: "The Ozzy giveaway draw happened",
        preheader: `Your ${usd(RUNNER_UP_FIRST_MONTH_CENTS)} first month is open until ${whenWords(RUNNER_UP_ENDS_AT, "short")}.`,
        paragraphs: [
          `We drew the winner of "${GIVEAWAY_NAME}" at random, and it wasn't you this time. We've emailed the winner.`,
          `As the Official Rules say, every entrant who didn't win can get ${offerLine}. You can cancel any time.`,
          "Ad spend is not included: you pay Meta directly for your own Facebook and Instagram ads.",
          "Thanks for entering.",
          footer(c.postalAddress),
        ],
        cta: { label: `Start for ${usd(RUNNER_UP_FIRST_MONTH_CENTS)}`, href: `${c.appUrl}/giveaway#offer` },
      };
    case "reminder":
      return {
        ...base,
        subject: `Your ${usd(RUNNER_UP_FIRST_MONTH_CENTS)} first month ends ${whenWords(RUNNER_UP_ENDS_AT, "short")}`,
        preheader: "One reminder, then no more giveaway emails.",
        paragraphs: [
          `A reminder: the ${usd(RUNNER_UP_FIRST_MONTH_CENTS)} first month of ${PRIZE_PLAN_NAME} for giveaway entrants ends ${whenWords(RUNNER_UP_ENDS_AT)}. After that the plan is ${usd(RUNNER_UP_THEN_CENTS)}/month.`,
          "If it's not for you, ignore this email. This is the last giveaway email.",
          footer(c.postalAddress),
        ],
        cta: { label: `Start for ${usd(RUNNER_UP_FIRST_MONTH_CENTS)}`, href: `${c.appUrl}/giveaway#offer` },
      };
  }
}
