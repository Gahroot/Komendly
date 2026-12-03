import type { Awareness } from "@/lib/ads/contracts";

/** Ozzy Studio example videos: public/studio-examples/<id>.mp4 (9:16) with a matching .jpg poster. `start` = seconds to skip. */
export interface StudioExample {
  id: string;
  label: string;
  start?: number;
}

/** Local-business sample videos: kept for the trade-matched tool pages (/tools/animated-video-ad), not shown on /ozzy-studio or /examples. */
const TRADE_VIDEO_EXAMPLES: readonly StudioExample[] = [
  { id: "plumber", label: "Plumber: “Leaking again?”" },
  { id: "landscaper", label: "Landscaper: “More than mowing”" },
  { id: "roofer", label: "Roofer: “My roof’s leaking”" },
  { id: "dentist", label: "Dentist: “I keep putting it off”" },
];

export const STUDIO_EXAMPLES: readonly StudioExample[] = [
  { id: "ozzy-v07", label: "Ozzy Studio: “Their ad moves”", start: 0 },
  { id: "dessert", label: "Dessert shop: “Cookies AND ice cream”" },
  { id: "ad08", label: "Komendly: “What do I even say?”", start: 0 },
  { id: "ad43", label: "Komendly: “Hours on one ad”", start: 5 },
  { id: "ozzy-v10", label: "Ozzy Studio: “Can’t edit video?”", start: 7 },
  { id: "ad53", label: "Komendly: “That’s why we built this”", start: 9 },
];

/** Any sample video by id, including the trade videos not listed in STUDIO_EXAMPLES. */
export const studioExampleById = (id: string): StudioExample | undefined => STUDIO_EXAMPLES.find((e) => e.id === id) ?? TRADE_VIDEO_EXAMPLES.find((e) => e.id === id);

export const studioExampleSrc = (ex: StudioExample) => `/studio-examples/${ex.id}.mp4${ex.start ? `#t=${ex.start}` : ""}`;
export const studioExamplePoster = (ex: StudioExample) => `/studio-examples/${ex.id}.jpg`;

/** Real composed static ads (Ad Packs) from live runs, saved in public/ads/samples. */
export interface AdSample {
  src: string;
  awareness: Awareness;
  angle: string;
  alt: string;
  tilt: string;
}

// Sample ads from real Komendly runs (prod pipeline, 3 Dec 2026) for three FICTIONAL demo online stores; the gallery says so.
// Market pick 3 Dec 2026: online stores. The old local-business samples (ridgeback, maple, coldfront...) stay on disk for other pages.
export const AD_SAMPLES: readonly AdSample[] = [
  { src: "/ads/samples/hearthmoss-ad-1.jpg", awareness: "solution_aware", angle: "Finding a ready-wrapped gift", alt: "Hearthmoss Candle Co. sample ad: At the gift table with a $29 candle Gift Box", tilt: "-0.6deg" },
  { src: "/ads/samples/tumbleroo-ad-1.jpg", awareness: "problem_aware", angle: "Wanting dog treat labels that make sense", alt: "Tumbleroo Pet Treats sample ad: I want dog treats with words I know", tilt: "0.5deg" },
  { src: "/ads/samples/oddgrid-ad-3.jpg", awareness: "problem_aware", angle: "Checking the size range before buying", alt: "Oddgrid Tees sample ad: Does the Moth Club tee come in S to 3XL?", tilt: "-0.4deg" },
  { src: "/ads/samples/hearthmoss-ad-3.jpg", awareness: "solution_aware", angle: "Not able to pick just one scent", alt: "Hearthmoss Candle Co. sample ad: Can't pick a candle scent? Try the $36 Fireside Trio", tilt: "0.6deg" },
  { src: "/ads/samples/tumbleroo-ad-3.jpg", awareness: "solution_aware", angle: "Wanting single-ingredient treats", alt: "Tumbleroo Pet Treats sample ad: At the dog treat jar, reach for just sweet potato", tilt: "-0.5deg" },
  { src: "/ads/samples/oddgrid-ad-1.jpg", awareness: "solution_aware", angle: "Looking closely at the print before checkout", alt: "Oddgrid Tees sample ad: At graphic tee checkout you zoom in on the print", tilt: "0.4deg" },
  { src: "/ads/samples/hearthmoss-ad-4.jpg", awareness: "problem_aware", angle: "Wanting a room to feel like spring", alt: "Hearthmoss Candle Co. sample ad: Wish this room felt more like spring?", tilt: "-0.6deg" },
  { src: "/ads/samples/tumbleroo-ad-2.jpg", awareness: "problem_aware", angle: "Checking treats for one ingredient", alt: "Tumbleroo Pet Treats sample ad: Checking dog treats for a certain ingredient?", tilt: "0.5deg" },
  { src: "/ads/samples/oddgrid-ad-2.jpg", awareness: "problem_aware", angle: "Unsure which size to order", alt: "Oddgrid Tees sample ad: I want that graphic tee in just the right size.", tilt: "-0.4deg" },
  { src: "/ads/samples/hearthmoss-ad-2.jpg", awareness: "problem_aware", angle: "Wanting a fall mood at home", alt: "Hearthmoss Candle Co. sample ad: For a fall mood, I want a Cedar & Smoke candle", tilt: "0.6deg" },
];
