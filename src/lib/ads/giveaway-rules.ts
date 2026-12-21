// TEMPLATE RULES, NOT LEGAL ADVICE: a lawyer should review these Official Rules before relying on them.
// Official Rules for the giveaway, as data (rendered by src/app/giveaway/rules/page.tsx; every value from ./giveaway-config).
import {
  DRAW_AT, ENTRANT_FREE_ADS, ENTRY_CLOSES_AT, ENTRY_OPENS_AT, ENTRY_QUESTION, FORM_1099_THRESHOLD_CENTS, GIVEAWAY_NAME, GOVERNING_LAW_STATE, MIN_AGE, PRIZE_ARV_CENTS, PRIZE_COUNT, PRIZE_MONTHLY_CENTS, PRIZE_MONTHS, PRIZE_PLAN_NAME,
  RUNNER_UP_ENDS_AT, RUNNER_UP_FIRST_MONTH_CENTS, RUNNER_UP_THEN_CENTS, SPONSOR, SPONSOR_ADDRESS, WINNER_NAME_REQUEST_BY, WINNER_REPLY_DAYS, dayWords, usd, whenWords,
} from "./giveaway-config";

export interface RulesSection { title: string; paragraphs: string[] }

export const RULES_TITLE = `Official Rules: ${GIVEAWAY_NAME}`;
export const RULES_HEADLINE = "NO PURCHASE NECESSARY TO ENTER OR WIN. A PURCHASE OR PAYMENT OF ANY KIND DOES NOT IMPROVE YOUR CHANCES OF WINNING. VOID WHERE PROHIBITED.";
export const META_RELEASE = "This promotion is in no way sponsored, endorsed, administered by, or associated with Meta, Facebook or Instagram. Entrants release Meta from any liability.";

export function giveawayRules(): RulesSection[] {
  const sponsor = `${SPONSOR.name}, ${SPONSOR.role}, ${SPONSOR_ADDRESS}`;
  return [
    { title: "1. Sponsor", paragraphs: [`The sponsor of "${GIVEAWAY_NAME}" (the "Giveaway") is ${sponsor} ("Sponsor").`] },
    {
      title: "2. Who can enter",
      paragraphs: [
        `Open only to legal residents of the 50 United States and the District of Columbia who are ${MIN_AGE} or older when they enter and who own or run a business that sells online.`,
        "Employees and contractors of Sponsor, and their immediate families (spouse, parents, children, siblings and each of their spouses) and people living in the same household, are not eligible. Void where prohibited or restricted by law.",
      ],
    },
    {
      title: "3. Entry period",
      paragraphs: [`The Giveaway starts ${dayWords(ENTRY_OPENS_AT)}, when the entry page at komendly.com/giveaway goes live, and ends ${whenWords(ENTRY_CLOSES_AT)} (the "Entry Period"). Sponsor's server clock is the official clock for the Giveaway.`],
    },
    {
      title: "4. How to enter",
      paragraphs: [
        `During the Entry Period, go to komendly.com/giveaway, give your store link and your answer to "${ENTRY_QUESTION}", and create a free Komendly account with your email address (or sign in to your account). Entering is free.`,
        "Limit: one entry per person and one entry per business (one store website). If more than one entry is received for the same person or business, only the first eligible one counts.",
        "Entries made with automated, scripted, bulk or macro methods, duplicate entries, entries made with more than one email address or account, and fraudulent entries are void.",
        `New accounts also get the usual free pack of ${ENTRANT_FREE_ADS} free ads. You don't have to use it to win.`,
      ],
    },
    {
      title: "5. The prize",
      paragraphs: [
        `${PRIZE_COUNT === 1 ? "One (1) prize" : `${PRIZE_COUNT} prizes`}: ${PRIZE_MONTHS} months of the ${PRIZE_PLAN_NAME} plan on Komendly. Approximate retail value (ARV): ${usd(PRIZE_ARV_CENTS)} (${PRIZE_MONTHS} x ${usd(PRIZE_MONTHLY_CENTS)} per month). Total ARV of all prizes: ${usd(PRIZE_ARV_CENTS)}.`,
        `Included: the ${PRIZE_PLAN_NAME} plan for ${PRIZE_MONTHS} months from the day Sponsor switches it on, with the plan's features as they are at that time (for example fresh ads made from your website every week, ready for you to post, and Ozzy Ad Coach).`,
        "Not included: advertising spend. The winner pays Meta (Facebook and Instagram) directly for any ads they run. Anything not listed as included is not included.",
        "No cash alternative. The prize is not transferable. The winner can cancel the plan any time; unused months have no cash value. Sponsor may substitute a prize of equal or greater value.",
      ],
    },
    { title: "6. Odds", paragraphs: ["The odds of winning depend on the number of eligible entries received."] },
    {
      title: "7. The drawing",
      paragraphs: [`One winner is picked in a random drawing from all eligible entries on ${whenWords(DRAW_AT)}, using a computer random number generator. Sponsor's decisions are final.`],
    },
    {
      title: "8. Winner notification",
      paragraphs: [
        `The potential winner is notified by email at the address on their Komendly account and has ${WINNER_REPLY_DAYS} days from that email to reply and accept the prize. If they don't reply and accept in time, can't be reached, are not eligible or don't follow these rules, the prize is forfeited and an alternate winner is drawn from the remaining eligible entries.`,
      ],
    },
    {
      title: "9. Eligibility check and taxes",
      paragraphs: [
        "The potential winner may have to sign and return a declaration of eligibility (and, where lawful, a liability release) and give a completed IRS Form W-9 before the prize is awarded.",
        `Because the prize is worth ${usd(FORM_1099_THRESHOLD_CENTS)} or more, Sponsor will issue an IRS Form 1099 to the winner for the prize's ARV. All federal, state and local taxes on the prize are the winner's responsibility.`,
      ],
    },
    {
      title: "10. Offer for everyone else who enters",
      paragraphs: [
        `Every eligible entrant who does not win can start the ${PRIZE_PLAN_NAME} plan for ${usd(RUNNER_UP_FIRST_MONTH_CENTS)} for the first month, then ${usd(RUNNER_UP_THEN_CENTS)} per month until canceled, from the drawing until ${whenWords(RUNNER_UP_ENDS_AT)}. It is the same offer for every eligible entrant who doesn't win; it is not a prize.`,
        "It is bought through the normal Komendly checkout, is for accounts without a paid plan, and can't be combined with other first-month discounts. You can cancel any time. Ad spend is not included. Buying it has no effect on the drawing.",
      ],
    },
    { title: "11. Publicity", paragraphs: ["Sponsor will only use the winner's name, business name or likeness (for example on the giveaway page) with the winner's consent."] },
    {
      title: "12. Privacy",
      paragraphs: ["Sponsor uses the information you give to run the Giveaway and your Komendly account, as described in the Privacy Policy at komendly.com/privacy. By entering you agree to get emails about this Giveaway and Komendly. Every email has an unsubscribe link."],
    },
    {
      title: "13. General conditions",
      paragraphs: ["Sponsor may disqualify anyone who tampers with the entry process or breaks these rules. If fraud, a technical failure or anything else outside Sponsor's control harms the fairness of the Giveaway, Sponsor may cancel, change or pause it and draw from the eligible entries received before then."],
    },
    {
      title: "14. Limitation of liability",
      paragraphs: [
        "By entering, entrants release Sponsor and its members, employees and contractors from any liability for any injury, loss or damage of any kind arising from taking part in the Giveaway or from accepting or using the prize.",
        "Sponsor is not responsible for lost, late, incomplete or misdirected entries, or for technical failures of any kind. Sponsor's total liability is limited to the value of the prize, to the extent the law allows.",
      ],
    },
    { title: "15. Governing law", paragraphs: [`These rules are governed by the laws of the State of ${GOVERNING_LAW_STATE}. Disputes are resolved individually, not as a class action, in the state or federal courts located in ${GOVERNING_LAW_STATE}.`] },
    {
      title: "16. Winner's name",
      paragraphs: [`To ask for the winner's name, email ${SPONSOR.email} with the subject "Giveaway winner", or mail your request to ${sponsor}, by ${dayWords(WINNER_NAME_REQUEST_BY)}.`],
    },
    { title: "17. Meta", paragraphs: [META_RELEASE] },
  ];
}
