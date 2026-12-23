import { OZZY_FILMS, OZZY_FILMS_NOTE, OZZY_NEW_FILMS, OZZY_TOUR_TALL, type OzzyFilm } from "@/lib/ozzy-films";
import { FilmVideo } from "./film-video";

function FilmGrid({ films }: { films: readonly OzzyFilm[] }) {
  return (
    <ul className="mt-6 grid gap-x-5 gap-y-6 sm:grid-cols-2">
      {films.map((f) => (
        <li key={f.id}>
          <figure>
            <FilmVideo film={f} className="rounded-xl" />
            <figcaption className="mt-2.5 text-sm leading-relaxed text-muted-foreground">
              <span className="block font-medium text-foreground">{f.title}</span>
              {f.about}
              {f.note ? <span className="mt-1.5 block text-xs">{f.note}</span> : null}
            </figcaption>
          </figure>
        </li>
      ))}
    </ul>
  );
}

/** 23 December: Google Ads in full width, then clients and editing. */
export function ChangelogNewFilms() {
  const [lead, ...rest] = OZZY_NEW_FILMS;
  return (
    <div className="mt-6">
      <figure>
        <FilmVideo film={lead} className="rounded-xl" />
        <figcaption className="mt-3 text-[15px] leading-relaxed text-foreground/90">{lead.about}<span className="mt-1.5 block text-xs text-muted-foreground">{lead.note}</span></figcaption>
      </figure>
      <FilmGrid films={rest} />
      <p className="mt-5 text-xs text-muted-foreground">The films are silent, with words on screen.</p>
    </div>
  );
}

/** The films inside a changelog entry: the full tour, then the four short ones. */
export function ChangelogFilms() {
  const [tour, ...clips] = OZZY_FILMS;
  return (
    <div className="mt-6">
      {[OZZY_TOUR_TALL, tour].map((f) => (
        <figure key={f.id} className={f.id === tour.id ? "hidden sm:block" : "sm:hidden"}>
          <FilmVideo film={f} className={f.id === tour.id ? "rounded-xl" : "mx-auto max-w-72 rounded-xl"} />
          <figcaption className="mt-3 text-[15px] leading-relaxed text-foreground/90">{f.about}</figcaption>
        </figure>
      ))}
      <FilmGrid films={clips} />
      <p className="mt-5 text-xs text-muted-foreground">The films are silent, with words on screen. {OZZY_FILMS_NOTE}</p>
    </div>
  );
}
