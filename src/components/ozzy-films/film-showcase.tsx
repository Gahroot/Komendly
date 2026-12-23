"use client";

import { Play } from "lucide-react";
import { useState } from "react";
import { track } from "@/lib/analytics/track";
import { filmPoster, OZZY_FILMS_NOTE, tallOf, type OzzyFilm } from "@/lib/ozzy-films";
import { cn } from "@/lib/utils";
import { FilmVideo } from "./film-video";

/**
 * Product films on public pages: a poster until someone presses play (phones get the upright cut), with the other films one tap away.
 * `placement` says where it sits; one `film_play` event per play.
 */
export function FilmShowcase({ films, placement, eager = false, className }: { films: readonly OzzyFilm[]; placement: string; eager?: boolean; className?: string }) {
  const [film, setFilm] = useState<OzzyFilm>(films[0]!);
  const [playing, setPlaying] = useState<OzzyFilm | null>(null);
  const play = (f: OzzyFilm) => {
    setFilm(f);
    setPlaying(window.matchMedia("(max-width: 639px)").matches ? tallOf(f) : f);
    track("film_play", { film: f.id, placement });
  };
  const tall = tallOf(film);
  return (
    <div className={className} data-testid="film-showcase">
      <div className={cn("relative mx-auto overflow-hidden rounded-2xl border border-border bg-[var(--studio-ink)]", tall.tall && "max-sm:max-w-80")}>
        {playing ? (
          <FilmVideo key={playing.id} film={playing} autoPlay />
        ) : (
          <button type="button" onClick={() => play(film)} aria-label={`Play the film: ${film.title}, ${film.seconds} seconds, silent`} className="group block w-full focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-[var(--studio-gold)]">
            <picture>
              {tall.tall ? <source media="(max-width: 639px)" srcSet={filmPoster(tall)} width={720} height={1280} /> : null}
              {/* eslint-disable-next-line @next/next/no-img-element -- next/image can't switch between two crops */}
              <img src={filmPoster(film)} alt="" width={1280} height={720} loading={eager ? "eager" : "lazy"} fetchPriority={eager ? "high" : undefined} decoding="async" className="block h-auto w-full" />
            </picture>
            <span aria-hidden className="absolute inset-x-0 bottom-[4%] flex justify-center">
              <span className="inline-flex min-h-12 items-center gap-2.5 rounded-full bg-[var(--studio-gold)] px-6 text-base font-semibold text-[var(--studio-gold-ink)] shadow-lg transition-transform group-hover:scale-105 motion-reduce:transition-none"><Play className="size-4 fill-current" />Watch<span className="font-normal sm:hidden">{tall.seconds} sec</span><span className="font-normal max-sm:hidden">{film.seconds} sec</span></span>
            </span>
          </button>
        )}
      </div>
      {films.length > 1 ? (
        <ul className="mt-4 flex flex-wrap justify-center gap-2" aria-label="More films">
          {films.map((f) => (
            <li key={f.id}>
              <button type="button" onClick={() => play(f)} aria-pressed={f.id === film.id} className={cn("inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--studio-gold)]", f.id === film.id ? "border-[var(--studio-gold)] text-foreground" : "border-border text-muted-foreground hover:bg-accent hover:text-foreground")}>{f.title}</button>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="mx-auto mt-4 max-w-2xl text-pretty text-center text-[15px] leading-relaxed text-foreground/90">{film.about}</p>
      <p className="mx-auto mt-1.5 max-w-2xl text-pretty text-center text-xs text-muted-foreground">Silent film, words on screen. {film.note ?? OZZY_FILMS_NOTE}</p>
    </div>
  );
}
