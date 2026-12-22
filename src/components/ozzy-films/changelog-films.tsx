import { OZZY_FILMS, OZZY_FILMS_NOTE, OZZY_TOUR_TALL } from "@/lib/ozzy-films";
import { FilmVideo } from "./film-video";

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
      <ul className="mt-6 grid gap-x-5 gap-y-6 sm:grid-cols-2">
        {clips.map((f) => (
          <li key={f.id}>
            <figure>
              <FilmVideo film={f} className="rounded-xl" />
              <figcaption className="mt-2.5 text-sm leading-relaxed text-muted-foreground">
                <span className="block font-medium text-foreground">{f.title}</span>
                {f.about}
              </figcaption>
            </figure>
          </li>
        ))}
      </ul>
      <p className="mt-5 text-xs text-muted-foreground">The films are silent, with words on screen. {OZZY_FILMS_NOTE}</p>
    </div>
  );
}
