"use client";
// "New in Studio": the showcase films, on the Studio home until the owner closes the card.
import { Play, X } from "lucide-react";
import Image from "next/image";
import { useState } from "react";
import { FilmVideo } from "@/components/ozzy-films/film-video";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { filmPoster, OZZY_FILMS, OZZY_FILMS_COOKIE, OZZY_FILMS_NOTE, OZZY_NEW_FILMS, OZZY_TOUR_TALL, type OzzyFilm } from "@/lib/ozzy-films";

const TOUR = OZZY_FILMS[0];
const LEAD = OZZY_NEW_FILMS[0];
const media = (q: string) => window.matchMedia(q).matches;

export function NewInStudio({ onTry }: { onTry: () => void }) {
  const [closed, setClosed] = useState(false);
  const [film, setFilm] = useState<OzzyFilm | null>(null);
  if (closed) return null;

  const pick = (f: OzzyFilm) => setFilm(f.id === TOUR.id && media("(max-width: 639px)") ? OZZY_TOUR_TALL : f);
  const dismiss = () => {
    document.cookie = `${OZZY_FILMS_COOKIE}=1; path=/studio; max-age=31536000; samesite=lax`;
    setClosed(true);
  };

  return (
    <section aria-labelledby="new-in-studio" className="relative mt-6 rounded-2xl border border-[var(--studio-gold)]/40 bg-white/[0.04] p-3" data-testid="new-in-studio">
      <button type="button" onClick={() => pick(LEAD)} aria-haspopup="dialog" className="group flex w-full items-center gap-4 rounded-xl pr-10 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--studio-gold)]">
        <span className="relative aspect-video w-28 shrink-0 overflow-hidden rounded-lg bg-[var(--studio-ink)] sm:w-40">
          <Image src={filmPoster(LEAD)} alt="" fill sizes="160px" className="object-cover" />
          <span className="absolute inset-0 grid place-items-center">
            <span className="grid size-9 place-items-center rounded-full bg-[var(--studio-gold)] text-[var(--studio-gold-ink)]"><Play className="size-4 translate-x-px fill-current" aria-hidden /></span>
          </span>
        </span>
        <span className="min-w-0">
          <span className="block text-xs font-medium text-[var(--studio-gold)]">New in Studio</span>
          <span id="new-in-studio" className="mt-0.5 block text-balance font-display text-lg leading-tight text-foreground sm:text-xl">{LEAD.title}</span>
          <span className="mt-1 block text-[13px] text-muted-foreground underline-offset-4 group-hover:underline">See Google Ads, client workspaces and ad edits</span>
        </span>
      </button>
      <button type="button" onClick={dismiss} aria-label="Hide the new in Studio card" className="absolute right-1 top-1 grid size-11 place-items-center rounded-xl text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-[var(--studio-gold)]">
        <X className="size-4" aria-hidden />
      </button>

      <Dialog open={film !== null} onOpenChange={(o) => !o && setFilm(null)}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto p-4 sm:max-w-3xl sm:p-6">
          {film && (
            <>
              <DialogHeader className="pr-8 text-left">
                <DialogTitle className="text-balance font-display text-2xl font-normal">{film.title}</DialogTitle>
                <DialogDescription>{film.about}</DialogDescription>
              </DialogHeader>
              <FilmVideo key={film.id} film={film} autoPlay={!media("(prefers-reduced-motion: reduce)")} className={film.tall ? "mx-auto max-h-[52dvh] w-auto rounded-xl" : "rounded-xl"} />
              <ul className="flex flex-wrap gap-2" aria-label="More short films">
                {[...OZZY_NEW_FILMS, ...OZZY_FILMS].map((f) => {
                  const on = f.id === film.id || (f.id === TOUR.id && !!film.tall);
                  return (
                    <li key={f.id}>
                      <button type="button" aria-pressed={on} onClick={() => pick(f)} className={`studio-chip pointer-coarse:!min-h-11 ${on ? "!border-[var(--studio-gold)]" : ""}`}>{f.id === TOUR.id ? "Full tour" : f.title}</button>
                    </li>
                  );
                })}
              </ul>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="min-w-0 flex-1 basis-56 text-xs text-muted-foreground">{film.note ?? OZZY_FILMS_NOTE}</p>
                <button type="button" onClick={() => { setFilm(null); onTry(); }} className="spellbar__cta inline-flex h-11 items-center rounded-lg px-4 text-sm font-semibold">Ask about my ads</button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
