// "Save your ads" on a phone: the pictures an owner may have, as same-site addresses the page can read and hand to the phone's
// save sheet (the storage addresses don't allow that). Facebook's built-in browser is handled by save-link-server.ts. Server only.
import { signEmailToken } from "./lifecycle/tokens";
import { saveFileName } from "./export-names";
import type { RunView } from "./run-types";

export interface SaveItem { id: string; adId: string; ratio: string; src: string; name: string; headline: string; width: number; height: number }

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
const HOURS = 12;

/** Ready pictures the owner can open today, picks first. Locked ads are never in it (run-view gives them no files). */
export function saveItems(run: Pick<RunView, "ads">, now = new Date()): SaveItem[] {
  const secret = process.env.LIFECYCLE_EMAIL_SECRET ?? "";
  if (!secret) return [];
  const e = Math.floor(now.getTime() / 1000) + HOURS * 3600;
  return run.ads
    .filter((a) => a.status === "ready" && !a.locked)
    .sort((a, b) => Number(b.pick ?? false) - Number(a.pick ?? false) || a.index - b.index)
    .flatMap((a) => a.assets.flatMap((s) => {
      const ext = EXT[s.mime];
      return ext ? [{
        id: s.id, adId: a.id, ratio: s.ratio, width: s.width, height: s.height, headline: a.headline,
        src: `/api/ads/email-img/${signEmailToken({ p: "img", a: s.id, e }, secret)}`,
        name: saveFileName({ headline: a.headline, ratio: s.ratio, ext, adNumber: a.index + 1 }),
      }] : [];
    }));
}
