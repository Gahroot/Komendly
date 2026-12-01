// One-tap "why not" answers for the early fresh-ad email (fresh_m1). Web only (the engine just builds the link).
export const WINBACK_REASONS = [
  { key: "no_time", label: "I don't have time to post ads" },
  { key: "dont_know_how", label: "I don't know how to run ads" },
  { key: "too_expensive", label: "I can't spend money on this right now" },
  { key: "ads_not_right", label: "The ads aren't right for my business" },
  { key: "not_now", label: "Not now, maybe later" },
] as const;

export type WinbackReason = (typeof WINBACK_REASONS)[number]["key"];

export function winbackReason(key: unknown): WinbackReason | null {
  return WINBACK_REASONS.find((r) => r.key === key)?.key ?? null;
}
