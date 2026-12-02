"use client";

import { useEffect } from "react";
import { HomeAction, StatusPage, TryAgainButton } from "@/components/ui/status-page";

/** Errors inside the ads area stay inside it (the night sky is already around us): Try again, or back to my ads. */
export default function AdsError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <StatusPage title="That didn't work" message="It was on our side, not yours. Your ads and credits are safe.">
      <TryAgainButton onClick={() => reset()} />
      <HomeAction variant="secondary" />
    </StatusPage>
  );
}
