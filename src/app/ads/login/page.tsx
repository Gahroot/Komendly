import { Suspense } from "react";
import { AuthShell } from "@/components/hub/auth-shell";
import { OzzyAuth } from "@/components/hub/ozzy-auth";

// `absolute`: the root template would add " | Komendly".
export const metadata = { title: { absolute: "Sign in" }, robots: { index: false, follow: true } };

/** The ads sign-in: "Create an account" goes to /ads/signup and, with no ?next, you land on /ads/app. */
export default function AdsLoginPage() {
  return (
    <AuthShell>
      <Suspense fallback={<div className="min-h-[60vh]" />}>
        <OzzyAuth mode="login" ads />
      </Suspense>
    </AuthShell>
  );
}
