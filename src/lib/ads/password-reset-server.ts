// Server side of password reset: look up the user behind a token, send the email, change the password.
import { hashPassword } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { appBaseUrl, sendAdsMail } from "./mailer";
import { passwordResetEmail } from "./password-reset-email";
import { checkResetToken, readResetToken, ResetUnavailableError, resetSecret, signResetToken, type ResetCheck } from "./password-reset";
import { SITE_URL } from "@/lib/site";

export type ResetLookup = { status: "ok"; user: { id: string; email: string; name: string | null; passwordHash: string } } | { status: Exclude<ResetCheck, "ok"> };

/** The user a live token belongs to, or why it is dead. Throws ResetUnavailableError without a secret. */
export async function lookupResetToken(token: string, now: Date = new Date()): Promise<ResetLookup> {
  if (!resetSecret()) throw new ResetUnavailableError();
  const claims = readResetToken(token);
  if (!claims) return { status: "invalid" };
  const user = await prisma.user.findUnique({ where: { id: claims.uid }, select: { id: true, email: true, name: true, passwordHash: true } });
  if (!user) return { status: "invalid" };
  const check = checkResetToken(token, user, now);
  return check === "ok" ? { status: "ok", user } : { status: check };
}

/** What the reset page shows before anyone types: a live link, a dead one, or "not available". Never throws. */
export async function resetTokenStatus(token: string | null | undefined): Promise<"ok" | "dead" | "unavailable"> {
  if (!resetSecret()) return "unavailable";
  if (!token) return "dead";
  try {
    return (await lookupResetToken(token)).status === "ok" ? "ok" : "dead";
  } catch {
    return "dead";
  }
}

/** Where the link in the email points: the configured site, never a Host header we were handed. */
export function resetBaseUrl(origin: string, env: Record<string, string | undefined> = process.env): string {
  return env.NODE_ENV === "production" && !env.NEXT_PUBLIC_APP_URL ? SITE_URL : appBaseUrl(origin);
}

/** Email a fresh one-hour link. Callers run this after the response so known and unknown emails answer alike. */
export async function sendPasswordResetEmail(user: { id: string; email: string; name: string | null; passwordHash: string }, origin: string): Promise<void> {
  const base = resetBaseUrl(origin);
  const link = `${base}/api/ads/auth/reset-link?token=${signResetToken(user)}`;
  await sendAdsMail({ to: user.email, ...passwordResetEmail(user.name, link, base) });
}

/**
 * Change the password behind a live token. The write only matches while the password hash is still the one the token
 * was signed for, so two requests can't both win; the user's other sessions are deleted in the same transaction.
 */
export async function completePasswordReset(token: string, newPassword: string, now: Date = new Date()): Promise<{ status: "ok"; userId: string } | { status: "invalid" | "expired" }> {
  const found = await lookupResetToken(token, now);
  if (found.status !== "ok") return found;
  const passwordHash = await hashPassword(newPassword);
  const changed = await prisma.$transaction(async (tx) => {
    const result = await tx.user.updateMany({ where: { id: found.user.id, passwordHash: found.user.passwordHash }, data: { passwordHash } });
    if (result.count !== 1) return false;
    await tx.session.deleteMany({ where: { userId: found.user.id } });
    return true;
  });
  return changed ? { status: "ok", userId: found.user.id } : { status: "invalid" };
}
