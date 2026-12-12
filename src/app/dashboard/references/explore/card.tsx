import { ArrowUpRight, Clock, Link2, Play } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import type { ExploreCard } from "@/lib/reference-library/explore";

const timecode = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, "0")}`;
const FORMAT: Record<string, string> = { product_launch: "Product launch", motion_design: "Motion design", talking_head: "Talking head", explainer: "Explainer", product_demo: "Product demo", teaser: "Teaser", tiktok: "TikTok", reel: "Reel", short: "Short", long_form: "Long form", other: "" };
const CATEGORY: Record<string, string> = { picture: "Picture and cuts", motion_graphics: "Motion graphics", structure: "Story and structure", sound_design: "Sound design" };
const TILES = [
  "from-amber-200 via-orange-200 to-rose-300 text-amber-950", "from-sky-200 via-indigo-200 to-violet-300 text-indigo-950", "from-emerald-200 via-teal-200 to-cyan-300 text-emerald-950",
  "from-fuchsia-200 via-pink-200 to-rose-300 text-fuchsia-950", "from-lime-200 via-yellow-200 to-amber-300 text-lime-950", "from-slate-200 via-zinc-200 to-stone-300 text-slate-900",
];
const tileFor = (s: string) => TILES[[...s].reduce((n, c) => n + c.charCodeAt(0), 0) % TILES.length]!;

/** One entry: its first frame (or a typographic tile when there are no frames), who made it, and why it matched. */
export function ReferenceCard({ item }: { item: ExploreCard }) {
  const inspect = item.availability === "inspectable";
  const href = inspect ? `/dashboard/references/${item.id}` : item.sourceUrl ?? "#";
  const body = (
    <>
      <div className={`relative overflow-hidden rounded-xl border border-border bg-muted ${item.aspect && item.aspect < 1 ? "aspect-[4/5]" : item.thumb ? "aspect-video" : "aspect-[4/3]"}`}>
        {item.thumb ? (
          <Image src={item.thumb} alt="" fill unoptimized sizes="(min-width: 1280px) 22vw, (min-width: 768px) 30vw, 46vw" className="object-cover transition-transform duration-500 group-hover:scale-[1.03]" />
        ) : (
          <div className={`absolute inset-0 flex items-center bg-gradient-to-br px-4 pb-9 pt-10 ${tileFor(item.niche + item.credit)}`}>
            <span className="line-clamp-4 text-lg font-semibold leading-tight">{item.title}</span>
          </div>
        )}
        <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-[11px] font-semibold text-white">
          {inspect ? <><Play className="size-3 fill-current" aria-hidden /> Frames{item.durationMs ? ` · ${timecode(item.durationMs)}` : ""}</> : <><Link2 className="size-3" aria-hidden /> Link only</>}
        </span>
        <span className="absolute bottom-2 left-2 rounded-full bg-background/90 px-2 py-0.5 text-[11px] font-medium text-foreground">{item.contentClass === "paid_ad" ? "Paid ad" : "Organic edit"}</span>
        {!inspect && <ArrowUpRight className="absolute right-2 top-2 size-4 text-black/60" aria-hidden />}
      </div>
      <div className="mt-2 space-y-1">
        {item.thumb && <h3 className="line-clamp-2 text-sm font-medium leading-snug text-foreground">{item.title}</h3>}
        <p className="truncate text-xs text-muted-foreground">{item.credit}{FORMAT[item.format] ? ` · ${FORMAT[item.format]}` : ""}{item.thumb ? ` · ${item.niche}` : ""}</p>
        {item.match && (
          <p className="line-clamp-3 rounded-lg bg-accent/60 px-2.5 py-1.5 text-xs text-foreground/90">
            <span className="inline-flex items-center gap-1 font-semibold"><Clock className="size-3" aria-hidden /> {timecode(item.match.startMs)} {item.match.technique}</span>
            <span className="text-muted-foreground"> · {CATEGORY[item.match.category] ?? item.match.category}. </span>{item.match.text}
          </p>
        )}
      </div>
    </>
  );
  const cls = "group block min-w-0 rounded-2xl focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";
  return inspect ? <Link href={href} className={cls}>{body}</Link> : <a href={href} target="_blank" rel="noopener noreferrer" className={cls}>{body}</a>;
}
