/**
 * Ozzy's showcase films (public/demo-films): silent, words on screen, real screens on a sample account.
 * Shown on the Studio home card and in the changelog. `about` doubles as the text version for people who can't see the film.
 */
export interface OzzyFilm {
  id: string;
  title: string;
  about: string;
  seconds: number;
  /** This entry IS the upright version. */
  tall?: boolean;
  /** Length of the upright cut (`<id>-9x16`, or the tour's own file). Unset = there is none. */
  tallSeconds?: number;
  /** Day it was published (video data for search engines). */
  date?: string;
  /** Which plan it needs. Default: OZZY_FILMS_NOTE. */
  note?: string;
}

export const OZZY_FILMS = [
  { id: "ozzy-in-studio-16x9", title: "Your ad department, in one chat", seconds: 47, tallSeconds: 30, about: "The full tour: ask Ozzy about your ads, get answers from your Meta account, see what Ozzy remembers, approve each change, and get weekly check-ins." },
  { id: "ozzy-ask-your-ads", title: "Ask how your ads are doing", seconds: 16, about: "Type a question in plain words. Ozzy reads your Meta results and shows where every number came from." },
  { id: "ozzy-approve-changes", title: "You approve every change", seconds: 16, about: "Set a daily and monthly limit, then approve or decline each campaign change Ozzy prepares." },
  { id: "ozzy-remembers", title: "Ozzy remembers your business", seconds: 16, about: "See your goal, limits and the facts Ozzy uses, and make him forget anything that's wrong." },
  { id: "ozzy-check-ins", title: "Weekly check-ins", seconds: 16, about: "A short update each week, and an honest report before your plan renews." },
] as const satisfies readonly OzzyFilm[];

/** The main offer, start to finish, on a sample online store. Used across the public site. */
export const OZZY_STORE_FILM: OzzyFilm = { id: "ozzy-runs-your-ads", title: "Ozzy runs your store's ads", seconds: 27, tallSeconds: 27, date: "2026-12-23", about: "Paste your store link and get ads in your colors. Tell Ozzy what to push, set a spending limit, approve what goes live, and ask which ads to keep.", note: "Sample store and numbers. 10 ads are free, no card. Fresh ads every week and running campaigns need a paid plan. Results aren't guaranteed." };

/** 23 December: what's newest. The Studio card opens on the first one. */
export const OZZY_NEW_FILMS = [
  { id: "ozzy-google-ads", title: "Google Ads, in the chat", seconds: 24, tallSeconds: 24, date: "2026-12-23", about: "Ask Ozzy for a Google Search campaign. He writes the ad, you approve it, and it's created paused in your own Google Ads account. Nothing is spent until you start it.", note: "Sample account shown. Running campaigns needs Ozzy Ad Department, Agency or Growth Autopilot." },
  { id: "ozzy-clients", title: "All your clients, one login", seconds: 20, tallSeconds: 20, date: "2026-12-23", about: "Switch clients in one dropdown. Each keeps its own chats, ads, limits, and Meta and Google accounts, and they all share one plan.", note: "Sample accounts shown. Client workspaces come with the Agency plan." },
  { id: "ozzy-edit-ads", title: "Change an ad by asking", seconds: 19, tallSeconds: 19, date: "2026-12-23", about: "Tell Ozzy what to change on an ad, see the new version in the chat, and ask him to undo it if you liked the old one better.", note: "Sample account shown. Editing needs a paid plan or the editor pass." },
] as const satisfies readonly OzzyFilm[];

/** The full tour cut upright for phones. */
export const OZZY_TOUR_TALL: OzzyFilm = { ...OZZY_FILMS[0], id: "ozzy-in-studio-9x16", seconds: 30, tall: true, about: "The short tour: ask Ozzy about your ads, get answers from your Meta account, and approve each change." };
export const OZZY_FILMS_NOTE = "Sample account shown. Campaign changes need Ozzy Ad Department or Growth Autopilot.";
export const filmSrc = (f: OzzyFilm) => `/demo-films/${f.id}.mp4`;
export const filmPoster = (f: OzzyFilm) => `/demo-films/${f.id}.jpg`;

/** The days the films shipped: the changelog entries that carry them. */
export const OZZY_FILMS_DATE = "2026-12-22";
export const OZZY_NEW_FILMS_DATE = "2026-12-23";
/** Set (path /studio) when someone closes the Studio card, read on the server so the page never jumps. New films = new name, so people who closed the last card see them once. */
export const OZZY_FILMS_COOKIE = "kmd_ozzy_films_2";

/** The upright cut for phones, or the film itself when there is none. */
export function tallOf(f: OzzyFilm): OzzyFilm {
  if (f.tall || !f.tallSeconds) return f;
  if (f.id === OZZY_FILMS[0].id) return OZZY_TOUR_TALL;
  return { ...f, id: `${f.id}-9x16`, seconds: f.tallSeconds, tall: true };
}

export const ALL_OZZY_FILMS: readonly OzzyFilm[] = [OZZY_STORE_FILM, ...OZZY_NEW_FILMS, ...OZZY_FILMS];
export const filmById = (id: string): OzzyFilm | undefined => ALL_OZZY_FILMS.find((f) => f.id === id);
/** Films by id, in the order asked; a typo fails the build instead of leaving a gap on a page. */
export function films(...ids: string[]): OzzyFilm[] {
  return ids.map((id) => {
    const f = filmById(id);
    if (!f) throw new Error(`No film "${id}"`);
    return f;
  });
}
