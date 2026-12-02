"use client";

import { track } from "@/lib/analytics/track";

/** A live customer video. Nothing loads until it is played (preload none); one GA4 event per play. */
export function ProofClip({ id, placement }: { id: string; placement: string }) {
  return (
    <video
      src={`/api/ads/proof-video/${id}`}
      controls
      playsInline
      preload="metadata"
      className="aspect-[9/16] w-full max-w-[220px] shrink-0 rounded-xl bg-black object-cover"
      onPlay={(e) => { if (e.currentTarget.currentTime < 1) track("proof_video_play", { proof: id, placement }); }}
    />
  );
}
