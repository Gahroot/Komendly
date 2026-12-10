// Alerts: the owner's choice to be emailed when Ozzy needs them. Pure and client-safe.
// ONLY the setting exists. ALERTS_SENDING stays false until Nolan says go (and a sender plus its EMERGENCY_FLAGS entry exist),
// so the card says plainly that nothing is sent yet.
import { askLine, type ProposalProps } from "./approvals";

export const ALERTS_PREF_EVENT = "ozzy_alerts_pref";
export const ALERTS_SENDING = false;

export type AlertsPref = "email" | "off";

export function parseAlertsPref(props: unknown): AlertsPref | null {
  const m = (props as { mode?: unknown } | null)?.mode;
  return m === "email" || m === "off" ? m : null;
}

/** What an alert would be about. Email only, never marketing. */
export const ALERT_REASONS = [
  "Ozzy needs your OK on something",
  "Your ads stopped at your monthly limit",
  "Facebook needs to be reconnected",
] as const;

export interface AlertExample {
  /** True when this is a real ask waiting for the owner, false for a made-up example (the card says which). */
  real: boolean;
  subject: string;
  line: string;
  button: string;
}

/** The message the owner would get. A real waiting ask when there is one, otherwise a clearly labelled example. */
export function alertExample(pending: Pick<ProposalProps, "headline" | "spentMinor" | "currency" | "resultKind" | "windowDays"> | null): AlertExample {
  if (pending) return { real: true, subject: "Ozzy needs your OK", line: askLine(pending), button: "OK, do it" };
  return {
    real: false,
    subject: "Ozzy needs your OK",
    line: askLine({ headline: "Spring sale", spentMinor: 2400, currency: "USD", resultKind: "sales", windowDays: 7 }),
    button: "OK, do it",
  };
}
