"use client";
/* eslint-disable @next/next/no-img-element -- presigned bucket URLs via redirect; next/image can't optimise them */
import { useEffect, useState } from "react";
import { logoNeedsDarkTile } from "@/lib/ads/logo-tone";

/**
 * Brand logo on a tile. The tile is light, so dark logos (black wordmarks) stay readable; a light-on-transparent logo gets a dark tile
 * once we have looked at it (until then, and whenever the picture can't be read, it is light).
 */
export function BrandAvatar({ name, logoUrl, size = "md" }: { name: string; logoUrl: string | null; size?: "md" | "lg" }) {
  const dim = size === "lg" ? "h-14 min-w-14 max-w-40" : "size-10";
  // Which logo the answer is about, so a changed logo starts on the light tile again until it has been looked at.
  const [looked, setLooked] = useState<{ url: string; dark: boolean } | null>(null);
  useEffect(() => {
    if (!logoUrl) return;
    let live = true;
    void logoNeedsDarkTile(logoUrl).then((dark) => live && setLooked({ url: logoUrl, dark }));
    return () => {
      live = false;
    };
  }, [logoUrl]);
  const darkTile = looked !== null && looked.url === logoUrl && looked.dark;
  return logoUrl ? (
    <img
      src={logoUrl}
      alt={`${name} logo`}
      data-tile={darkTile ? "dark" : "light"}
      className={`${dim} shrink-0 rounded-xl border object-contain p-1 ${darkTile ? "border-white/10 bg-neutral-800" : "border-black/10 bg-white"}`}
    />
  ) : (
    <div className={`${dim} flex shrink-0 items-center justify-center rounded-xl border bg-muted text-sm font-semibold`} aria-hidden>
      {name.slice(0, 1).toUpperCase()}
    </div>
  );
}
