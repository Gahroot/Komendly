import { filmPoster, filmSrc, type OzzyFilm } from "@/lib/ozzy-films";
import { cn } from "@/lib/utils";

/** One silent film with the browser's own controls. Nothing downloads but the poster until it's played. */
export function FilmVideo({ film, autoPlay = false, className }: { film: OzzyFilm; autoPlay?: boolean; className?: string }) {
  return (
    <video
      src={filmSrc(film)}
      poster={filmPoster(film)}
      controls
      muted
      playsInline
      autoPlay={autoPlay}
      preload="none"
      aria-label={`${film.title}. Silent film, ${film.seconds} seconds. ${film.about}`}
      className={cn("block w-full bg-[var(--studio-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--studio-gold)]", film.tall ? "aspect-[9/16]" : "aspect-video", className)}
    />
  );
}
