// Password-reset tokens: stateless and signed (no table, no schema change).
//   token = base64url(JSON {uid, exp}) + "." + base64url(HMAC-SHA256(secret, `<domain>.<uid>.<exp>.<last 16 chars of passwordHash>`))
// The signature covers the end of the user's CURRENT password hash, so the moment the password changes every older
// link stops verifying (single use), and `exp` ends it after one hour. Pure node:crypto: no Prisma, no Next.
import crypto from "node:crypto";

export const RESET_TTL_SECONDS = 60 * 60;
/**
 * The emailed link goes to /api/ads/auth/reset-link, which swaps the token for this short-lived HttpOnly cookie and redirects to a
 * clean /ads/reset-password. The token therefore never sits in a page address, where the analytics scripts on every page
 * (Meta Pixel, Google Analytics) would send it along with the page URL.
 */
export const RESET_COOKIE = "kmd_pwreset";
export { RESET_LINK_DEAD_MESSAGE, RESET_UNAVAILABLE_MESSAGE } from "./password-reset-text";

const DOMAIN = "ads-password-reset.v1";
const HASH_TAIL = 16;
const MIN_SECRET_LENGTH = 16;
const MAX_TOKEN_LENGTH = 1000;

/** Thrown when no signing secret is configured: callers answer 503 and never fall back to a default. */
export class ResetUnavailableError extends Error {
  constructor() {
    super("password reset secret is not configured");
  }
}

/**
 * The signing secret, read at call time (never at module load: serverless).
 * ADS_PASSWORD_RESET_SECRET if set, else LIFECYCLE_EMAIL_SECRET (the existing secret for signed email links; the
 * HMAC input here is domain-separated so a link signed for another purpose can never verify as a reset token).
 * Null when neither is set or the value is too short to trust.
 */
export function resetSecret(env: Record<string, string | undefined> = process.env): string | null {
  const secret = env.ADS_PASSWORD_RESET_SECRET || env.LIFECYCLE_EMAIL_SECRET;
  return secret && secret.length >= MIN_SECRET_LENGTH ? secret : null;
}

type ResetUser = { id: string; passwordHash: string };

function mac(secret: string, uid: string, exp: number, passwordHash: string): Buffer {
  return crypto.createHmac("sha256", secret).update(`${DOMAIN}.${uid}.${exp}.${passwordHash.slice(-HASH_TAIL)}`).digest();
}

/** A fresh link token for this user, valid for one hour. Throws ResetUnavailableError without a secret. */
export function signResetToken(user: ResetUser, now: Date = new Date(), secret: string | null = resetSecret()): string {
  if (!secret) throw new ResetUnavailableError();
  const exp = Math.floor(now.getTime() / 1000) + RESET_TTL_SECONDS;
  const body = Buffer.from(JSON.stringify({ uid: user.id, exp })).toString("base64url");
  return `${body}.${mac(secret, user.id, exp, user.passwordHash).toString("base64url")}`;
}

/** Shape only (not yet trusted): who the token claims to be for and when it says it ends. */
export function readResetToken(token: string): { uid: string; exp: number } | null {
  if (typeof token !== "string" || token.length > MAX_TOKEN_LENGTH) return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  try {
    const claims = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")) as unknown;
    if (!claims || typeof claims !== "object") return null;
    const { uid, exp } = claims as { uid?: unknown; exp?: unknown };
    if (typeof uid !== "string" || !uid || uid.length > 64 || typeof exp !== "number" || !Number.isInteger(exp)) return null;
    return { uid, exp };
  } catch {
    return null;
  }
}

export type ResetCheck = "ok" | "invalid" | "expired";

/**
 * Is `token` a live reset token for exactly this user (id and current password hash)?
 * "invalid": tampered, for someone else, or the password changed since (already used).
 * "expired": genuine, but older than an hour. Throws ResetUnavailableError without a secret.
 */
export function checkResetToken(token: string, user: ResetUser, now: Date = new Date(), secret: string | null = resetSecret()): ResetCheck {
  if (!secret) throw new ResetUnavailableError();
  const claims = readResetToken(token);
  if (!claims || claims.uid !== user.id) return "invalid";
  const given = Buffer.from(token.split(".")[1] ?? "", "base64url");
  const expected = mac(secret, claims.uid, claims.exp, user.passwordHash);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return "invalid";
  return Math.floor(now.getTime() / 1000) >= claims.exp ? "expired" : "ok";
}
