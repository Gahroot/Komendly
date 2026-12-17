import type { Ratio } from "@/lib/ads/contracts";

export type DemoTopic = "pack" | "sizes" | "studio";

/** Return only a topic. Never interpolate the question (including any pasted URL) into a demo. */
export function matchQuestionDemo(question: string): DemoTopic | null {
  const text = question.slice(0, 1200).normalize("NFKC").toLowerCase()
    .replace(/\S+@\S+|(?:https?:\/\/|www\.)\S+/g, " ")
    .replace(/[-‑–—\s]+/g, " ");

  // Testimonials and account support have no equivalent demo here.
  if (/\b(testimonials?|refunds?|cancel(?:ling|lation)?|invoices?|billing)\b/.test(text)) return null;
  // A specified output is more useful than the source (e.g. “9:16 video from my site”).
  if (/\b(ozzy studio|videos?|reels?|hype ads?|logo animation|animate my logo)\b/.test(text)) return "studio";
  if (/\b(4\s*[:x×/]\s*5|1\s*[:x×/]\s*1|9\s*[:x×/]\s*16|aspect ratios?)\b/.test(text)) return "sizes";
  if (/\b(resiz(?:e|ing)|stories|square ads?|ad (?:sizes?|formats?|dimensions?)|(?:different|all|multiple) (?:sizes|formats|dimensions))\b/.test(text)) return "sizes";
  if (/\b(?:sizes|formats|dimensions)\b/.test(text) && /\b(ads?|feed|instagram|facebook)\b/.test(text)) return "sizes";
  if (/\b(without|no|don['’]t have|do not have) (?:a |my )?(?:(?:web ?)?site|url)\b/.test(text)) return null;
  if (/\b(ad packs?|website2ads|from (?:a |my |our |the )?(?:(?:web ?)?site|url|link))\b/.test(text)) return "pack";
  if (/\b((?:web ?)?site|url|landing page|homepage)\b/.test(text) && /\b(ads?|ozzy|use|paste|scan|read|brand|logo|colou?rs?)\b/.test(text)) return "pack";
  return null;
}

// Invented addresses for the two local demo sites. Only static artwork is loaded.
export const DEMO_SITES = [
  {
    name: "Coldfront Heating & Air", address: "coldfront.example",
    logo: "/demo-sites/coldfront-heating-air/logo.svg",
    offer: "AC and heating repair", audience: "Homeowners in Raleigh",
    image: "/ads/samples/coldfront-ad-2.jpg", headline: "Does warm air mean it’s time for AC repair?",
    action: "Ask about AC repair",
  },
  {
    name: "Maple Lane Family Dental", address: "maplelane.example",
    logo: "/demo-sites/maple-lane-dental/logo.svg",
    offer: "Same-day emergency dental visits", audience: "Families in Columbus",
    image: "/ads/samples/maple-ad-2.jpg", headline: "A chipped tooth calls for an emergency dental slot",
    action: "Request an emergency slot",
  },
];

export const DEMO_SIZES: { ratio: Ratio; image: string; alt: string }[] = [
  { ratio: "4:5", image: "/ads/samples/nightshift-ad-1-4x5.jpg", alt: "Nightshift: A sleep plan that follows your rota, not 9 to 5" },
  { ratio: "1:1", image: DEMO_SITES[0].image, alt: DEMO_SITES[0].headline },
  { ratio: "9:16", image: "/ads/samples/nightshift-ad-0-9x16.jpg", alt: "Nightshift: If I fall asleep right now, I’ll still get five hours" },
];

export const STUDIO_SAMPLE = {
  poster: "/studio-examples/dessert.jpg", video: "/studio-examples/dessert.mp4",
  scenes: [
    { at: 1, label: "Opening question" },
    { at: 5, label: "Stack the cookies" },
    { at: 6.6, label: "Show the sandwich" },
  ],
};
