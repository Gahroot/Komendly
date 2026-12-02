// Pure helpers for the Ad Coach screen: example questions, plain words for ad-report terms, the one-line locked copy.
import { COACH_LIMITS } from "@/lib/ads/coach/contracts";

/** Tappable examples in the empty state. They only fill the optional note box; nothing is sent until the owner adds screenshots and taps Check my ads. */
export const COACH_EXAMPLE_QUESTIONS = [
  "Which of my ads should I keep?",
  "Why did my ad get few clicks?",
  "What should I post this week?",
  "Which ad should I switch off?",
] as const;

/** Tap once to fill the note, tap the same one again to clear it. Never longer than the note limit. */
export function pickQuestion(current: string, question: string): string {
  if (current.trim() === question) return "";
  return question.slice(0, COACH_LIMITS.noteMax);
}

/** Ad-report words an owner may not know, said in everyday words. Applied to what Ozzy's verdict shows, never to stored data. */
export function plainWords(text: string): string {
  return text
    .replace(/(\d+(?:\.\d+)?)\s*x\s+frequency/gi, "seen $1 times by each person")
    .replace(/\bfrequency\b/gi, "times seen")
    .replace(/\bCTR\b/g, "click rate")
    .replace(/\bROAS\b/g, "money back per $1 spent")
    .replace(/\bCPC\b/g, "cost per click")
    .replace(/\bCPM\b/g, "cost per 1,000 views");
}

export const COACH_COPY = {
  title: "How are your ads doing?",
  line: "Show Ozzy a screenshot of your ad results. He tells you, in plain words, which ads to keep and which to switch off.",
  notPostedLine: "Haven't posted yet?",
  notPostedLink: "Here's how",
  steps: ["Open your ad results in Meta Ads Manager.", "Take a screenshot (or export a CSV or Excel report).", "Add it here and Ozzy reads it for you."],
  sampleLocked: "Daily check-ups for your own ads come with Ozzy Ad Department.",
  exampleToggle: "See an example check-up",
  freeUsed: "You've used your free check-up. More check-ups come with Ozzy Ad Department.",
  dailyLimit: `That's ${COACH_LIMITS.perDay} check-ups today. Ozzy will be ready for more tomorrow.`,
  oneFreeNote: "Your plan includes one free check-up. Daily check-ups come with Ozzy Ad Department.",
  limitsHint: `Up to ${COACH_LIMITS.maxScreenshots} screenshots, or one CSV or Excel report.`,
  queued: "Ozzy has your files and is about to start.",
  working: "Ozzy is reading your ads and comparing them.",
  uploading: "Sending your files to Ozzy…",
  failedTitle: "Ozzy couldn't read that one.",
  failedTip: "Try a clearer screenshot with the numbers big enough to read, or send a CSV report instead.",
  moreHelp: "Makes 5 new ads from your winner, on your website. It counts like any other pack of ads.",
  plansLabel: "See the plans",
  plansHref: "/ads/pricing",
} as const;
