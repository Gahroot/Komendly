import { cookies } from "next/headers";
import { AuthShell } from "@/components/hub/auth-shell";
import { OzzyShare } from "@/components/hub/ozzy-share";
import { verifyEmailToken } from "@/lib/ads/lifecycle/tokens";
import { alreadySubmitted, proofPerson } from "@/lib/ads/proof-loop-server";
import { PROOF_COOKIE, proofAnswer } from "@/lib/ads/proof-loop";

// `absolute`: the root template would add " | Komendly". No indexing, and no referrer: the page is only for the person who tapped the email.
export const metadata = { title: { absolute: "How did your ads do?" }, robots: { index: false, follow: false }, referrer: "no-referrer" as const };
export const dynamic = "force-dynamic";

/** The person is known from an HttpOnly cookie (set by /api/ads/proof-checkin), never from this page's address. */
export default async function AdsSharePage({ searchParams }: { searchParams: Promise<{ a?: string }> }) {
  const answer = proofAnswer((await searchParams).a);
  const token = (await cookies()).get(PROOF_COOKIE)?.value ?? "";
  const claims = verifyEmailToken(token, process.env.LIFECYCLE_EMAIL_SECRET ?? "");
  const person = answer && claims?.p === "proof" ? await proofPerson(claims.u) : null;
  const already = person ? await alreadySubmitted(person.workspaceId) : false;
  return (
    <AuthShell>
      <OzzyShare answer={person ? answer : null} firstName={person?.firstName ?? ""} brand={person?.brand ?? ""} runId={person?.runId ?? null} already={already} />
    </AuthShell>
  );
}
