// Small shared blocks for the hand-written niche pages (/ad-examples/<trade>/instagram, /seasonal/<season>/<trade>).
import Image from "next/image";

export const h2 = "font-display text-2xl font-medium tracking-[-0.02em] sm:text-3xl";

/** A demo-site ad image (invented business), always labelled as a demo. */
export function DemoAd({ src, alt, note }: { src: string; alt: string; note: string }) {
  return (
    <figure className="studio-frame mx-auto max-w-xs rounded-xl p-2">
      <div className="relative">
        <Image src={src} alt={alt} width={800} height={800} sizes="(min-width: 640px) 300px, 80vw" loading="lazy" className="h-auto w-full rounded-md bg-white/5" />
        <span className="absolute left-2 top-2 rounded-full bg-black/70 px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.12em] text-white">Demo business</span>
      </div>
      <figcaption className="mt-2 px-1 text-xs leading-relaxed text-muted-foreground">{note}</figcaption>
    </figure>
  );
}

export function Cards({ items }: { items: ReadonlyArray<{ title: string; detail: string }> }) {
  return (
    <ul className="mt-6 grid gap-4 sm:grid-cols-2">
      {items.map((a) => <li key={a.title} className="rounded-xl border border-border p-5"><h3 className="font-semibold">{a.title}</h3><p className="mt-2 text-sm leading-relaxed text-muted-foreground">{a.detail}</p></li>)}
    </ul>
  );
}
