"use client";
// "Join the waitlist" for Growth Autopilot (paused for sale). Signed-in: one POST, then a confirmation line. Signed-out
// (the API answers 401): sign up, then come back to /pricing?waitlist=1 which joins automatically. Never a buy button.
import { useEffect, useRef, useState } from "react";

type State = "idle" | "working" | "joined" | "error";

export function AutopilotWaitlistButton({ returnPath = "/pricing" }: { returnPath?: string }) {
  const [state, setState] = useState<State>("idle");
  const auto = useRef(false);

  async function post(): Promise<State | "signup"> {
    const r = await fetch("/api/ads/autopilot-waitlist", { method: "POST" }).catch(() => null);
    if (r?.status === 401) return "signup";
    return r?.ok ? "joined" : "error";
  }
  async function join() {
    setState("working");
    const next = await post();
    if (next === "signup") window.location.href = `/ads/signup?next=${encodeURIComponent(`${returnPath}?waitlist=1`)}`;
    else setState(next);
  }

  useEffect(() => {
    if (auto.current || new URLSearchParams(window.location.search).get("waitlist") !== "1") return;
    auto.current = true;
    void post().then((next) => {
      if (next === "signup") window.location.href = `/ads/signup?next=${encodeURIComponent(`${returnPath}?waitlist=1`)}`;
      else setState(next);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once on mount
  }, []);

  if (state === "joined") return <p role="status" className="mt-3 text-sm font-medium text-[var(--studio-gold)]">You&apos;re on the waitlist. You&apos;ll hear first when Growth Autopilot opens.</p>;
  return (
    <div className="mt-3">
      <button type="button" onClick={join} disabled={state === "working"} data-pricing-plan="autopilot_waitlist" className="inline-flex h-11 items-center justify-center rounded-xl border border-border px-5 text-sm font-semibold text-foreground transition-colors hover:bg-accent disabled:opacity-60">
        {state === "working" ? "Joining…" : "Join the waitlist"}
      </button>
      {state === "error" ? <p role="alert" className="mt-2 text-xs text-destructive">That didn&apos;t work. Please try again.</p> : null}
    </div>
  );
}
