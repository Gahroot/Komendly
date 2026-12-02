// Plain-language copy for /ads (shared by client components; no server imports).
import { UNLOCK_PACK } from "./billing-config";
import type { AdGoalValue, Awareness } from "./contracts";

export const AWARENESS_INFO: Record<Awareness, { label: string; explain: string }> = {
  unaware: { label: "Catches attention", explain: "For people who aren't thinking about this yet. Starts with a story or a surprising fact." },
  problem_aware: { label: "Names the problem", explain: "For people who feel the problem but don't know there's a fix. Says it in their words." },
  solution_aware: { label: "Shows why you're better", explain: "For people comparing options. Shows why your way works best." },
  product_aware: { label: "Answers doubts", explain: "For people who know you but aren't sure yet. Answers their worries with proof." },
  most_aware: { label: "Ready to buy", explain: "For people who are ready to buy. Gives the offer and a reason to act." },
};

/** Ad sizes in plain words (keys are the internal ratios). */
export const RATIO_LABELS: Record<string, string> = { "4:5": "Feed", "1:1": "Square", "9:16": "Stories" };
export const ratioLabel = (r: string): string => (RATIO_LABELS[r] ? `${RATIO_LABELS[r]} (${r})` : r);

/** The one label for the $9 unlock, on every surface of the pack page (card, button, locked tiles). */
export const UNLOCK_PRICE_LABEL = `$${UNLOCK_PACK.priceCents / 100}`;
export const UNLOCK_BUTTON_LABEL = `Unlock for ${UNLOCK_PRICE_LABEL}`;

export const GOAL_LABELS: Record<AdGoalValue, string> = {
  auto: "Let Ozzy choose",
  leads: "Leads",
  sales: "Sales",
  awareness: "Awareness",
  traffic: "Traffic",
  app_installs: "App installs",
};

/** The goal in the owner's words, for the "check what Ozzy found" screen (the keys stay the internal goal values). */
export const GOAL_PLAIN: Record<AdGoalValue, string> = {
  auto: "Let Ozzy choose",
  leads: "Get enquiries",
  sales: "Sell online",
  awareness: "Be seen",
  traffic: "Send visitors to your site",
  app_installs: "Get app installs",
};

export const TRIAL_REASON_MESSAGES: Record<string, string> = {
  domain_used: "Someone at your company already used the free ad pack for this website. It's one free pack per business. Log in to that account, or pick a plan to make more ads for it.",
  device_used: "A free trial was already used on this device. Pick a plan to keep going.",
  ip_used: "A free trial was already used from this network. Pick a plan to keep going.",
  disposable_email: "Free trials need a permanent email address. Sign up with your work or personal email.",
  suspended: "This account is suspended. Contact support if you think this is a mistake.",
  blocked_url: "We can't make ads for this website.",
  trial_used: "You've used your free trial. Pick a plan to generate more ads.",
};
