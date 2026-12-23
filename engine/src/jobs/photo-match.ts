// Match site photos to ad copy by what each photo shows (asset.shows, written by the vision step at extraction).
// Multi-product stores: an ad about a hoodie must not get the bag photo. Assets without `shows` score 0 (old profiles behave as before).

const STOP = new Set("the and for with your you that this from into are its his her our their one new get shop see now all any not but has have can will out off over under what when who how why more most just than then them they was were been being photo image picture showing shows product".split(" "));

function words(s: string): Set<string> {
  const out = new Set<string>();
  for (const w of s.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    if (w.length < 3 || STOP.has(w)) continue;
    out.add(w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
  }
  return out;
}

/** Number of distinct content words the photo's description shares with the ad's text. */
export function photoMatch(shows: string | undefined, text: string): number {
  if (!shows) return 0;
  const t = words(text);
  let n = 0;
  for (const w of words(shows)) if (t.has(w)) n++;
  return n;
}

/** The ad text a photo has to fit. */
export function adText(s: { headline: string; hook: string; angle: string; body?: string | null; visual: { concept: string } }): string {
  return [s.headline, s.hook, s.angle, s.body ?? "", s.visual.concept].join(" ");
}
