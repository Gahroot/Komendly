"use client";
// Hides its children once `until` has passed in the visitor's browser (cached pages may have been rendered earlier).
import { useEffect, useState } from "react";

export function HideAfter({ until, children }: { until: string; children: React.ReactNode }) {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const ms = new Date(until).getTime() - Date.now();
    if (ms > 2_000_000_000) return; // beyond setTimeout's range: a later render hides it
    const t = setTimeout(() => setHidden(true), Math.max(0, ms));
    return () => clearTimeout(t);
  }, [until]);
  return hidden ? null : <>{children}</>;
}
