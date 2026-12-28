// Ozzy's ad check: one big question at a time, then an answer from the owner's own numbers (src/lib/ads/ozzy-check.ts).
// The front door for service businesses. Closed (404) until the flag sys_ozzy_check is on, except with a preview link (?key=).
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DeviceCookie } from "@/components/ads/device-cookie";
import { OzzyCheck } from "@/components/ads/ozzy-check";
import { TrackOnMount } from "@/components/analytics/track-on-mount";
import { fraunces } from "@/components/studio/fonts";
import { StudioBackdrop } from "@/components/studio/studio-backdrop";
import { StudioRoot } from "@/components/studio/studio-spell";
import { checkOpen } from "@/lib/ads/ozzy-check-server";
import "@/components/studio/studio.css";

const TITLE = "Are your ads actually making you money?";
const DESCRIPTION = "Answer six quick questions about your business and Ozzy shows you what your ads really cost you, and what to fix first. Free.";

export const metadata: Metadata = {
  title: TITLE, description: DESCRIPTION, alternates: { canonical: "/check-my-ads" }, robots: { index: false, follow: true },
  openGraph: { title: TITLE, description: DESCRIPTION, url: "/check-my-ads" },
};

export default async function CheckMyAdsPage({ searchParams }: { searchParams: Promise<{ key?: string | string[] }> }) {
  const { key } = await searchParams;
  const open = await checkOpen(key);
  if (!open) notFound();
  return (
    <StudioRoot className={`${fraunces.variable} relative isolate min-h-screen`}>
      <StudioBackdrop />
      <DeviceCookie />
      <TrackOnMount event="landing_view" params={{ page: "check-my-ads" }} />
      <OzzyCheck title={TITLE} previewKey={open === "preview" && typeof key === "string" ? key : undefined} />
    </StudioRoot>
  );
}
