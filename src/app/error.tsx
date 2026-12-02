"use client";

import { useEffect } from "react";
import { HomeAction, StatusPage, TryAgainButton } from "@/components/ui/status-page";
import "@/components/studio/studio.css";

/** Last-resort screen for any page without its own error screen: nothing technical shown, Try again + the way home. */
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <StatusPage standalone title="That didn't work" message="It was on our side, not yours. Please try again.">
      <TryAgainButton onClick={() => reset()} />
      <HomeAction variant="secondary" />
    </StatusPage>
  );
}
