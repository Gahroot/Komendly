import { cookies } from "next/headers";
import { AuthShell } from "@/components/hub/auth-shell";
import { OzzyResetPassword } from "@/components/hub/ozzy-reset-password";
import { RESET_COOKIE } from "@/lib/ads/password-reset";
import { resetTokenStatus } from "@/lib/ads/password-reset-server";

// `absolute`: the root template would add " | Komendly".
export const metadata = { title: { absolute: "Choose a new password" }, robots: { index: false, follow: false }, referrer: "no-referrer" as const };

/** The token is in an HttpOnly cookie (set by /api/ads/auth/reset-link), never in this page's address. */
export default async function AdsResetPasswordPage() {
  const token = (await cookies()).get(RESET_COOKIE)?.value ?? "";
  return (
    <AuthShell>
      <OzzyResetPassword status={await resetTokenStatus(token)} />
    </AuthShell>
  );
}
