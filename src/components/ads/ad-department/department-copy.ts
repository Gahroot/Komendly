// Words and the one state decision for the three Ozzy Ad Department pages (pure: no React, no server imports).
import { BONUS_META, type AdsBonusKind, type HookLevel } from "@/lib/ads/bonuses/contracts";

export type DepartmentState =
  /** Not on Ozzy Ad Department: one plain card with the plans button. */
  | "locked"
  /** Ozzy is making it right now (and there is nothing older to show). */
  | "running"
  /** Nothing yet, nothing running, and Ozzy has what he needs: one button starts it. */
  | "empty"
  /** Ozzy needs a website or first ads before he can start: one button to make ads. */
  | "needs_first_ads"
  /** The last try failed and there is nothing older to show. */
  | "failed"
  /** There is a result to read. */
  | "result";

export function departmentState(i: { member: boolean; hasData: boolean; working: boolean; failed: boolean; hasWhatHeNeeds: boolean }): DepartmentState {
  if (!i.member) return "locked";
  if (i.hasData) return "result";
  if (i.working) return "running";
  if (!i.hasWhatHeNeeds) return "needs_first_ads";
  if (i.failed) return "failed";
  return "empty";
}

export const DEPARTMENT_COPY: Record<AdsBonusKind, { title: string; promise: string; button: string; empty: string; running: string; resultNote: string }> = {
  website_checkup: {
    title: BONUS_META.website_checkup.title,
    promise: "Ozzy reads your website and lists 7 fixes, in plain words.",
    button: "Run my check",
    empty: "Ozzy hasn't checked your website yet.",
    running: "Ozzy is reading your website…",
    resultNote: "Ozzy can check your site again once a week.",
  },
  ad_plan: {
    title: BONUS_META.ad_plan.title,
    promise: "Four weeks of ads: which one to run, what to say, and a small budget to try.",
    button: "Make my plan",
    empty: "Ozzy hasn't made your plan yet.",
    running: "Ozzy is building your plan…",
    resultNote: "Ozzy makes a fresh plan on his own about once a month, and after you make new ads.",
  },
  hook_library: {
    title: BONUS_META.hook_library.title,
    promise: "A hook is the first line people read. Ozzy writes 40 hooks and 20 captions for your business.",
    button: "Write my hooks",
    empty: "Ozzy hasn't written your hooks yet.",
    running: "Ozzy is writing your hooks and captions…",
    resultNote: "Ozzy writes a fresh set on his own about once a month.",
  },
};

export const NEEDS_FIRST_ADS: Record<AdsBonusKind, string> = {
  website_checkup: "Make your first ads from your website and Ozzy gets started.",
  ad_plan: "Ozzy builds this as soon as you have your first ads.",
  hook_library: "Make your first ads from your website and Ozzy gets started.",
};

export const LOCKED_LINE: Record<AdsBonusKind, string> = {
  website_checkup: "Ozzy reads your website and lists 7 fixes. It comes with Ozzy Ad Department.",
  ad_plan: "Ozzy plans four weeks of ads for you. It comes with Ozzy Ad Department.",
  hook_library: "Ozzy writes 40 hooks and 20 captions for your business. They come with Ozzy Ad Department.",
};

/** One plain line per group of hooks (the group names themselves are already plain in HOOK_LEVEL_LABELS). */
export const HOOK_LEVEL_EXPLAIN: Record<HookLevel, string> = {
  problem_aware: "For people who feel the problem but don't know there's a fix.",
  solution_aware: "For people who are comparing their options.",
  offer: "For people who already know you. Gives them your offer and a reason to act.",
};

export const PLANS_HREF = "/ads/pricing";
export const AREA_LABELS = {
  headline: "Headline",
  offer: "Offer",
  proof: "Proof",
  cta: "Main button",
  speed_mobile: "Speed & phones",
  trust: "Trust",
  form_friction: "Getting in touch",
} as const;

/** "brightsmile.com" from whatever was checked; the text itself when it isn't a web address. */
export function siteName(checkedUrl: string | undefined | null): string | null {
  if (!checkedUrl) return null;
  try {
    return new URL(/^https?:\/\//i.test(checkedUrl) ? checkedUrl : `https://${checkedUrl}`).hostname.replace(/^www\./, "");
  } catch {
    return checkedUrl.slice(0, 80);
  }
}
