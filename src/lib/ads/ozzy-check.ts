// Ozzy's ad check (/check-my-ads): six one-tap questions, then an answer from the owner's OWN numbers. Pure (client + server).
// Hormozi, $100M Leads, lead magnet type 1: "Reveal Their Problem. Think 'diagnosis.'" The number needs no AI, so the check always
// ends in an answer. The AI only adds a reply to what they typed and ad ideas for their trade (ozzy-check-server.ts).
// Never here: a promise of leads, sales or savings, or a claim about how other businesses do.
import { z } from "zod";

export const OZZY_CHECK_PATH = "/check-my-ads";
/** Row off or missing = only people with a preview link can open the page. */
export const OZZY_CHECK_FLAG = "sys_ozzy_check";
export const OZZY_CHECK_PREVIEW_PREFIX = "ozzy_check_preview:";
/** HttpOnly: the check this browser finished, read at sign-up (email prefill + attribution). */
export const OZZY_CHECK_COOKIE = "kmd_check";
export const OZZY_CHECK_EVENTS = { step: "ozzy_check_step", done: "ozzy_check_done", lead: "ozzy_check_lead" } as const;
/** Monthly ad spend from which Nolan gets an email, so he can call them himself. */
export const BIG_SPENDER_USD = 2500;
export const TEXT_MAX = 300;

export const WHO = ["me", "agency", "employee", "nobody"] as const;
export type Who = (typeof WHO)[number];
type Option<T> = { value: T; label: string };

export const JOB_OPTIONS: readonly Option<number>[] = [
  { value: 250, label: "$250" }, { value: 500, label: "$500" }, { value: 1000, label: "$1,000" }, { value: 2500, label: "$2,500" },
  { value: 5000, label: "$5,000" }, { value: 10000, label: "$10,000" }, { value: 25000, label: "$25,000+" },
];
export const SPEND_OPTIONS: readonly Option<number>[] = [
  { value: 0, label: "Nothing yet" }, { value: 250, label: "$250" }, { value: 500, label: "$500" }, { value: 1000, label: "$1,000" },
  { value: 2500, label: "$2,500" }, { value: 5000, label: "$5,000" }, { value: 10000, label: "$10,000+" },
];
export const WHO_OPTIONS: readonly Option<Who>[] = [
  { value: "me", label: "I do" }, { value: "agency", label: "An agency" }, { value: "employee", label: "Someone on my team" }, { value: "nobody", label: "Nobody" },
];
/** null = "Not sure". */
export const CUSTOMER_OPTIONS: readonly Option<number | null>[] = [
  { value: 0, label: "None" }, { value: 1, label: "1" }, { value: 2, label: "2" }, { value: 3, label: "3" }, { value: 5, label: "5" }, { value: 10, label: "10" }, { value: 20, label: "20+" },
  { value: null, label: "Not sure" },
];

const oneOf = <T>(options: readonly Option<T>[]) => (v: T) => options.some((o) => o.value === v);
const typed = (message: string) => z.string().trim().min(2, message).max(TEXT_MAX);
export const CheckAnswers = z.object({
  what: typed("Tell Ozzy what you do."),
  job: z.number().refine(oneOf(JOB_OPTIONS)),
  spend: z.number().refine(oneOf(SPEND_OPTIONS)),
  who: z.enum(WHO),
  customers: z.number().nullable().refine(oneOf(CUSTOMER_OPTIONS)),
  bug: typed("Tell Ozzy what bugs you."),
});
export type CheckAnswers = z.infer<typeof CheckAnswers>;

/** What the AI may add. Every field can be empty; the page never depends on it. */
export interface CheckExtras { reply: string; ideas: string[] }

export const usd = (n: number): string => `$${Math.round(n).toLocaleString("en-US")}`;

export type CheckKind = "none" | "unsure" | "zero" | "high" | "mid" | "good";
export interface CheckResult { kind: CheckKind; big: string; caption: string; meaning: string; fix: PlanStep; more: PlanStep[] }
export interface PlanStep { title: string; text: string }

/** Money rounded the way people say it: a guess tapped from a list isn't worth $333.33. */
const about = (n: number): string => usd(n >= 1000 ? Math.round(n / 50) * 50 : n >= 100 ? Math.round(n / 10) * 10 : Math.max(1, n));

export function checkKind(a: Pick<CheckAnswers, "job" | "spend" | "customers">): CheckKind {
  if (a.spend === 0) return "none";
  if (a.customers === null) return "unsure";
  if (a.customers === 0) return "zero";
  const share = a.spend / a.customers / a.job;
  return share >= 0.5 ? "high" : share >= 0.2 ? "mid" : "good";
}

export function checkResult(a: CheckAnswers): CheckResult {
  const kind = checkKind(a);
  const each = a.customers ? a.spend / a.customers : 0;
  const share = Math.max(1, Math.round((each / a.job) * 100));
  const jobIs = `A typical job brings you about ${usd(a.job)}`;
  const costs = `You spent about ${usd(a.spend)} and got ${a.customers === 20 ? "20 or more" : a.customers} new customer${a.customers === 1 ? "" : "s"}.`;
  const base = { kind, more: moreSteps(a, kind) };
  switch (kind) {
    case "none":
      return { ...base, big: usd(a.job), caption: "is what one new customer is worth to you",
        meaning: "You're not running ads yet, so nobody finds you that way. Knowing this number first is a good thing: it tells you how much you can spend to win a customer.",
        fix: { title: "Pick one job to advertise", text: "Choose the job you'd happily do every day. One ad for one job is easier to say yes to than a list of everything you do." } };
    case "unsure":
      return { ...base, big: `${usd(a.spend)} a month`, caption: "and you can't tell what it brings in",
        meaning: "Your ads might be working. They might not. Right now you're guessing, and that makes every other choice about them a guess too.",
        fix: { title: "Ask every new caller one question", text: "\"How did you hear about us?\" Write down the answer for two weeks. It costs nothing, and you'll finally know." } };
    case "zero":
      return { ...base, big: `${usd(a.spend)} spent`, caption: "last month, and no new customers",
        meaning: `${jobIs}, so it wouldn't take many to change this. Something between the ad and the phone call is broken.`,
        fix: { title: "Tap your own ad", text: "Do it on your phone, like a customer. If it opens a busy homepage, send people to one page with one job, your photos and your phone number." } };
    case "high":
      return { ...base, big: `${about(each)} a customer`, caption: "is what your ads cost you",
        meaning: `${costs} ${jobIs}${each >= a.job ? ", so the ads cost as much as the job, or more." : `, so ads eat about ${share}% of it before you've bought a single thing for the job.`}`,
        fix: { title: "Turn off the ad that costs you the most", text: "Look at each ad on its own. Stop the one that spends money and brings no calls. Put that money behind the one that does." } };
    case "mid":
      return { ...base, big: `${about(each)} a customer`, caption: "is what your ads cost you",
        meaning: `${costs} ${jobIs}, so ads take about ${share}% of it. They're bringing in work, and there's room to do better.`,
        fix: { title: "Find your best ad and copy it", text: "One ad is probably doing most of the work. Make two more like it, with a new photo or a new first line, and see if one beats it." } };
    case "good":
      return { ...base, big: `${about(each)} a customer`, caption: "is what your ads cost you",
        meaning: `${costs} ${jobIs}, so ads take only about ${share}% of it. Your ads look like they're paying for themselves.`,
        fix: { title: "Don't touch your best ad", text: "Leave it running. Try new ads next to it, so you have the next one ready when people get tired of this one." } };
  }
}

const WHO_STEP: Record<Who, PlanStep> = {
  me: { title: "Look at your ads once a week", text: "Same day, ten minutes. For each ad, ask: did it bring a call? Keep it, or stop it. Then leave it alone until next week." },
  agency: { title: "Ask your agency two questions", text: "How many customers did our ads bring last month, and what did each one cost? Also ask how much of your bill is their fee and how much goes into ads." },
  employee: { title: "Give your team one number to watch", text: "What each new customer costs. Not likes, not views. Ask for it every Monday." },
  nobody: { title: "Put one person in charge of the ads", text: "Ads nobody watches keep spending, even when they've stopped working. Ten minutes a week is enough to catch it." },
};
const PHOTO_STEP: PlanStep = { title: "Show your own work", text: "Use a real photo of a job you finished. Before and after is even better. People want to see what they're getting." };

function moreSteps(a: CheckAnswers, kind: CheckKind): PlanStep[] {
  if (kind === "none") return [PHOTO_STEP, { title: "Start small, and count the calls", text: "Pick an amount you're fine with spending just to learn. Ask every caller how they found you, so you know what the money did." }];
  return [WHO_STEP[a.who], PHOTO_STEP];
}

/** The preview link's key: letters and digits only (it is looked up as part of a flag name). */
export const isPreviewKey = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9]{12,40}$/.test(v);
export const isCheckId = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9]{20,40}$/.test(v);

// ---- The fix we sell for the problem the check just showed (Hormozi, $100M Leads: "if we can solve that new problem with our core
// offer, we've got a winner"). Same offer and price as everywhere else ($97 first month, then $197): asked first, card on the spot.
// A no gets the free week (card needed). The free ads are the small second choice, not the headline ($100M Money Models: Decoy Offers).
export const CHECK_PAY_PATH = "/ads/pay-check";
/** The first-month price stays open this long after the check, for someone who hasn't made their free ads yet (server-enforced). */
export const CHECK_OFFER_HOURS = 72;
export const CHECK_PLACEMENT = "ad_check";
export const checkPayHref = (website: string): string => `${CHECK_PAY_PATH}?url=${encodeURIComponent(website)}`;
export const isCheckPayNext = (next: string): boolean => next.startsWith(`${CHECK_PAY_PATH}?`) || next === CHECK_PAY_PATH;

const FIX_TITLE: Record<CheckKind, string> = {
  none: "You need ads. Ozzy makes them and runs them.",
  unsure: "You need to know what's working. Ozzy keeps track for you.",
  zero: "Your ads need a fresh start. Ozzy does the work.",
  high: "That number needs work every week. Ozzy does it for you.",
  mid: "You need more ads like your best one. Ozzy makes them.",
  good: "Even your best ad gets old. Ozzy has the next one ready.",
};
/** The problem they just saw, turned into what Ozzy does about it. `compare` uses their own numbers only: no result is promised. */
export function checkFix(a: CheckAnswers, firstMonthUsd: number): { title: string; compare: string } {
  const kind = checkKind(a);
  const each = a.customers ? a.spend / a.customers : 0;
  const compare = each > firstMonthUsd ? `Last month you paid about ${about(each)} for one customer. Ozzy's first month is ${usd(firstMonthUsd)}.` : `One typical job pays you about ${usd(a.job)}. Ozzy's first month is ${usd(firstMonthUsd)}.`;
  return { title: FIX_TITLE[kind], compare };
}
export const CHECK_FIX_LINES = [
  "He makes you fresh ads every week, from your own website and photos.",
  "He sets them up in your own Facebook ad account. Nothing runs until you say OK.",
  "He tells you which ads to keep and which to stop, in plain words.",
] as const;
