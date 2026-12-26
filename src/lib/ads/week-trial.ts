// "7 days free with a card" (founder, 26 Dec 2026): the second ask, only after someone says no to the $97 first month.
// It is the SAME Ad Department subscription and the SAME $100-off first-month coupon, with a 7-day Stripe trial in front:
// $0 today, $97 on day 8, $197/month after that (checked with a Stripe test clock: the "once" coupon survives the $0 trial invoice).
// Pure: client and server share it.
import type Stripe from "stripe";
import { LAUNCH_QUARTER, offerFirstPaymentCents } from "./billing-config";

export const WEEK_TRIAL_DAYS = 7;
/** A small test first: this many free weeks started in total, then the offer closes by itself. */
export const WEEK_TRIAL_CAP = 30;
/** Credits for the free week (the plan's full month lands with the first real payment). The weekly ads don't use credits. */
export const WEEK_TRIAL_CREDITS = 20;
/** We email this many days before the first charge. */
export const WEEK_TRIAL_REMIND_DAYS = 2;
/** Off switch, no deploy: AdsFeatureFlag with enabled=false (no row = on). */
export const WEEK_TRIAL_FLAG = "sys_week_trial";
/** Subscription/session metadata that marks a free week. */
export const WEEK_TRIAL_META = { weekTrial: "1" } as const;

const DAY = 86_400_000;
const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
export const WEEK_TRIAL_FIRST = usd(offerFirstPaymentCents(LAUNCH_QUARTER));
export const WEEK_TRIAL_THEN = usd(LAUNCH_QUARTER.priceCents);

export function isWeekTrialMeta(meta: Stripe.Metadata | Record<string, string> | null | undefined): boolean {
  return meta?.weekTrial === WEEK_TRIAL_META.weekTrial;
}

export function weekTrialEnds(start: Date): Date {
  return new Date(start.getTime() + WEEK_TRIAL_DAYS * DAY);
}

export const trialDate = (d: Date): string => d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "America/New_York" });

/** The whole deal in plain words: what is paid today, when the card is charged, how much, and how to stop it. */
export function weekTrialTerms(ends: Date): string {
  return `$0 today. On ${trialDate(ends)} your card is charged ${WEEK_TRIAL_FIRST} for your first month, then ${WEEK_TRIAL_THEN} every month until you cancel. Cancel before then on your billing page and you pay nothing.`;
}

export const WEEK_TRIAL_TITLE = "Not sure yet? Try Ozzy free for 7 days";
export const WEEK_TRIAL_SUBTITLE = "Let him work on your ads for a week. If it isn't for you, cancel and pay nothing.";
export const WEEK_TRIAL_BUTTON = "Start my 7 free days";
export const WEEK_TRIAL_REMINDER_LINE = `We'll email you ${WEEK_TRIAL_REMIND_DAYS} days before your card is charged.`;

export interface WeekTrialMail { subject: string; heading: string; paragraphs: string[] }

export function weekTrialStartedMail(ends: Date): WeekTrialMail {
  return {
    subject: "Your 7 free days with Ozzy have started",
    heading: "Your 7 free days have started",
    paragraphs: [
      "You paid nothing today. Ozzy is making your first fresh ads now.",
      weekTrialTerms(ends),
      "To cancel, open your billing page and tap Manage subscription.",
    ],
  };
}

export function weekTrialReminderMail(ends: Date): WeekTrialMail {
  return {
    subject: `Your free week ends ${trialDate(ends)}`,
    heading: "Your free week is almost over",
    paragraphs: [
      `On ${trialDate(ends)} your card is charged ${WEEK_TRIAL_FIRST} for your first month, then ${WEEK_TRIAL_THEN} every month until you cancel.`,
      "Want to keep Ozzy? You don't need to do anything.",
      "Don't want it? Open your billing page and tap Manage subscription before that day. You pay nothing.",
    ],
  };
}
