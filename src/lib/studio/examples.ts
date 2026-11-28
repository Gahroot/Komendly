import type { Awareness } from "@/lib/ads/contracts";

/** Ozzy Studio example videos: public/studio-examples/<id>.mp4 (9:16) with a matching .jpg poster. `start` = seconds to skip. */
export interface StudioExample {
  id: string;
  label: string;
  start?: number;
}

export const STUDIO_EXAMPLES: readonly StudioExample[] = [
  { id: "ozzy-v07", label: "Ozzy Studio: “Their ad moves”", start: 0 },
  { id: "dessert", label: "Dessert shop: “Cookies AND ice cream”" },
  { id: "ad08", label: "Komendly: “What do I even say?”", start: 0 },
  { id: "plumber", label: "Plumber: “Leaking again?”" },
  { id: "landscaper", label: "Landscaper: “More than mowing”" },
  { id: "ad43", label: "Komendly: “Hours on one ad”", start: 5 },
  { id: "roofer", label: "Roofer: “My roof’s leaking”" },
  { id: "ozzy-v10", label: "Ozzy Studio: “Can’t edit video?”", start: 7 },
  { id: "dentist", label: "Dentist: “I keep putting it off”" },
  { id: "ad53", label: "Komendly: “That’s why we built this”", start: 9 },
];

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

export const AD_SAMPLES: readonly AdSample[] = [
  { src: "/ads/samples/ridgeback-ad-3.jpg", awareness: "problem_aware", angle: "Wanting a free roof inspection after a storm", alt: "Ridgeback Roofing ad: After the storm, book a free roof inspection", tilt: "-0.6deg" },
  { src: "/ads/samples/maple-ad-2.jpg", awareness: "problem_aware", angle: "A chipped tooth that needs an emergency slot", alt: "Maple Lane Family Dental ad: A chipped tooth calls for an emergency dental slot", tilt: "0.5deg" },
  { src: "/ads/samples/fernwood-ad-1.jpg", awareness: "problem_aware", angle: "Wanting to enjoy the yard instead of mowing it", alt: "Fernwood Yard & Garden ad: I'd rather sit outside than mow again", tilt: "-0.4deg" },
  { src: "/ads/samples/coldfront-ad-3.jpg", awareness: "problem_aware", angle: "A furnace breaking down at dinnertime", alt: "Coldfront Heating & Air ad: Dinnertime is no time for a furnace breakdown", tilt: "0.6deg" },
  { src: "/ads/samples/maxteriors-ad-0.jpg", awareness: "problem_aware", angle: "Wanting holiday lights without another climb up the ladder", alt: "Maxteriors ad: I want the lights, not another trip up the ladder", tilt: "-0.5deg" },
  { src: "/ads/samples/saltwater-ad-5.jpg", awareness: "solution_aware", angle: "Comparing chemical peels across too many tabs", alt: "Saltwater Aesthetics med spa ad: Three tabs open and still comparing chemical peels?", tilt: "0.4deg" },
  { src: "/ads/samples/gearhouse-ad-3.jpg", awareness: "problem_aware", angle: "The oil change still on the Saturday to-do list", alt: "Gearhouse Auto Repair ad: Saturday morning and the oil change is still on the list", tilt: "-0.6deg" },
  { src: "/ads/samples/ridgeback-ad-2.jpg", awareness: "problem_aware", angle: "A dripping skylight that needs repair", alt: "Ridgeback Roofing ad: Can that dripping skylight be repaired?", tilt: "0.5deg" },
  { src: "/ads/samples/coldfront-ad-2.jpg", awareness: "problem_aware", angle: "Warm air from the vents in summer", alt: "Coldfront Heating & Air ad: Does warm air mean it's time for AC repair?", tilt: "-0.4deg" },
  { src: "/ads/samples/gearhouse-ad-4.jpg", awareness: "solution_aware", angle: "Seeing the price before approving a repair", alt: "Gearhouse Auto Repair ad: Can I see the price before approving AC repair?", tilt: "0.6deg" },
  { src: "/ads/samples/maple-ad-3.jpg", awareness: "problem_aware", angle: "Putting off a dental checkup month after month", alt: "Maple Lane Family Dental ad: Another month passes with a dental checkup unbooked", tilt: "-0.5deg" },
  { src: "/ads/samples/yaatuber-ad-6.jpg", awareness: "problem_aware", angle: "Realizing the important click is hard for viewers to see", alt: "Yaatuber ad: One tiny click. More editing.", tilt: "0.4deg" },
];
