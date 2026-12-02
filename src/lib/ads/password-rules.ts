// The one password rule for every ads sign-up and password reset. Pure (no Next, Prisma or Node imports) so the
// browser forms and the API routes check the same thing. Login only needs "not empty": old passwords stay valid.
import { z } from "zod";

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 200;

/** What the sign-up and reset routes enforce. */
export const passwordSchema = z.string().min(PASSWORD_MIN).max(PASSWORD_MAX);

export const PASSWORD_HINT = `At least ${PASSWORD_MIN} characters.`;
export const PASSWORD_TOO_SHORT = `Use at least ${PASSWORD_MIN} characters.`;
export const PASSWORD_TOO_LONG = `Use ${PASSWORD_MAX} characters or fewer.`;

/** Plain-words problem with a new password, or null when it passes `passwordSchema`. */
export function passwordProblem(password: string): string | null {
  if (password.length < PASSWORD_MIN) return PASSWORD_TOO_SHORT;
  if (password.length > PASSWORD_MAX) return PASSWORD_TOO_LONG;
  return null;
}
