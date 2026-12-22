// "Win a year of Ozzy running your ads" (founder approval 21 Dec 2026). EVERY date, value and number of the giveaway
// lives here; pages, rules, emails, the offer window and scripts/giveaway-draw.ts read them from this file.
// Pure TS (no packages): safe in client components, route handlers, scripts and tests.
import { AD_DEPARTMENT_DISPLAY_NAME, AD_DEPARTMENT_PRICE_CENTS, LAUNCH_QUARTER } from "./billing-config";

export const GIVEAWAY_KEY = "ozzy-year-2027";
export const GIVEAWAY_NAME = "Win a year of Ozzy running your ads";
export const GIVEAWAY_TZ = "America/New_York";

/** Entries open when the page goes live (Mon 21 Dec 2026) and close Thu 31 Dec 2026, 11:59 pm ET (inclusive). */
export const ENTRY_OPENS_AT = new Date("2026-12-21T00:00:00-05:00");
export const ENTRY_CLOSES_AT = new Date("2026-12-31T23:59:59.999-05:00");
/** Random draw: Sat 2 Jan 2027, 12:00 pm ET. */
export const DRAW_AT = new Date("2027-01-02T12:00:00-05:00");
/** Runner-up offer: from the draw until Sat 9 Jan 2027, 11:59 pm ET (inclusive). */
export const RUNNER_UP_ENDS_AT = new Date("2027-01-09T23:59:59.999-05:00");
/** The one reminder goes 24 hours before the runner-up offer ends. */
export const REMINDER_HOURS_BEFORE_END = 24;
export const REMINDER_AT = new Date(RUNNER_UP_ENDS_AT.getTime() - REMINDER_HOURS_BEFORE_END * 3_600_000);
/** The winner has this many days after the winner email to reply and accept; otherwise an alternate is drawn. */
export const WINNER_REPLY_DAYS = 5;

/** Grand prize: ONE winner, 12 months of Ozzy Ad Department. Never add a second prize. */
export const PRIZE_PLAN_KEY = "ad_department";
export const PRIZE_PLAN_NAME = AD_DEPARTMENT_DISPLAY_NAME;
export const PRIZE_MONTHS = 12;
export const PRIZE_COUNT = 1;
export const PRIZE_MONTHLY_CENTS = AD_DEPARTMENT_PRICE_CENTS;
/** Approximate retail value: 12 x $197 = $2,364. */
export const PRIZE_ARV_CENTS = PRIZE_MONTHS * PRIZE_MONTHLY_CENTS;
/** Above $5,000 total prize value Florida and New York require registration and a bond. Keep the total under it. */
export const MAX_TOTAL_PRIZE_CENTS = 500_000;
/** IRS Form 1099 is issued when the prize is worth $600 or more. */
export const FORM_1099_THRESHOLD_CENTS = 60_000;

/** Runner-up offer = the existing $97 first month (LAUNCH_QUARTER's checkout + Stripe coupon), then the plan price. */
export const RUNNER_UP_OFFER = LAUNCH_QUARTER;
export const RUNNER_UP_FIRST_MONTH_CENTS = LAUNCH_QUARTER.firstPaymentCents ?? LAUNCH_QUARTER.priceCents;
export const RUNNER_UP_THEN_CENTS = LAUNCH_QUARTER.priceCents;

/** Free ads every entrant still gets (the free pack, as today). */
export const ENTRANT_FREE_ADS = 10;

export const SPONSOR = {
  name: "Grout Global LLC",
  role: "operator of Komendly",
  street: "2211 Cole St",
  city: "Birmingham",
  state: "MI",
  zip: "48009",
  email: "hello@getkomendly.com",
} as const;
export const SPONSOR_ADDRESS = `${SPONSOR.street}, ${SPONSOR.city}, ${SPONSOR.state} ${SPONSOR.zip}`;
export const GOVERNING_LAW_STATE = "Michigan";
/** Requests for the winner's name are answered if received by this date. */
export const WINNER_NAME_REQUEST_BY = new Date("2027-02-09T23:59:59.999-05:00");
export const MIN_AGE = 18;

/** Internal / test accounts never count in the draw (subdomains too). */
export const EXCLUDED_EMAIL_DOMAINS = ["getkomendly.com", "komendly.com", "prestyj.com", "nolangrout.com", "shopify.com"] as const;

export const ENTRY_QUESTION = "What do you most want to sell more of?";
export const ENTRY_ANSWER_MIN = 2;
export const ENTRY_ANSWER_MAX = 200;
/** The consent line on the entry form, split around the "Official Rules" link. */
export const ENTRY_CONSENT_PARTS = ["By entering you agree to the ", "Official Rules", " and to emails about this giveaway and Komendly. Unsubscribe any time."] as const;
export const ENTRY_CONSENT = ENTRY_CONSENT_PARTS.join("");
/** First-party cookie the /giveaway form sets; sign-up / sign-in read it to record the entry. */
export const GIVEAWAY_COOKIE = "kmd_gw";
export const GIVEAWAY_COOKIE_MAX_AGE = 60 * 60 * 24;

/** AdsEvent names (no schema change: the giveaway is stored as AdsEvent rows). */
export const GIVEAWAY_EVENTS = {
  entered: "giveaway_entered",
  winner: "giveaway_winner",
  granted: "giveaway_prize_granted",
  emailSent: "giveaway_email_sent",
} as const;
/** AdsFeatureFlag behind every giveaway email (missing row = OFF; in EMERGENCY_FLAGS). */
export const GIVEAWAY_EMAILS_FLAG = "giveaway_emails";

export const usd = (cents: number): string => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

export type GiveawayPhase = "before" | "open" | "closed" | "drawn" | "over";

/** before -> open (entries) -> closed (waiting for the draw) -> drawn (runner-up offer) -> over. */
export function giveawayPhase(now: Date): GiveawayPhase {
  const t = now.getTime();
  if (t < ENTRY_OPENS_AT.getTime()) return "before";
  if (t <= ENTRY_CLOSES_AT.getTime()) return "open";
  if (t < DRAW_AT.getTime()) return "closed";
  if (t <= RUNNER_UP_ENDS_AT.getTime()) return "drawn";
  return "over";
}

export const isEntryOpen = (now: Date): boolean => giveawayPhase(now) === "open";
/** The runner-up offer window (from the draw until the claim deadline), regardless of who entered. */
export const isRunnerUpWindow = (now: Date): boolean => giveawayPhase(now) === "drawn";
export const isReminderDue = (now: Date): boolean => now >= REMINDER_AT && now <= RUNNER_UP_ENDS_AT;
/** When the winner must reply by: WINNER_REPLY_DAYS after they were drawn (end of that day is not assumed). */
export const winnerReplyBy = (drawnAt: Date): Date => new Date(drawnAt.getTime() + WINNER_REPLY_DAYS * 86_400_000);

const DAY_LONG_FMT = new Intl.DateTimeFormat("en-US", { timeZone: GIVEAWAY_TZ, weekday: "long", month: "long", day: "numeric", year: "numeric" });
const DAY_SHORT_FMT = new Intl.DateTimeFormat("en-US", { timeZone: GIVEAWAY_TZ, weekday: "short", month: "short", day: "numeric", year: "numeric" });
const TIME_FMT = new Intl.DateTimeFormat("en-US", { timeZone: GIVEAWAY_TZ, hour: "numeric", minute: "2-digit" });
const SHORT_DAY_FMT = new Intl.DateTimeFormat("en-US", { timeZone: GIVEAWAY_TZ, month: "short", day: "numeric" });

/** "Thursday, December 31, 2026" in Eastern time. */
export function dayWords(d: Date, weekday: "long" | "short" = "long"): string {
  return (weekday === "long" ? DAY_LONG_FMT : DAY_SHORT_FMT).format(d);
}
/** "11:59 pm ET" / "12:00 pm ET". */
export function timeWords(d: Date): string {
  const t = TIME_FMT.format(d);
  return `${t.replace(/\s?([AP])M$/i, (_, x: string) => ` ${x.toLowerCase()}m`)} ET`;
}
/** "Thursday, December 31, 2026 at 11:59 pm ET". */
export const whenWords = (d: Date, weekday: "long" | "short" = "long"): string => `${dayWords(d, weekday)} at ${timeWords(d)}`;
/** "Jan 2" in Eastern time (short labels). */
export const shortDay = (d: Date): string => SHORT_DAY_FMT.format(d);
