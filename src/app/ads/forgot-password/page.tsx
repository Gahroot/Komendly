import { AuthShell } from "@/components/hub/auth-shell";
import { OzzyForgotPassword } from "@/components/hub/ozzy-forgot-password";

// `absolute`: the root template would add " | Komendly".
export const metadata = { title: { absolute: "Reset your password" }, robots: { index: false, follow: false } };

export default function AdsForgotPasswordPage() {
  return (
    <AuthShell>
      <OzzyForgotPassword />
    </AuthShell>
  );
}
