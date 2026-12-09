// Kly gift-page experiment "landing" (docs/exec/experiments/kly-one-tap-claim.md). Pure TS, no imports: copied into
// kly/ (Dockerfile) and read by the web gift page + /api/outbound/one-tap. Kly stamps the lead's KlyArm "landing" arm
// at its first send with a stable 50/50 split; the gift page reads it back from lead.armIds. Not a bandit dimension:
// the split stays fixed until the pre-declared decision rule in the doc says otherwise.

export const LANDING_DIMENSION = "landing" as const;
export const LANDING_CONTROL = "control";
export const LANDING_ONE_TAP = "one-tap";
export const LANDING_KEYS = [LANDING_CONTROL, LANDING_ONE_TAP] as const;
export type LandingKey = (typeof LANDING_KEYS)[number];
/** Salt: a new experiment on the same leads gets a new salt, so its split is independent of this one. */
export const LANDING_SALT = "landing-v1";

/** FNV-1a 32-bit. */
function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Stable 50/50 assignment by lead id: the same lead always gets the same arm. */
export function landingArmFor(leadId: string): LandingKey {
  return fnv1a(`${LANDING_SALT}:${leadId}`) % 2 === 0 ? LANDING_CONTROL : LANDING_ONE_TAP;
}

export function isLandingKey(v: unknown): v is LandingKey {
  return typeof v === "string" && (LANDING_KEYS as readonly string[]).includes(v);
}

/** "jane@acme.com" -> "j***@acme.com" (shown on the one-tap button so the owner knows which inbox gets the account). */
export function maskEmail(email: string): string {
  const [local = "", domain = ""] = email.trim().toLowerCase().split("@");
  if (!local || !domain) return "your email";
  return `${local[0]}${local.length > 1 ? "***" : ""}@${domain}`;
}
