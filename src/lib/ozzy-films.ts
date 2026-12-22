/**
 * Ozzy's showcase films (public/demo-films): silent, words on screen, real screens on a sample account.
 * Shown on the Studio home card and in the changelog. `about` doubles as the text version for people who can't see the film.
 */
export interface OzzyFilm {
  id: string;
  title: string;
  about: string;
  seconds: number;
  /** Upright version for phones. */
  tall?: boolean;
}

export const OZZY_FILMS = [
  { id: "ozzy-in-studio-16x9", title: "Your ad department, in one chat", seconds: 47, about: "The full tour: ask Ozzy about your ads, get answers from your Meta account, see what Ozzy remembers, approve each change, and get weekly check-ins." },
  { id: "ozzy-ask-your-ads", title: "Ask how your ads are doing", seconds: 16, about: "Type a question in plain words. Ozzy reads your Meta results and shows where every number came from." },
  { id: "ozzy-approve-changes", title: "You approve every change", seconds: 16, about: "Set a daily and monthly limit, then approve or decline each campaign change Ozzy prepares." },
  { id: "ozzy-remembers", title: "Ozzy remembers your business", seconds: 16, about: "See your goal, limits and the facts Ozzy uses, and make him forget anything that's wrong." },
  { id: "ozzy-check-ins", title: "Weekly check-ins", seconds: 16, about: "A short update each week, and an honest report before your plan renews." },
] as const satisfies readonly OzzyFilm[];

/** The full tour cut upright for phones. */
export const OZZY_TOUR_TALL: OzzyFilm = { ...OZZY_FILMS[0], id: "ozzy-in-studio-9x16", seconds: 30, tall: true, about: "The short tour: ask Ozzy about your ads, get answers from your Meta account, and approve each change." };
export const OZZY_FILMS_NOTE = "Sample account shown. Campaign changes need Ozzy Ad Department or Growth Autopilot.";
export const filmSrc = (f: OzzyFilm) => `/demo-films/${f.id}.mp4`;
export const filmPoster = (f: OzzyFilm) => `/demo-films/${f.id}.jpg`;

/** The day the films shipped: the changelog entry that carries them. */
export const OZZY_FILMS_DATE = "2026-12-22";
/** Set (path /studio) when someone closes the Studio card, read on the server so the page never jumps. */
export const OZZY_FILMS_COOKIE = "kmd_ozzy_films";
