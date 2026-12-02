// Real people on video, shown on the site. Pure data + one URL builder (no React), so tests can read it.
// Rules: the words are quoted as given (never reworded); a result claim always carries its own-result note; the founder is
// always labelled as the founder (he is not an independent customer).

export type ProofKey = "max" | "nolan";

export type ProofPerson = {
  key: ProofKey;
  /** Vimeo video id and, for unlisted videos only, the private link key (it is part of the public embed URL, not a secret). */
  vimeoId: string;
  vimeoHash: string | null;
  seconds: number;
  /** 9:16 still from the video, served from /public. */
  poster: string;
  name: string;
  /** What the viewer is told about who this is. */
  who: string;
  /** Quoted words, shown only when we have them as given. */
  quote: string | null;
  /** The plain line that must sit with the quote. */
  note: string | null;
  eyebrow: string;
};

export const PROOF: Record<ProofKey, ProofPerson> = {
  max: {
    key: "max",
    vimeoId: "1252037135",
    vimeoHash: null,
    seconds: 11,
    poster: "/proof/max-poster.jpg",
    name: "Max Sherrod",
    who: "Maxteriorslighting.com, Birmingham, MI",
    quote: "We actually closed, within 24 hours, $5000 worth of business.",
    note: "Max's own result, with ads made in Komendly. We can't promise the same.",
    eyebrow: "A customer, in his own words",
  },
  nolan: {
    key: "nolan",
    vimeoId: "1252037446",
    vimeoHash: "337f5f110a",
    seconds: 26,
    poster: "/proof/nolan-poster.jpg",
    name: "Nolan",
    who: "Founder of Komendly. Running ads for his own business with it.",
    quote: null,
    note: null,
    eyebrow: "From the founder",
  },
};

/** The player address. `dnt=1` keeps Vimeo from setting tracking cookies on our pages; autoplay is fine because it only loads after a tap. */
export function proofEmbedUrl(p: Pick<ProofPerson, "vimeoId" | "vimeoHash">): string {
  const q = new URLSearchParams();
  if (p.vimeoHash) q.set("h", p.vimeoHash);
  q.set("autoplay", "1");
  q.set("dnt", "1");
  q.set("title", "0");
  q.set("byline", "0");
  q.set("portrait", "0");
  q.set("playsinline", "1");
  return `https://player.vimeo.com/video/${p.vimeoId}?${q.toString()}`;
}

/** The one-line form of a quote, for places with no room for a video (the pack page). */
export function proofQuoteLine(p: ProofPerson): string | null {
  return p.quote ? `“${p.quote}” ${p.name}, ${p.who}.` : null;
}
