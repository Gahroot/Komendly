"use client";

import { useState } from "react";
import Image from "next/image";
import { Play } from "lucide-react";
import { track } from "@/lib/analytics/track";
import { PROOF, proofEmbedUrl, type ProofKey } from "@/lib/ads/proof";
import { cn } from "@/lib/utils";

/**
 * A short real video with who it is. Nothing from Vimeo loads until the visitor taps play, so the page stays light and no
 * third-party cookies are set by merely visiting. `placement` says where it sits (one GA4 event per play).
 */
export function ProofCard({ who, placement, className }: { who: ProofKey; placement: string; className?: string }) {
  const p = PROOF[who];
  const [playing, setPlaying] = useState(false);
  const play = () => {
    setPlaying(true);
    track("proof_video_play", { proof: p.key, placement });
  };
  return (
    <figure className={cn("glass mx-auto flex max-w-2xl gap-4 rounded-2xl p-4 sm:gap-6 sm:p-5", playing ? "flex-col items-center sm:flex-row sm:items-start" : "items-center", className)} data-proof={p.key} data-proof-placement={placement}>
      <div className={cn("relative aspect-[9/16] shrink-0 overflow-hidden rounded-xl bg-black", playing ? "w-full max-w-[280px] sm:w-[220px]" : "w-[38%] max-w-[170px] sm:w-[190px]")}>
        {playing ? (
          <iframe
            src={proofEmbedUrl(p)}
            title={`${p.name}, ${p.seconds} seconds`}
            allow="autoplay; fullscreen; picture-in-picture"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            className="absolute inset-0 size-full border-0"
          />
        ) : (
          <button type="button" onClick={play} aria-label={`Play the ${p.seconds}-second video from ${p.name}`} className="group absolute inset-0 block size-full">
            <Image src={p.poster} alt="" fill sizes="190px" className="object-cover" />
            <span className="absolute inset-0 bg-black/20 transition-colors group-hover:bg-black/10" aria-hidden />
            <span className="absolute left-1/2 top-1/2 inline-flex size-12 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-[var(--studio-gold)] text-black shadow-lg" aria-hidden>
              <Play className="size-5 translate-x-0.5 fill-current" />
            </span>
            <span className="absolute inset-x-0 bottom-2 text-center text-[11px] font-semibold text-white drop-shadow">Watch · {p.seconds} sec</span>
          </button>
        )}
      </div>
      <figcaption className="min-w-0 space-y-2">
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--studio-gold)]">{p.eyebrow}</p>
        {p.quote && <blockquote className="font-display text-balance text-lg font-medium leading-snug sm:text-xl">“{p.quote}”</blockquote>}
        <p className="text-sm"><span className="font-semibold">{p.name}</span><span className="text-muted-foreground">, {p.who}</span></p>
        {p.note && <p className="text-xs text-muted-foreground">{p.note}</p>}
      </figcaption>
    </figure>
  );
}
