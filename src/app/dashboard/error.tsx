"use client";

import { useEffect } from "react";
import { HomeAction, StatusPage, TryAgainButton } from "@/components/ui/status-page";

/** A crash inside /dashboard keeps the menu and shows this in the content area (before, it fell back to the public home page). */
export default function DashboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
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
