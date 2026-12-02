import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/hub/auth-shell";
import { OzzyAuth } from "@/components/hub/ozzy-auth";
import { ADS_HOME, adsSafeNext } from "@/lib/ads/auth-flow";
import { getCurrentUser } from "@/lib/auth";

// `absolute`: the root template would add " | Komendly".
export const metadata = { title: { absolute: "Sign in" }, robots: { index: false, follow: true } };

/** The ads sign-in: "Create an account" goes to /ads/signup and, with no ?next, you land on /ads/app. Already signed in: skip the form. */
export default async function AdsLoginPage({ searchParams }: { searchParams: Promise<{ next?: string; redirect?: string }> }) {
  const { next, redirect: legacyNext } = await searchParams;
  if (await getCurrentUser()) redirect(adsSafeNext(next ?? legacyNext, ADS_HOME));
  return (
    <AuthShell>
      <Suspense fallback={<div className="min-h-[60vh]" />}>
        <OzzyAuth mode="login" ads />
      </Suspense>
    </AuthShell>
  );
}
