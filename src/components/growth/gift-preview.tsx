import Image from "next/image";
import { Quote } from "lucide-react";
import { previewBadge, previewHeading } from "./gift-model";

/**
 * "What they will see": the top of the page the receiver opens (/gift/<token>), with your first name, their first name and your
 * note filled in as you type. The 3 ads are not drawn yet, so they show as empty tiles, never as made-up ads.
 */
export function GiftPreview({ senderName, recipientName, note, domain }: { senderName: string; recipientName: string; note: string; domain: string }) {
  return (
    <section aria-label="What they will see" className="rounded-3xl border border-dashed border-border p-4 sm:p-5">
      <p className="text-sm font-medium">What they&apos;ll see</p>
      <div className="mt-3 flex flex-col items-center gap-2 rounded-2xl bg-black/25 p-4 text-center">
        <Image src="/brand/ozzy-classic-love.png" alt="" width={56} height={56} unoptimized className="size-12 [image-rendering:pixelated]" />
        <p className="rounded-full border border-[var(--studio-gold)]/40 bg-[var(--studio-gold)]/10 px-3 py-1 font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--studio-gold)]">{previewBadge(recipientName, domain)}</p>
        <p data-preview-heading className="font-display text-balance text-xl font-medium leading-tight">{previewHeading(senderName)}</p>
        {note.trim() && (
          <figure className="w-full rounded-xl border-2 border-[#1a0f3a] bg-[#fff1d6] px-4 py-3 text-left text-[#2a1a6e]">
            <Quote className="size-3.5 opacity-60" aria-hidden />
            <blockquote data-preview-note className="mt-0.5 break-words text-sm font-semibold leading-snug">{note.trim()}</blockquote>
            <figcaption className="mt-1 text-xs opacity-75">{senderName.trim()}</figcaption>
          </figure>
        )}
        <div className="grid w-full grid-cols-3 gap-2">
          {[1, 2, 3].map((n) => <div key={n} className="flex aspect-square items-center justify-center rounded-lg border border-dashed border-border text-[11px] text-muted-foreground">Ad {n}</div>)}
        </div>
        <p className="text-xs text-muted-foreground">Their 3 ads, made from their website, and a button to make their own free ads.</p>
      </div>
    </section>
  );
}
